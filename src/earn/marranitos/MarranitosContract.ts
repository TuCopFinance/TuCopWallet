import { ErrorMessages } from 'src/app/ErrorMessages'
import { showErrorMessage } from 'src/components/ErrorMessage'
import i18n from 'src/i18n'
import { NetworkId } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { publicClient } from 'src/viem'
import getLockableViemWallet from 'src/viem/getLockableWallet'
import { getKeychainAccounts } from 'src/web3/contracts'
import networkConfig, { networkIdToNetwork } from 'src/web3/networkConfig'
import { signAndBroadcast } from 'src/viem/signAndBroadcast'
import { Address, encodeFunctionData, formatEther, Hash, parseEther, parseUnits } from 'viem'

import COPmStaking from 'src/abis/ICOPmStaking'
import IERC20 from 'src/abis/IERC20'

const TAG = 'earn/marranitos/MarranitosContract'

// Direcciones de contratos
export const STAKING_ADDRESS = '0x3ACb7d7cd683926D6A2FE998aF6350a8d56CfBBD' as Address
const TOKEN_ADDRESS = '0x8a567e2ae79ca692bd748ab832081c45de4041ea' as Address

// Duración de staking en segundos
export const STAKING_DURATIONS = {
  DAYS_30: 2592000, // 30 días
  DAYS_60: 5184000, // 60 días
  DAYS_90: 7776000, // 90 días
}

// Interfaz para los stakes
export type MarranitoWithdrawErrorCode = 'not_found' | 'already_claimed' | 'still_locked' | 'failed'

export interface MarranitoWithdrawResult {
  outcome: 'success' | 'pending'
}

// The deployed staking contract (verified source on celo.blockscout.com,
// checked 2026-12-13) has no early withdraw: withdraw() reverts with
// StakeStillLocked before endTime, and it keeps 5% of the earnings as a
// developer fee (DEVELOPER_FEE_PERCENTAGE, private constant, no getter).
export const DEVELOPER_FEE_PERCENT = BigInt(5)

export class MarranitoWithdrawError extends Error {
  // chainNow: the chain time read for still_locked, so the review can show it.
  constructor(
    public code: MarranitoWithdrawErrorCode,
    public chainNow?: bigint
  ) {
    super(`marranito withdraw ${code}`)
    this.name = 'MarranitoWithdrawError'
  }
}

export interface Stake {
  amount: bigint
  startTime: bigint
  endTime: bigint
  duration: bigint
  claimed: boolean
  index?: number
}

///

export class MarranitosContract {
  private static instance: MarranitosContract
  private client = publicClient[networkIdToNetwork[NetworkId['celo-mainnet']]]

  public static getInstance(): MarranitosContract {
    if (!MarranitosContract.instance) {
      MarranitosContract.instance = new MarranitosContract()
    }
    return MarranitosContract.instance
  }

  /**
   * Obtiene los stakes del usuario
   */
  async getUserStakes(walletAddress: Address): Promise<Stake[]> {
    try {
      Logger.debug(TAG, `Getting stakes for user: ${walletAddress}`)

      const stakes = (await this.client.readContract({
        address: STAKING_ADDRESS,
        abi: COPmStaking.abi,
        functionName: 'getUserStakes',
        args: [walletAddress],
      })) as any[]

      Logger.debug(TAG, `Found ${stakes.length} stakes`)
      return stakes as unknown as Stake[]
    } catch (error) {
      Logger.error(TAG, 'Error getting user stakes', error)
      return []
    }
  }

  /**
   * Obtiene el balance de tokens COPm del usuario
   */
  async getTokenBalance(walletAddress: Address): Promise<string> {
    try {
      Logger.debug(TAG, `Getting token balance for: ${walletAddress}`)

      // Ensure wallet address is properly formatted
      const formattedWalletAddress = walletAddress as Address

      const balance = (await this.client.readContract({
        address: TOKEN_ADDRESS,
        abi: IERC20.abi,
        functionName: 'balanceOf',
        args: [formattedWalletAddress],
      })) as bigint

      Logger.debug(TAG, `Current balance pool: ${balance}`)

      const symbol = await this.client.readContract({
        address: TOKEN_ADDRESS,
        abi: IERC20.abi,
        functionName: 'symbol',
      })

      // Format with 4 decimal places for better readability
      return `${Number(formatEther(balance)).toFixed(4)} ${symbol}`
    } catch (error) {
      Logger.error(TAG, 'Error getting token balance', error)
      return '0 COPm'
    }
  }

