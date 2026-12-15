import BigNumber from 'bignumber.js'
import { STATIC_GAS_PADDING } from 'src/config'
import { TokenBalance } from 'src/tokens/slice'
import { Network } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { sleep } from 'src/utils/sleep'
import { publicClient } from 'src/viem'
import {
  TransactionRequest,
  getFeeCurrencyAddress,
  getFeeDecimals,
  getMaxGasFee,
  tryEstimateTransactions,
} from 'src/viem/prepareTransactions'
import { Address, Hash, TransactionNotFoundError, erc20Abi, keccak256 } from 'viem'

const TAG = 'viem/feeCurrencyAtSend'
const LOOKUP_ATTEMPTS = 3
const LOOKUP_DELAY_MS = 1000

// What the transaction spends besides gas, in token units. Needed so a fee
// currency equal to the spent token is only picked when amount + gas fit.
export interface SpendInfo {
  tokenId: string
  amount: BigNumber
}

// Reads the on-chain balance of every fee currency candidate. The cached
// balances in the store are not refreshed between the transactions of one
// flow, so after an approve paid in CELO the cache still shows the CELO the
// approve already spent. A candidate whose read fails keeps its cached value.
export async function readLiveFeeCurrencyBalances(
  network: Network,
  feeCurrencies: TokenBalance[],
  address: Address
): Promise<TokenBalance[]> {
  const client = publicClient[network]
  return Promise.all(
    feeCurrencies.map(async (feeCurrency) => {
      try {
        const raw: bigint = feeCurrency.isNative
          ? await client.getBalance({ address })
          : await client.readContract({
              address: feeCurrency.address as Address,
              abi: erc20Abi,
              functionName: 'balanceOf',
              args: [address],
            })
        return {
          ...feeCurrency,
          balance: new BigNumber(raw.toString()).shiftedBy(-feeCurrency.decimals),
        }
      } catch (error) {
        Logger.warn(TAG, `Live balance read failed for ${feeCurrency.symbol}, using cached`, error)
        return feeCurrency
      }
    })
  )
}

export function feeCurrencyOfTransaction(
  tx: TransactionRequest,
  feeCurrencies: TokenBalance[]
): TokenBalance | undefined {
  const address = 'feeCurrency' in tx ? tx.feeCurrency : undefined
  if (!address) {
    return feeCurrencies.find((feeCurrency) => feeCurrency.isNative)
  }
  const lower = address.toLowerCase()
  return feeCurrencies.find(
    (feeCurrency) =>
      !feeCurrency.isNative && getFeeCurrencyAddress(feeCurrency)?.toLowerCase() === lower
  )
}

// Max fee the node reserves for the transaction, in fee token units.
export function maxFeeInTokenUnits(tx: TransactionRequest, feeCurrency: TokenBalance): BigNumber {
  return getMaxGasFee([tx]).shiftedBy(-getFeeDecimals([tx], feeCurrency))
}

export function feeCurrencyCovers(
  tx: TransactionRequest,
  feeCurrency: TokenBalance,
  spend?: SpendInfo
): boolean {
  let needed = maxFeeInTokenUnits(tx, feeCurrency)
  if (feeCurrency.isNative && tx.value) {
    needed = needed.plus(new BigNumber(tx.value.toString()).shiftedBy(-feeCurrency.decimals))
  }
  if (spend && spend.tokenId === feeCurrency.tokenId) {
    needed = needed.plus(spend.amount)
  }
  return feeCurrency.balance.isGreaterThanOrEqualTo(needed)
}

