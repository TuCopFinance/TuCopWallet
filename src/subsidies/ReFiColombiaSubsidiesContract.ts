import { store } from 'src/redux/store'
import { trackTxConfirmed, trackTxPending } from 'src/analytics/txTiming'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { addSubsidyStatusBreadcrumb, addTxSubmittedBreadcrumb } from 'src/sentry/breadcrumbs'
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
import { isClaimBlocked } from 'src/subsidies/claimBlocked'
import { ClaimWindowUnknownError, StatusTimeoutError } from 'src/subsidies/statusErrors'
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

const CLAIM_WEEK_SECONDS = 7 * 24 * 60 * 60
// Low-end Android phones on slow networks hit the RPC timeouts reading the status
// (Sentry TUCOPWALLET-1W / -1X): each read is bounded and the whole read retried once.
const STATUS_CALL_TIMEOUT_MS = 8000
const STATUS_ATTEMPTS = 2
const STATUS_RETRY_DELAY_MS = 1000

type CeloReadClient = typeof publicClient.celo

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const isStatusTimeout = (error: unknown) =>
  error instanceof StatusTimeoutError ||
  (error instanceof Error && /timed? ?out|TimeoutError/i.test(`${error.name} ${error.message}`))

function withStatusTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StatusTimeoutError()), STATUS_CALL_TIMEOUT_MS)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

