import { store } from 'src/redux/store'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { addTxSubmittedBreadcrumb } from 'src/sentry/breadcrumbs'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { publicClient } from 'src/viem'
import { sendWithLiveFeeCurrency } from 'src/viem/feeCurrencyAtSend'
import getLockableViemWallet from 'src/viem/getLockableWallet'
import { PreparedTransactionsResult, prepareTransactions } from 'src/viem/prepareTransactions'
import { getKeychainAccounts } from 'src/web3/contracts'
import networkConfig, { networkIdToNetwork } from 'src/web3/networkConfig'
import { Address, encodeFunctionData, formatEther, Hash, parseEventLogs } from 'viem'

import ReFiColombiaSubsidies from 'src/abis/IReFiColombiaSubsidies'
import { getLastClaimTimestamp } from 'src/subsidies/subsidyEventHistory'

const TAG = 'subsidies/ReFiColombiaSubsidiesContract'

// Dirección del contrato ReFi Colombia Subsidies
export const REFI_COLOMBIA_SUBSIDIES_ADDRESS =
  '0x947c6db1569edc9fd37b017b791ca0f008ab4946' as Address

export interface UBIClaimStatus {
  isBeneficiary: boolean
  hasClaimedThisWeek: boolean
  lastClaimTimestamp?: number
  nextClaimAvailable?: number
}

export type SubsidyClaimErrorCode =
  | 'already_claimed_this_week'
  | 'not_beneficiary'
  | 'insufficient_gas'
  | 'out_of_gas'
  | 'base_fee_stale'
  | 'contract_not_deployed'
  | 'unknown'

export type SubsidyClaimResult =
  | { status: 'success'; txHash: Hash; amount?: string }
  | { status: 'pending'; txHash: Hash }
  | { status: 'failed'; code: SubsidyClaimErrorCode; error: string; txHash?: Hash }

export class ReFiColombiaSubsidiesContract {
  private static instance: ReFiColombiaSubsidiesContract
  private client = publicClient.celo

  static getInstance(): ReFiColombiaSubsidiesContract {
    if (!ReFiColombiaSubsidiesContract.instance) {
      ReFiColombiaSubsidiesContract.instance = new ReFiColombiaSubsidiesContract()
    }
    return ReFiColombiaSubsidiesContract.instance
  }

  /**
   * Verifica si el contrato está desplegado.
   * Lanza el error original de viem (URL, método, etc.) si el RPC falla,
   * para evitar el mensaje engañoso "No contract deployed" cuando el problema es de red.
   */
  async isContractDeployed(): Promise<boolean> {
    const code = await this.client.getCode({ address: REFI_COLOMBIA_SUBSIDIES_ADDRESS })
    const isDeployed = !!(code && code !== '0x')
    Logger.debug(TAG, `Contract deployed: ${isDeployed}, code length: ${code?.length || 0}`)
    return isDeployed
  }

  /**
   * Función para verificar si puede reclamar directamente del contrato
   */
  async canClaimThisWeek(address: Address): Promise<boolean> {
    try {
      Logger.debug(TAG, `Checking if ${address} can claim this week`)

      // Intentar hacer una llamada de prueba para ver si puede reclamar
      try {
        await this.client.simulateContract({
          address: REFI_COLOMBIA_SUBSIDIES_ADDRESS,
          abi: ReFiColombiaSubsidies.abi,
          functionName: 'claimSubsidy',
          args: [],
          account: address,
        })
        return true // Si la simulación pasa, puede reclamar
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        if (
          errorMessage.includes('Cannot claim yet') ||
          errorMessage.includes('already claimed') ||
          errorMessage.includes('too soon')
        ) {
          return false
        }
        // Otros errores podrían ser por falta de fondos, etc.
        Logger.warn(TAG, 'Simulation error (might still be able to claim):', errorMessage)
        return true
      }
    } catch (error) {
      Logger.warn(TAG, 'Error checking if can claim this week')
      captureBusinessError(error, {
        feature: 'reficolombia',
        provider: 'refi-colombia',
        action: 'can_claim_this_week',
        errorCode: 'simulate_failed',
      })
      return false
    }
  }

