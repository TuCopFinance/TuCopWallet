import BigNumber from 'bignumber.js'
import { STATIC_GAS_PADDING } from 'src/config'
import { addFeeCurrencyBreadcrumb } from 'src/sentry/breadcrumbs'
import {
  BusinessFeature,
  BusinessProvider,
  captureBusinessError,
} from 'src/sentry/captureBusinessError'
import { TokenBalance } from 'src/tokens/slice'
import { Network } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { sleep } from 'src/utils/sleep'
import { publicClient } from 'src/viem'
import { estimateFeesPerGas } from 'src/viem/estimateFeesPerGas'
import {
  SHORTCUT_NON_NATIVE_BUFFER_BPS,
  TransactionRequest,
  getFeeCurrencyAddress,
  getFeeDecimals,
  getMaxGasFee,
} from 'src/viem/prepareTransactions'
import { networkIdToNetwork } from 'src/web3/networkConfig'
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
  if (spend && spend.tokenId === feeCurrency.tokenId) {
    // For a native send the spend is also the tx value: count it once.
    needed = needed.plus(spend.amount)
  } else if (feeCurrency.isNative && tx.value) {
    needed = needed.plus(new BigNumber(tx.value.toString()).shiftedBy(-feeCurrency.decimals))
  }
  return feeCurrency.balance.isGreaterThanOrEqualTo(needed)
}

// Prices an already prepared transaction in another fee currency. The gas
// limit is kept (no new simulation: a tx that follows an approve cannot be
// simulated before the approve lands). The limit is rebuilt from the native
// gas every time, so repricing twice gives the same gas:
// - caller-supplied gas (_nativeGas set): native, or native + padding + 25%
//   for a non-native target, the same rule prepareTransactions applies;
// - wallet-estimated gas: the limit minus the non-native padding, plus the
//   padding again for a non-native target.
export function nativeGasOf(tx: TransactionRequest): bigint | undefined {
  if (!tx.gas) return undefined
  if (tx._nativeGas) return tx._nativeGas
  const wasNonNative = 'feeCurrency' in tx && !!tx.feeCurrency
  const padding = BigInt(wasNonNative ? STATIC_GAS_PADDING : 0)
  return tx.gas > padding ? tx.gas - padding : tx.gas
}

export function gasLimitForFeeCurrency(
  tx: TransactionRequest,
  feeCurrency: TokenBalance
): bigint | undefined {
  const nativeGas = nativeGasOf(tx)
  if (nativeGas === undefined) return undefined
  if (feeCurrency.isNative) return nativeGas
  const buffer = tx._nativeGas
    ? (nativeGas * SHORTCUT_NON_NATIVE_BUFFER_BPS) / BigInt(10_000)
    : BigInt(0)
  return nativeGas + BigInt(STATIC_GAS_PADDING) + buffer
}