const lastKnownStatus = new Map<string, UBIClaimStatus>()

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
   * Status of the weekly subsidy for one wallet. The reads run in parallel, each bounded by
   * STATUS_CALL_TIMEOUT_MS, and the whole read is tried STATUS_ATTEMPTS times, the retry
   * after a short pause. When every attempt fails it throws, so callers show a retry
   * instead of guessing; the only status reused from an earlier read is a claim that is
   * still inside its week. An unknown claim window is not retried nor reported as an error.
   */
  async getUBIStatus(walletAddress: Address): Promise<UBIClaimStatus> {
    let lastError: unknown
    for (let attempt = 1; attempt <= STATUS_ATTEMPTS; attempt++) {
      if (attempt > 1) await wait(STATUS_RETRY_DELAY_MS * (attempt - 1))
      try {
        const status = await this.readUBIStatus(walletAddress, publicClient.celo)
        lastKnownStatus.set(walletAddress.toLowerCase(), status)
        return status
      } catch (error) {
        if (error instanceof ClaimWindowUnknownError) {
          Logger.warn(TAG, 'UBI claim window unknown')
          addSubsidyStatusBreadcrumb({ errorCode: error.code })
          const stillClaimed = this.getLastKnownClaim(walletAddress)
          if (stillClaimed) return stillClaimed
          throw error
        }
        lastError = error
        Logger.warn(TAG, `UBI status read failed (attempt ${attempt}/${STATUS_ATTEMPTS})`)
      }
    }
    captureBusinessError(lastError, {
      feature: 'reficolombia',
      provider: 'refi-colombia',
      action: 'get_ubi_status',
      errorCode: isStatusTimeout(lastError) ? 'timeout' : 'rpc_error',
      extra: { attempts: STATUS_ATTEMPTS },
    })
    const stillClaimed = this.getLastKnownClaim(walletAddress)
    if (stillClaimed) return stillClaimed
    throw lastError
  }

  /**
   * A claim seen by an earlier read (or just made on this phone) while its week has not
   * ended. Anything else read earlier may have changed since, so it is never reused.
   */
  getLastKnownClaim(walletAddress: Address, now = Date.now()): UBIClaimStatus | null {
    const status = lastKnownStatus.get(walletAddress.toLowerCase())
    if (
      !status?.isBeneficiary ||
      !status.hasClaimedThisWeek ||
      status.nextClaimAvailable === undefined ||
      status.nextClaimAvailable * 1000 <= now
    ) {
      return null
    }
    return status
  }

  recordClaim(walletAddress: Address, claimedAtSeconds: number) {
    lastKnownStatus.set(walletAddress.toLowerCase(), {
      isBeneficiary: true,
      hasClaimedThisWeek: true,
      lastClaimTimestamp: claimedAtSeconds,
      nextClaimAvailable: claimedAtSeconds + CLAIM_WEEK_SECONDS,
    })
  }

  private async readUBIStatus(
    walletAddress: Address,
    client: CeloReadClient
  ): Promise<UBIClaimStatus> {
    const [isBeneficiary, claimWindow, lastClaimTimestamp] = await Promise.all([
      withStatusTimeout(this.isBeneficiary(walletAddress, client)),
      withStatusTimeout(this.readClaimWindow(walletAddress, client)),
      // The claim history only adds the dates; without it the status is still known.
      withStatusTimeout(getLastClaimTimestamp(walletAddress)).catch(() => undefined),
    ])

    if (!isBeneficiary) {
      return {
        isBeneficiary: false,
        hasClaimedThisWeek: false,
        lastClaimTimestamp: undefined,
        nextClaimAvailable: undefined,
      }
    }

    // A bare revert with no claim history to explain it could be this week's claim: unknown,
    // so the caller shows a retry instead of offering Reclamar.
    if (claimWindow === 'reverted' && lastClaimTimestamp === undefined) {
      throw new ClaimWindowUnknownError()
    }

    const nextClaimAvailable =
      lastClaimTimestamp !== undefined ? lastClaimTimestamp + CLAIM_WEEK_SECONDS : undefined
    const claimedRecently =
      nextClaimAvailable !== undefined && nextClaimAvailable * 1000 > Date.now()
    // Forno can strip the revert reason; then the claim history decides.
    const hasClaimedThisWeek =
      claimWindow === 'closed' || (claimWindow === 'reverted' && claimedRecently)

    return {
      isBeneficiary: true,
      hasClaimedThisWeek,
      lastClaimTimestamp,
      nextClaimAvailable,
    }
  }

  /**
   * Simulates the claim. Unlike canClaimThisWeek (used right before a claim), a failed
   * request is thrown: a timeout says nothing about whether this week was claimed.
   */
  private async readClaimWindow(
    address: Address,
    client: CeloReadClient
  ): Promise<'open' | 'closed' | 'reverted'> {
    try {
      await client.simulateContract({
        address: REFI_COLOMBIA_SUBSIDIES_ADDRESS,
        abi: ReFiColombiaSubsidies.abi,
        functionName: 'claimSubsidy',
        args: [],
        account: address,
      })
      return 'open'
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/Cannot claim yet|already claimed|too soon/i.test(message)) return 'closed'
      if (/revert/i.test(message)) return 'reverted'
      throw error
    }
  }

  /**
   * Verifica si la dirección es beneficiaria del UBI
   */
  async isBeneficiary(
    walletAddress: Address,
    client: CeloReadClient = this.client
  ): Promise<boolean> {
    try {
      Logger.debug(TAG, `Checking if address ${walletAddress} is beneficiary`)

      const isBeneficiaryResult = (await client.readContract({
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
      const broadcastAt = Date.now()
      Logger.debug(TAG, `Claim transaction submitted: ${txHash}`)

      const receipt = await this.client
        .waitForTransactionReceipt({ hash: txHash, timeout: 60000 })
        .catch((receiptError) => {
          Logger.warn(TAG, 'Claim sent, receipt unknown', receiptError)
          return null
        })
      if (!receipt) {
        trackTxPending({ flow: 'claim', broadcastAt })
        return { status: 'pending', txHash }
      }
      trackTxConfirmed({
        flow: 'claim',
        broadcastAt,
        status: receipt.status === 'success' ? 'success' : 'reverted',
      })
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
      if (isClaimBlocked(errorCode)) {
        Logger.info(TAG, `Claim refused by the contract [${errorCode}]`)
        return { status: 'failed', code: errorCode, error: errorCode, txHash }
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
}

export default ReFiColombiaSubsidiesContract.getInstance()