  /**
   * Obtiene el estado completo del UBI para una dirección
   */
  async getUBIStatus(walletAddress: Address): Promise<UBIClaimStatus> {
    try {
      Logger.debug(TAG, `Getting UBI status for address ${walletAddress}`)

      // Verificar si el contrato está desplegado
      const isDeployed = await this.isContractDeployed()
      if (!isDeployed) {
        Logger.warn(TAG, `Contract not deployed at ${REFI_COLOMBIA_SUBSIDIES_ADDRESS}`)
        throw new Error(`No contract deployed at address ${REFI_COLOMBIA_SUBSIDIES_ADDRESS}`)
      }

      // Verificar si es beneficiario
      const isBeneficiary = await this.isBeneficiary(walletAddress)

      if (!isBeneficiary) {
        return {
          isBeneficiary: false,
          hasClaimedThisWeek: false,
          lastClaimTimestamp: undefined,
          nextClaimAvailable: undefined,
        }
      }

      // Verificar si puede reclamar esta semana
      const canClaim = await this.canClaimThisWeek(walletAddress)
      Logger.debug(TAG, `Can claim this week: ${canClaim}`)

      const lastClaimTimestamp = await getLastClaimTimestamp(walletAddress)
      const nextClaimAvailable =
        lastClaimTimestamp !== undefined ? lastClaimTimestamp + 7 * 24 * 60 * 60 : undefined

      if (lastClaimTimestamp !== undefined) {
        Logger.debug(TAG, `Last claim: ${new Date(lastClaimTimestamp * 1000).toISOString()}`)
      }

      return {
        isBeneficiary: true,
        hasClaimedThisWeek: !canClaim,
        lastClaimTimestamp,
        nextClaimAvailable,
      }
    } catch (error) {
      Logger.warn(TAG, 'Error getting UBI status, falling back to basic status')
      captureBusinessError(error, {
        feature: 'reficolombia',
        provider: 'refi-colombia',
        action: 'get_ubi_status',
        errorCode:
          error instanceof Error && error.message.includes('No contract deployed')
            ? 'contract_not_deployed'
            : 'rpc_error',
      })
      return this.getBasicUBIStatus(walletAddress)
    }
  }

  /**
   * Verifica si la dirección es beneficiaria del UBI
   */
  async isBeneficiary(walletAddress: Address): Promise<boolean> {
    try {
      Logger.debug(TAG, `Checking if address ${walletAddress} is beneficiary`)

      const isBeneficiaryResult = (await this.client.readContract({
        address: REFI_COLOMBIA_SUBSIDIES_ADDRESS,
        abi: ReFiColombiaSubsidies.abi,
        functionName: 'isBeneficiary',
        args: [walletAddress],
      })) as boolean

      Logger.debug(TAG, `Address ${walletAddress} is beneficiary: ${isBeneficiaryResult}`)
      return isBeneficiaryResult
    } catch (error) {
      Logger.warn(TAG, 'Error checking if address is beneficiary')
      captureBusinessError(error, {
        feature: 'reficolombia',
        provider: 'refi-colombia',
        action: 'is_beneficiary',
        errorCode:
          error instanceof Error && error.message.includes('No contract deployed')
            ? 'contract_not_deployed'
            : 'rpc_error',
      })

      // An RPC failure is not "not a beneficiary": the screen shows the
      // load error with a retry instead.
      throw error
    }
  }

  /**
   * Encode the claim call + run prepareTransactions against Celo mainnet
   * fee currencies. Returns the same PreparedTransactionsResult shape used
   * by swap/send so callers can either display a fee preview
   * (FeeSummary) or forward it into a signer. Isolated from claimSubsidy so
   * the screen can render the network fee before the user commits.
   *
   * feeCurrencies is a parameter (not read from store) so this method stays
   * pure and testable, and so a screen can pass a curated subset if needed.
   */
  async prepareClaimTransaction(
    walletAddress: Address,
    feeCurrencies: TokenBalance[]
  ): Promise<PreparedTransactionsResult> {
    const claimCallData = encodeFunctionData({
      abi: ReFiColombiaSubsidies.abi,
      functionName: 'claimSubsidy',
      args: [],
    })
    return prepareTransactions({
      feeCurrencies,
      baseTransactions: [
        {
          from: walletAddress,
          to: REFI_COLOMBIA_SUBSIDIES_ADDRESS,
          data: claimCallData,
          // Pre-set gas bypasses estimateGas, which was failing in 1.118.13
          // during Celo baseFee spikes for the `claimSubsidy()` selector
          // (Sentry TUCOPWALLET-21 `max fee per gas less than block base
          // fee`, TUCOPWALLET-22 `out of gas: gas required exceeds: 27212`,
          // TUCOPWALLET-1V `prepare_not-enough-balance-for-gas` - all
          // 3 issues, Sep 3+ 2026, 8+6+10 users). prepareTransactions
          // honors baseTx.gas at src/viem/prepareTransactions.ts:350 and
          // adds STATIC_GAS_PADDING (~50k) + 25% shortcut buffer on top,
          // so the on-chain limit lands around 300k. The claimSubsidy()
          // -> COPm.transfer path uses ~150-200k in practice, so this
          // leaves ample headroom without over-charging (Forno bills
          // gasUsed, not gasLimit).
          gas: BigInt(200_000),
        },
      ],
      origin: 'reficolombia',
    })
  }