// Prices an already prepared transaction in another fee currency. The gas
// limit is kept (no new simulation: a tx that follows an approve cannot be
// simulated before the approve lands); only the non-native padding is
// removed or added.
export async function repriceForFeeCurrency(
  tx: TransactionRequest,
  feeCurrency: TokenBalance
): Promise<TransactionRequest | null> {
  if (!tx.gas) return null
  const wasNonNative = 'feeCurrency' in tx && !!tx.feeCurrency
  const padding = BigInt(wasNonNative ? STATIC_GAS_PADDING : 0)
  const {
    feeCurrency: _feeCurrency,
    maxFeePerGas: _maxFeePerGas,
    maxPriorityFeePerGas: _maxPriorityFeePerGas,
    _baseFeePerGas,
    ...rest
  } = tx as TransactionRequest & { feeCurrency?: Address }
  const baseGas = tx.gas > padding ? tx.gas - padding : tx.gas
  const baseEstimated =
    tx._estimatedGasUse && tx._estimatedGasUse > padding
      ? tx._estimatedGasUse - padding
      : tx._estimatedGasUse
  const repriced = await tryEstimateTransactions(
    [{ ...rest, gas: baseGas, _estimatedGasUse: baseEstimated } as TransactionRequest],
    feeCurrency
  )
  return repriced?.[0] ?? null
}

// Keeps the prepared fee currency when its live balance covers the max fee.
// Otherwise walks the candidates in their priority order (CELO, Pesos, USDm,
// USDC, USDT) and returns the first one that covers the repriced tx. Returns
// null when no candidate covers it.
export async function pickFeeCurrencyForSend({
  tx,
  liveFeeCurrencies,
  spend,
  exclude,
}: {
  tx: TransactionRequest
  liveFeeCurrencies: TokenBalance[]
  spend?: SpendInfo
  exclude: string[]
}): Promise<{ tx: TransactionRequest; feeCurrency: TokenBalance } | null> {
  const current = feeCurrencyOfTransaction(tx, liveFeeCurrencies)
  if (current && !exclude.includes(current.tokenId) && feeCurrencyCovers(tx, current, spend)) {
    return { tx, feeCurrency: current }
  }
  for (const candidate of liveFeeCurrencies) {
    if (candidate.tokenId === current?.tokenId || exclude.includes(candidate.tokenId)) continue
    if (candidate.balance.isLessThanOrEqualTo(0)) continue
    let repriced: TransactionRequest | null = null
    try {
      repriced = await repriceForFeeCurrency(tx, candidate)
    } catch (error) {
      Logger.warn(TAG, `Repricing in ${candidate.symbol} failed`, error)
    }
    if (repriced && feeCurrencyCovers(repriced, candidate, spend)) {
      return { tx: repriced, feeCurrency: candidate }
    }
  }
  return null
}

export function isInsufficientFundsError(error: unknown): boolean {
  let current: any = error
  for (let depth = 0; current && depth < 6; depth++) {
    const text = [current.message, current.details, current.shortMessage]
      .filter((part) => typeof part === 'string')
      .join(' ')
    if (/insufficient funds/i.test(text)) return true
    current = current.cause
  }
  return false
}

export function hashOfSignedTransaction(signed: string): Hash | null {
  try {
    return keccak256(signed as `0x${string}`)
  } catch {
    return null
  }
}

// After a failed broadcast: does the node have the signed transaction?
// 'not-found' is the only answer that makes a rebuild safe.
export async function lookupBroadcastTransaction(
  network: Network,
  hash: Hash
): Promise<'found' | 'not-found' | 'unknown'> {
  let notFound = false
  for (let attempt = 0; attempt < LOOKUP_ATTEMPTS; attempt++) {
    try {
      await publicClient[network].getTransaction({ hash })
      return 'found'
    } catch (error) {
      notFound = error instanceof TransactionNotFoundError
      if (attempt < LOOKUP_ATTEMPTS - 1) await sleep(LOOKUP_DELAY_MS)
    }
  }
  return notFound ? 'not-found' : 'unknown'
}

// Plain decimal amounts (never wei digit runs) so the Sentry scrubber keeps
// them; symbols instead of addresses.
export function describeFeeCandidates(
  tx: TransactionRequest,
  feeCurrencies: TokenBalance[]
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const feeCurrency of feeCurrencies) {
    out[`${feeCurrency.symbol}_balance`] = feeCurrency.balance.precision(6).toString()
  }
  const used = feeCurrencyOfTransaction(tx, feeCurrencies)
  if (used && tx.gas && tx.maxFeePerGas) {
    try {
      out[`${used.symbol}_max_fee`] = maxFeeInTokenUnits(tx, used).precision(6).toString()
    } catch {
      // fee decimals unknown for this candidate; balances are still reported
    }
  }
  return out
}