export async function repriceForFeeCurrency(
  tx: TransactionRequest,
  feeCurrency: TokenBalance
): Promise<TransactionRequest | null> {
  const nativeGas = nativeGasOf(tx)
  const gas = gasLimitForFeeCurrency(tx, feeCurrency)
  if (!tx.gas || nativeGas === undefined || gas === undefined) return null
  const feeCurrencyAddress = getFeeCurrencyAddress(feeCurrency)
  const { maxFeePerGas, maxPriorityFeePerGas, baseFeePerGas } = await estimateFeesPerGas(
    publicClient[networkIdToNetwork[feeCurrency.networkId]],
    feeCurrencyAddress
  )
  const {
    feeCurrency: _feeCurrency,
    maxFeePerGas: _maxFeePerGas,
    maxPriorityFeePerGas: _maxPriorityFeePerGas,
    _baseFeePerGas,
    _estimatedGasUse,
    ...rest
  } = tx as TransactionRequest & { feeCurrency?: Address }
  let estimated: bigint | undefined
  if (_estimatedGasUse) {
    const added = tx.gas - nativeGas
    const nativeEstimated = _estimatedGasUse > added ? _estimatedGasUse - added : _estimatedGasUse
    estimated = nativeEstimated + (gas - nativeGas)
  }
  return {
    ...rest,
    gas,
    _estimatedGasUse: estimated,
    maxFeePerGas,
    maxPriorityFeePerGas,
    _baseFeePerGas: baseFeePerGas,
    ...(feeCurrencyAddress && { feeCurrency: feeCurrencyAddress }),
  } as TransactionRequest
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

// The spent token cannot cover the amount (plus the fee, when the fee is paid
// in that same token and no other fee currency covers it). Sending would only
// burn a fee: Celo debits the max fee in the fee token before the call runs,
// so the router's pull fails. Squid's router then reverts through its Permit2
// fallback with AllowanceExpired(0), which is what the store gold buys showed.
export class SpendBalanceShortError extends Error {
  constructor() {
    super('spend_balance_short')
    this.name = 'SpendBalanceShortError'
  }
}

export function spendTokenIsShort({
  tx,
  liveFeeCurrencies,
  spend,
  noOtherFeeCurrency,
}: {
  tx: TransactionRequest
  liveFeeCurrencies: TokenBalance[]
  spend: SpendInfo
  noOtherFeeCurrency: boolean
}): boolean {
  const spendToken = liveFeeCurrencies.find((feeCurrency) => feeCurrency.tokenId === spend.tokenId)
  if (!spendToken) return false
  if (spendToken.balance.isLessThan(spend.amount)) return true
  if (!noOtherFeeCurrency) return false
  const current = feeCurrencyOfTransaction(tx, liveFeeCurrencies)
  if (current?.tokenId !== spend.tokenId) return false
  try {
    return !feeCurrencyCovers(tx, current, spend)
  } catch {
    // A tx without gas fields cannot be priced: send it as prepared.
    return false
  }
}

// Quotes read the cached store balances, which can be minutes old: a buy that
// failed right before has already paid its fee. Reads the spent token and the
// fee currencies on chain so the same-token fee check sees the real balance.
// A failed read keeps the cached value.
export async function withLiveSpendBalances({
  network,
  spendToken,
  feeCurrencies,
  address,
}: {
  network: Network
  spendToken: TokenBalance
  feeCurrencies: TokenBalance[]
  address: Address
}): Promise<{ spendToken: TokenBalance; feeCurrencies: TokenBalance[] }> {
  const liveFeeCurrencies = await readLiveFeeCurrencyBalances(network, feeCurrencies, address)
  const asFeeCurrency = liveFeeCurrencies.find(
    (feeCurrency) => feeCurrency.tokenId === spendToken.tokenId
  )
  if (asFeeCurrency) {
    return {
      spendToken: { ...spendToken, balance: asFeeCurrency.balance },
      feeCurrencies: liveFeeCurrencies,
    }
  }
  const [liveSpendToken] = await readLiveFeeCurrencyBalances(network, [spendToken], address)
  return { spendToken: liveSpendToken ?? spendToken, feeCurrencies: liveFeeCurrencies }
}

// The node refuses a non-native fee currency it cannot price or does not
// accept. Nothing was broadcast, so another fee currency can be tried.
const FEE_CURRENCY_REFUSAL =
  /non-whitelisted fee[ -]currency|unregistered fee[ -]currency|fee[ -]currency (?:address )?(?:is )?not (?:whitelisted|allowlisted|allowed|registered|supported)|(?:could not get|cannot get|unable to get|failed to get|no|missing) (?:the )?exchange rate/i
export function isFeeCurrencyRefusalError(error: unknown): boolean {
  let current: any = error
  for (let depth = 0; current && depth < 6; depth++) {
    const text = [current.message, current.details, current.shortMessage]
      .filter((part) => typeof part === 'string')
      .join(' ')
    if (FEE_CURRENCY_REFUSAL.test(text)) return true
    current = current.cause
  }
  return false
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

// Same send-time check and retry as sendWithFeeCurrencyFallback in
// src/viem/saga.ts, for flows that sign outside a saga (subsidy claim) or
// that build their own transaction (dollarsSpend 7702). The candidates are
// tried in the order given; the first one is the prepared fee currency.
export async function sendWithLiveFeeCurrency({
  wallet,
  network,
  tx: preparedTransaction,
  feeCurrencies: candidates,
  spend,
  report,
  nonce,
}: {
  wallet: any
  network: Network
  tx: TransactionRequest
  feeCurrencies: TokenBalance[]
  spend?: SpendInfo
  report: { feature: BusinessFeature; provider: BusinessProvider }
  nonce?: number
}): Promise<{
  hash: Hash
  tx: TransactionRequest
  feeCurrency: TokenBalance | undefined
  attempts: number
}> {
  const address = wallet.account.address as Address
  const txNonce =
    nonce ?? (await publicClient[network].getTransactionCount({ address, blockTag: 'pending' }))
  let tx = preparedTransaction
  let feeCurrencies =
    candidates.length > 0 ? await readLiveFeeCurrencyBalances(network, candidates, address) : []
  const tried: string[] = []

  if (feeCurrencies.length > 0) {
    let picked: { tx: TransactionRequest; feeCurrency: TokenBalance } | null = null
    try {
      picked = await pickFeeCurrencyForSend({
        tx,
        liveFeeCurrencies: feeCurrencies,
        spend,
        exclude: [],
      })
    } catch (error) {
      Logger.warn(TAG, 'Fee currency check at send failed', error)
    }
    if (picked && picked.tx !== tx) {
      const from = feeCurrencyOfTransaction(tx, feeCurrencies)?.symbol ?? 'unknown'
      Logger.warn(TAG, `Fee currency switched at send from ${from} to ${picked.feeCurrency.symbol}`)
      addFeeCurrencyBreadcrumb(picked.feeCurrency, {
        origin: `${report.feature}:switch_at_send_from_${from}`,
        stage: 'sent',
      })
      tx = picked.tx
    }
  }

  const maxAttempts = feeCurrencies.length + 1
  for (let attempt = 0; ; attempt++) {
    const signedTx = (await wallet.signTransaction({ ...tx, nonce: txNonce })) as `0x${string}`
    try {
      const hash = (await wallet.sendRawTransaction({ serializedTransaction: signedTx })) as Hash
      return {
        hash,
        tx,
        feeCurrency: feeCurrencyOfTransaction(tx, feeCurrencies),
        attempts: attempt + 1,
      }
    } catch (error) {
      const hash = hashOfSignedTransaction(signedTx)
      const lookup = hash ? await lookupBroadcastTransaction(network, hash) : ('unknown' as const)
      const insufficientFunds = isInsufficientFundsError(error)
      const used = feeCurrencyOfTransaction(tx, feeCurrencies)
      const refused =
        !insufficientFunds &&
        !!used &&
        !used.isNative &&
        lookup === 'not-found' &&
        isFeeCurrencyRefusalError(error)
      if (insufficientFunds && lookup !== 'found') {
        captureBusinessError(error, {
          feature: report.feature,
          provider: report.provider,
          action: 'send_insufficient_gas',
          errorCode: 'insufficient_funds_for_gas',
          extra: {
            txHash: hash ?? 'unknown',
            feeCurrencyTried: used?.symbol ?? 'unknown',
            broadcastLookup: lookup,
            attempt,
            ...describeFeeCandidates(tx, feeCurrencies),
          },
        })
      }
      // Only a not-found answer means nothing left the phone; otherwise the
      // caller's receipt wait decides between success and pending.
      if (hash && lookup !== 'not-found') {
        Logger.warn(
          TAG,
          lookup === 'found'
            ? 'Broadcast call failed but the node has the transaction'
            : 'Broadcast failed and the node could not be asked; treating as pending',
          hash
        )
        return { hash, tx, feeCurrency: used, attempts: attempt + 1 }
      }
      if ((!insufficientFunds && !refused) || attempt + 1 >= maxAttempts) {
        throw error
      }
      if (used) tried.push(used.tokenId)
      try {
        feeCurrencies = await readLiveFeeCurrencyBalances(network, candidates, address)
      } catch (readError) {
        Logger.warn(TAG, 'Fee currency retry balance read failed', readError)
        throw error
      }
      let next: { tx: TransactionRequest; feeCurrency: TokenBalance } | null = null
      try {
        next = await pickFeeCurrencyForSend({
          tx,
          liveFeeCurrencies: feeCurrencies,
          spend,
          exclude: tried,
        })
      } catch (pickError) {
        Logger.warn(TAG, 'Fee currency retry pick failed', pickError)
      }
      if (!next) {
        throw error
      }
      Logger.warn(
        TAG,
        `Retrying send with fee currency ${next.feeCurrency.symbol} after ${
          refused ? 'fee currency refusal' : 'insufficient funds'
        }`
      )
      tx = next.tx
    }
  }
}