  /**
   * Claims the subsidy. The wallet must already be unlocked (the screen asks
   * for the PIN first). Never shows UI: the screen renders every outcome.
   * 'pending' means the transaction reached the node but its receipt is
   * unknown; 'failed' means nothing was sent or the claim reverted.
   */
  async claimSubsidy(walletAddress: Address): Promise<SubsidyClaimResult> {
    let txHash: Hash | undefined
    try {
      Logger.debug(TAG, `Starting UBI claim process for address ${walletAddress}`)

      if (!(await this.isBeneficiary(walletAddress))) {
        return { status: 'failed', code: 'not_beneficiary', error: 'not_beneficiary' }
      }
      if (!(await this.canClaimThisWeek(walletAddress))) {
        return {
          status: 'failed',
          code: 'already_claimed_this_week',
          error: 'already_claimed_this_week',
        }
      }

      const chain = networkConfig.viemChain.celo
      const accounts = await getKeychainAccounts()
      const wallet = getLockableViemWallet(accounts, chain, walletAddress)

      const feeCurrencies = feeCurrenciesSelector(
        store.getState() as any,
        NetworkId['celo-mainnet']
      )
      const prepared = await this.prepareClaimTransaction(walletAddress, feeCurrencies)

      if (prepared.type !== 'possible') {
        Logger.warn(TAG, `Cannot prepare claim transaction: ${prepared.type}`)
        captureBusinessError(new Error(`prepare_${prepared.type}`), {
          feature: 'reficolombia',
          provider: 'refi-colombia',
          action: 'claim_subsidy',
          errorCode: 'insufficient_gas',
          extra: { prepareType: prepared.type },
        })
        return { status: 'failed', code: 'insufficient_gas', error: 'insufficient_gas' }
      }

      addTxSubmittedBreadcrumb({
        feature: 'reficolombia',
        feeCurrencySymbol: prepared.feeCurrency.symbol,
        networkId: NetworkId['celo-mainnet'],
      })

      // Balances in the store can be stale (e.g. CELO spent minutes ago), so
      // the fee currency is checked on chain right before signing. Signs once
      // per nonce and returns the hash unless the node says it never got it.
      const sent = await sendWithLiveFeeCurrency({
        wallet,
        network: networkIdToNetwork[NetworkId['celo-mainnet']],
        tx: prepared.transactions[0],
        feeCurrencies,
        report: { feature: 'reficolombia', provider: 'refi-colombia' },
      })
      txHash = sent.hash
      Logger.debug(TAG, `Claim transaction submitted: ${txHash}`)

      const receipt = await this.client
        .waitForTransactionReceipt({ hash: txHash, timeout: 60000 })
        .catch((receiptError) => {
          Logger.warn(TAG, 'Claim sent, receipt unknown', receiptError)
          return null
        })
      if (!receipt) return { status: 'pending', txHash }
      if (receipt.status !== 'success') {
        throw new Error('execution reverted')
      }

      const claimEvent = parseEventLogs({
        abi: ReFiColombiaSubsidies.abi,
        logs: receipt.logs,
      }).find((log) => log.eventName === 'SubsidyClaimed')
      if (!claimEvent) {
        Logger.warn(TAG, 'Transaction succeeded but no SubsidyClaimed event found')
        return { status: 'success', txHash }
      }
      const { amount } = claimEvent.args as { amount: bigint }
      return { status: 'success', txHash, amount: formatEther(amount) }
    } catch (error) {
      // Classify into a stable errorCode BEFORE calling captureBusinessError
      // so Sentry fingerprint groups the same failure across users regardless
      // of message wording.
      let errorMessage = error instanceof Error ? error.message : String(error)
      // Forno's eth_estimateGas strips the revert reason: a cooldown revert
      // arrives as "Execution reverted for an unknown reason." with no
      // "Cannot claim yet." anywhere. An eth_call simulation DOES return the
      // reason, so on a bare revert ask the contract once more.
      if (
        /execution reverted/i.test(errorMessage) &&
        !/Cannot claim yet|already claimed|too soon|Not beneficiary/i.test(errorMessage)
      ) {
        try {
          await this.client.simulateContract({
            address: REFI_COLOMBIA_SUBSIDIES_ADDRESS,
            abi: ReFiColombiaSubsidies.abi,
            functionName: 'claimSubsidy',
            args: [],
            account: walletAddress,
          })
        } catch (simError) {
          const simMessage = simError instanceof Error ? simError.message : String(simError)
          if (simMessage) {
            errorMessage = `${errorMessage}\n[simulated reason] ${simMessage}`
          }
        }
      }
      let errorCode: SubsidyClaimErrorCode = 'unknown'
      if (errorMessage.includes('Cannot claim yet') || errorMessage.includes('already claimed')) {
        errorCode = 'already_claimed_this_week'
      } else if (
        errorMessage.includes('Not beneficiary') ||
        errorMessage.includes('not eligible')
      ) {
        errorCode = 'not_beneficiary'
      } else if (errorMessage.includes('insufficient funds')) {
        errorCode = 'insufficient_gas'
        // Post-2026-09 Celo baseFee-spike class (retryable). See TUCOPWALLET-21.
      } else if (/max fee per gas less than block base fee/i.test(errorMessage)) {
        errorCode = 'base_fee_stale'
        // OOG at submit. See TUCOPWALLET-22.
      } else if (/out of gas|gas required exceeds/i.test(errorMessage)) {
        errorCode = 'out_of_gas'
      } else if (errorMessage.includes('No contract deployed')) {
        errorCode = 'contract_not_deployed'
      }
      captureBusinessError(error, {
        feature: 'reficolombia',
        provider: 'refi-colombia',
        action: 'claim_subsidy',
        errorCode,
        extra: {
          // Whether the bare "execution reverted" had to be re-simulated to
          // recover the contract's reason (Forno strips it at estimateGas).
          reasonRecovered: errorMessage.includes('[simulated reason]'),
          sent: !!txHash,
        },
      })
      Logger.warn(TAG, `Claim failed [${errorCode}]`)
      // The stable code feeds PostHog (subsidies_claim_error.error); the raw
      // viem text (addresses, fee figures) never groups.
      return {
        status: 'failed',
        code: errorCode,
        error: errorCode === 'unknown' ? errorMessage : errorCode,
        txHash,
      }
    }
  }