  /**
   * Realiza un stake de tokens
   */
  // Modificar la función stake para usar el enfoque de authentication.ts para encontrar la cuenta
  async stake(
    amount: string,
    duration: number,
    walletAddress: Address,
    passphrase: string
  ): Promise<boolean> {
    try {
      // Validar duración
      if (
        ![STAKING_DURATIONS.DAYS_30, STAKING_DURATIONS.DAYS_60, STAKING_DURATIONS.DAYS_90].includes(
          duration
        )
      ) {
        throw new Error(i18n.t('earnFlow.staking.invalidDuration'))
      }

      // Validar que el monto sea un número válido
      if (isNaN(Number(amount)) || Number(amount) <= 0) {
        throw new Error(i18n.t('earnFlow.staking.invalidAmount'))
      }

      const amountWei = parseEther(amount, 'wei')

      // Simplificar la búsqueda de la cuenta - usar directamente el wallet
      const chain = networkConfig.viemChain.celo

      // Usar directamente getLockableViemWallet sin buscar la cuenta manualmente
      const accounts = await getKeychainAccounts()

      const formattedWalletAddress = walletAddress as Address
      const wallet = getLockableViemWallet(accounts, chain, formattedWalletAddress)

      if (!wallet) {
        Logger.error(TAG, `Could not create wallet for address ${formattedWalletAddress}`)
        throw new Error(`Could not create wallet for address ${formattedWalletAddress}`)
      }

      // Verificar balance
      const balance = (await this.client.readContract({
        address: TOKEN_ADDRESS as Address,
        abi: IERC20.abi,
        functionName: 'balanceOf',
        args: [formattedWalletAddress],
      })) as bigint

      if (balance < amountWei) {
        throw new Error(i18n.t('earnFlow.staking.insufficientBalance'))
      }

      // Verificar allowance
      const allowance = (await this.client.readContract({
        address: TOKEN_ADDRESS,
        abi: IERC20.abi,
        functionName: 'allowance',
        args: [formattedWalletAddress, STAKING_ADDRESS],
      })) as bigint

      // Aprobar tokens si es necesario
      if (allowance < amountWei) {
        // Asegurarnos de que la cuenta esté desbloqueada
        const unlocked = await wallet.unlockAccount(passphrase, 300)
        if (!unlocked) {
          throw new Error('No se pudo desbloquear la cuenta')
        }

        try {
          // @ts-ignore - El ABI de IERC20 incluye la función approve, TypeScript está siendo demasiado estricto
          const approveTx = await (wallet as any).writeContract({
            address: TOKEN_ADDRESS, // Dirección del contrato del token
            abi: IERC20.abi,
            functionName: 'approve',
            args: [
              STAKING_ADDRESS, // Dirección del contrato o wallet que va a gastar
              parseUnits(amount, 18), // Monto a aprobar (en este caso 1000 tokens con 18 decimales)
            ],
          })

          Logger.debug(TAG, `Approval transaction hash: ${approveTx}`)
          // Esperar confirmación
          await this.client.waitForTransactionReceipt({ hash: approveTx })
          Logger.debug(TAG, 'Tokens approved')
        } catch (error) {
          Logger.error(TAG, 'Error approving tokens:', error)
          throw error
        }
      }

      // Hacer stake con configuración simplificada
      try {
        // Simplificar la configuración de la transacción
        // @ts-ignore - Los tipos de viem están siendo demasiado estrictos, el código es correcto
        const stakeTx = await (wallet as any)
          .writeContract({
            address: STAKING_ADDRESS,
            abi: COPmStaking.abi,
            functionName: 'stake',
            args: [parseUnits(amount, 18), duration as any],
          })
          .catch((error: any) => {
            Logger.error(TAG, 'Error staking tokens:', error)
            throw error
          })

        Logger.debug(TAG, `Stake transaction hash: ${stakeTx}`)

        // Esperar confirmación
        await this.client.waitForTransactionReceipt({ hash: stakeTx })
        Logger.debug(TAG, 'Stake successful!')
      } catch (stakeError) {
        if (stakeError instanceof Error) {
          Logger.error(TAG, `Stake error message: ${stakeError.message}`)
          Logger.error(TAG, `Stake error stack: ${stakeError.stack}`)
        }
        throw stakeError
      }

      return true
    } catch (error) {
      Logger.error(TAG, 'Error staking tokens', error)
      showErrorMessage({
        error: error instanceof Error ? error : new Error(ErrorMessages.GENERIC_ERROR),
        context: { screen: 'MarranitoStaking', action: 'stake' },
        variant: 'sheet',
      })
      return false
    }
  }

