import { ErrorMessages } from 'src/app/ErrorMessages'
import { showErrorMessage } from 'src/components/ErrorMessage'
import i18n from 'src/i18n'
import { NetworkId } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { publicClient } from 'src/viem'
import getLockableViemWallet from 'src/viem/getLockableWallet'
import { getKeychainAccounts } from 'src/web3/contracts'
import networkConfig, { networkIdToNetwork } from 'src/web3/networkConfig'
import { Address, formatEther, parseEther, parseUnits } from 'viem'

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
  early: boolean
}

// The RPC may have taken the transaction when the send call fails this way.
const MAYBE_SENT = /timeout|timed out|HttpRequestError|network request failed/i

export class MarranitoWithdrawError extends Error {
  constructor(public code: MarranitoWithdrawErrorCode) {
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

  // Withdraws one stake (early when its term has not ended on chain). The
  // wallet must already be unlocked. expectEarly is what the review showed:
  // a charge the user did not see is never taken (still_locked). Throws
  // MarranitoWithdrawError when nothing was sent; once the transaction may be
  // out, resolves 'pending' if its outcome is unknown.
  async withdrawStake(
    stakeIndex: number,
    walletAddress: Address,
    expectEarly: boolean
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
    const early = chainNow < stake.endTime
    if (early && !expectEarly) throw new MarranitoWithdrawError('still_locked')
    let hash: `0x${string}`
    try {
      // @ts-ignore - viem's writeContract typing is stricter than this ABI
      hash = await (wallet as any).writeContract({
        address: STAKING_ADDRESS,
        abi: COPmStaking.abi,
        functionName: early ? 'earlyWithdraw' : 'withdraw',
        args: [BigInt(stakeIndex)],
      })
    } catch (error) {
      Logger.error(TAG, 'Error sending stake withdrawal', error)
      const text = error instanceof Error ? `${error.name} ${error.message}` : String(error)
      if (MAYBE_SENT.test(text)) return { outcome: 'pending', early }
      throw new MarranitoWithdrawError('failed')
    }
    try {
      const receipt = await this.client.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new MarranitoWithdrawError('failed')
      return { outcome: 'success', early }
    } catch (error) {
      if (error instanceof MarranitoWithdrawError) throw error
      Logger.warn(TAG, 'Stake withdrawal sent, receipt unknown', error)
      return { outcome: 'pending', early }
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

  /**
   * Calcula la penalización por retiro anticipado (20%)
   */
  calculateEarlyWithdrawPenalty(stake: Stake): { penalty: string; finalAmount: string } {
    const amount = stake.amount
    const penalty = (amount * BigInt(20)) / BigInt(100)
    const finalAmount = amount - penalty

    return {
      penalty: formatEther(penalty),
      finalAmount: formatEther(finalAmount),
    }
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