  /**
   * Obtiene el estado básico del UBI (solo verifica si es beneficiario)
   * Función de fallback cuando no se pueden obtener eventos
   */
  async getBasicUBIStatus(walletAddress: Address): Promise<UBIClaimStatus> {
    try {
      Logger.debug(TAG, `Getting basic UBI status for address ${walletAddress}`)

      // Verificar si el contrato está desplegado
      const isDeployed = await this.isContractDeployed()
      if (!isDeployed) {
        Logger.warn(TAG, `Contract not deployed at ${REFI_COLOMBIA_SUBSIDIES_ADDRESS}`)
        throw new Error(`No contract deployed at address ${REFI_COLOMBIA_SUBSIDIES_ADDRESS}`)
      }

      // Verificar si es beneficiario
      const isBeneficiary = await this.isBeneficiary(walletAddress)

      return {
        isBeneficiary,
        hasClaimedThisWeek: false, // No podemos determinar esto sin eventos
        lastClaimTimestamp: undefined,
        nextClaimAvailable: undefined,
      }
    } catch (error) {
      Logger.warn(TAG, 'Error getting basic UBI status')
      captureBusinessError(error, {
        feature: 'reficolombia',
        provider: 'refi-colombia',
        action: 'get_basic_ubi_status',
        errorCode:
          error instanceof Error && error.message.includes('No contract deployed')
            ? 'contract_not_deployed'
            : 'rpc_error',
      })
      throw error
    }
  }
}

export default ReFiColombiaSubsidiesContract.getInstance()