  // Time of the latest Celo block, in seconds. The term is judged by the
  // chain, not by the phone clock, which may be wrong.
  async chainTime(): Promise<bigint> {
    const block = await this.client.getBlock()
    return block.timestamp
  }

  // Withdraws one stake whose term has ended on chain. The wallet must
  // already be unlocked. Throws MarranitoWithdrawError when nothing was sent
  // (still_locked while the term runs); once the transaction may be out,
  // resolves 'pending' if its outcome is unknown.
  async withdrawStake(
    stakeIndex: number,
    walletAddress: Address
  ): Promise<MarranitoWithdrawResult> {
    if (!Number.isInteger(stakeIndex) || stakeIndex < 0) {
      throw new MarranitoWithdrawError('not_found')
    }
    const stakes = await this.getUserStakes(walletAddress)
    const stake = stakes[stakeIndex]
    if (!stake) throw new MarranitoWithdrawError('not_found')
    if (stake.claimed) throw new MarranitoWithdrawError('already_claimed')

    const accounts = await getKeychainAccounts()
    const wallet = getLockableViemWallet(accounts, networkConfig.viemChain.celo, walletAddress)
    let chainNow: bigint
    try {
      chainNow = await this.chainTime()
    } catch (error) {
      Logger.warn(TAG, 'Could not read the chain time', error)
      throw new MarranitoWithdrawError('failed')
    }
    if (chainNow < stake.endTime) throw new MarranitoWithdrawError('still_locked', chainNow)
    let hash: Hash
    try {
      const request = await (wallet as any).prepareTransactionRequest({
        to: STAKING_ADDRESS,
        data: encodeFunctionData({
          abi: COPmStaking.abi,
          functionName: 'withdraw',
          args: [BigInt(stakeIndex)],
        }),
      })
      // Throws only when the node does not have the transaction.
      hash = await signAndBroadcast(wallet as any, this.client as any, request)
    } catch (error) {
      Logger.error(TAG, 'Error sending stake withdrawal', error)
      throw new MarranitoWithdrawError('failed')
    }
    try {
      const receipt = await this.client.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new MarranitoWithdrawError('failed')
      return { outcome: 'success' }
    } catch (error) {
      if (error instanceof MarranitoWithdrawError) throw error
      Logger.warn(TAG, 'Stake withdrawal sent, receipt unknown', error)
      return { outcome: 'pending' }
    }
  }

  /**
   * Calcula los días restantes para un stake
   */
  calculateRemainingDays(stake: Stake): number {
    const currentTime = BigInt(Math.floor(Date.now() / 1000))
    if (currentTime >= stake.endTime) return 0

    return Number((stake.endTime - currentTime) / BigInt(86400))
  }

  // What withdraw() pays: the amount plus the earnings minus the developer fee.
  async payout(stake: Stake): Promise<bigint> {
    const rewards = (await this.client.readContract({
      address: STAKING_ADDRESS,
      abi: COPmStaking.abi,
      functionName: 'calculateRewards',
      args: [
        {
          amount: stake.amount,
          startTime: stake.startTime,
          endTime: stake.endTime,
          duration: stake.duration,
          claimed: stake.claimed,
        },
      ],
    })) as bigint
    return stake.amount + rewards - (rewards * DEVELOPER_FEE_PERCENT) / BigInt(100)
  }

  /**
   * Calcula el APY efectivo basado en la duración del stake
   */
  calculateEffectiveAPY(apy: string, duration: number): string {
    // Convertir APY anual a la duración específica
    const annualAPY = parseFloat(apy)
    const durationInYears = duration / (365 * 86400) // Convertir segundos a años
    const effectiveAPY = annualAPY * durationInYears

    return effectiveAPY.toFixed(2)
  }
}

export default MarranitosContract.getInstance()
