import { endTransactional, pinTransactional } from 'src/pincode/PasswordCache'
import { inFlightAdvance } from 'src/lib/useTransactionInFlight/slice'
import { addFeeCurrencyBreadcrumb, addTxSubmittedBreadcrumb } from 'src/sentry/breadcrumbs'
import {
  BusinessFeature,
  BusinessProvider,
  captureBusinessError,
} from 'src/sentry/captureBusinessError'
import {
  feeCurrenciesSelector,
  nativeFeeCurrencySelector,
  tokensByIdSelector,
} from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { BaseStandbyTransaction, addStandbyTransaction } from 'src/transactions/slice'
import { Network, NetworkId } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { publicClient } from 'src/viem'
import {
  SpendInfo,
  describeFeeCandidates,
  feeCurrencyOfTransaction,
  hashOfSignedTransaction,
  isFeeCurrencyRefusalError,
  isInsufficientFundsError,
  lookupBroadcastTransaction,
  pickFeeCurrencyForSend,
  readLiveFeeCurrencyBalances,
  SpendBalanceShortError,
  spendTokenIsShort,
} from 'src/viem/feeCurrencyAtSend'
import { TransactionRequest, getFeeCurrencyToken } from 'src/viem/prepareTransactions'
import {
  SerializableTransactionRequest,
  getPreparedTransactions,
} from 'src/viem/preparedTransactionSerialization'
import {
  findRecordByIndexSelector,
  markConfirmed,
  markFailed,
  recordSent,
} from 'src/viem/sentTransactionLog'
import { getViemWallet } from 'src/web3/contracts'
import networkConfig from 'src/web3/networkConfig'
import { getConnectedUnlockedAccount } from 'src/web3/saga'
import { getNetworkFromNetworkId } from 'src/web3/utils'
import { call, delay, put, select } from 'typed-redux-saga'
import { Address, Hash, TransactionReceiptNotFoundError } from 'viem'
import { getTransactionCount } from 'viem/actions'

const TAG = 'viem/saga'

// Mempool-commit polling knobs. 100ms is faster than a Celo block (~1s) and
// well within the observed propagation window (typically < 400ms in prod).
// The 2s cap bounds worst-case latency added to a multi-tx flow: after 20
// polls we accept the risk and proceed. If mempool truly didn't commit in
// 2s the next submission may still race, but that's the same failure mode
// we had before this guard.
const MEMPOOL_POLL_MS = 100
const MEMPOOL_POLL_MAX_ATTEMPTS = 20

/**
 * Poll `getTransactionCount('pending')` until it reaches (submittedNonce + 1),
 * meaning Forno has committed the just-submitted tx to its mempool state and
 * is ready to accept the next sequential nonce. Bounded by
 * MEMPOOL_POLL_MAX_ATTEMPTS to avoid hanging on Forno flakiness — if we hit
 * the cap we log a warn and fall through, matching the pre-guard behavior.
 */
export function* waitForMempoolCommit(wallet: any, address: `0x${string}`, submittedNonce: number) {
  const expected = submittedNonce + 1
  Logger.info(
    `${TAG}/waitForMempoolCommit`,
    `MEMPOOL_WAIT start submittedNonce=${submittedNonce} expecting_pending_nonce>=${expected} address=${address}`
  )
  for (let attempt = 0; attempt < MEMPOOL_POLL_MAX_ATTEMPTS; attempt++) {
    // @ts-ignore typed-redux-saga erases parameterized types
    const pendingNonce: number = yield* call(getTransactionCount, wallet, {
      address,
      blockTag: 'pending',
    })
    if (pendingNonce >= expected) {
      return
    }
    yield* delay(MEMPOOL_POLL_MS)
  }
  Logger.warn(
    `${TAG}/waitForMempoolCommit`,
    `pending nonce never reached ${expected} after ${MEMPOOL_POLL_MAX_ATTEMPTS} polls; proceeding anyway`
  )
}

export interface SendPreparedTransactionsOptions {
  // Sentry tags for the gas failure report. Defaults: transactions/internal.
  feature?: BusinessFeature
  provider?: BusinessProvider
  // Token amount the flow spends, so the spent token is only used as fee
  // currency when amount + gas fit in its balance.
  spend?: SpendInfo
  // In-flight descriptor to move one step forward after each tx is sent
  // (gold progress rows). Only flows that ask for it are touched.
  progressFlowId?: string
}

function* readLiveFeeCurrencies(networkId: NetworkId, network: Network, address: Address) {
  const cached: TokenBalance[] = yield* select(feeCurrenciesSelector, networkId)
  if (cached.length === 0) return cached
  const live: TokenBalance[] = yield* call(readLiveFeeCurrencyBalances, network, cached, address)
  return live
}

// Signs and broadcasts one prepared transaction. Right before signing, the
// fee currency is checked against on-chain balances (the cached ones go stale
// inside a multi-tx flow, e.g. the CELO an approve just spent). When the node
// still rejects the send for insufficient funds, the signed hash is looked up
// first: only when the node does not know it is the tx rebuilt with the next
// fee currency (same nonce, so at most one version can ever land).
export function* sendWithFeeCurrencyFallback({
  wallet,
  network,
  networkId,
  preparedTransaction,
  nonce,
  isGasSubsidized,
  options,
}: {
  wallet: any
  network: Network
  networkId: NetworkId
  preparedTransaction: TransactionRequest
  nonce: number
  isGasSubsidized: boolean
  options: SendPreparedTransactionsOptions
}) {
  const address = wallet.account.address as Address
  let tx = preparedTransaction
  let feeCurrencies: TokenBalance[] = []
  const tried: string[] = []

  if (!isGasSubsidized) {
    feeCurrencies = yield* call(readLiveFeeCurrencies, networkId, network, address)
    let picked: { tx: TransactionRequest; feeCurrency: TokenBalance } | null = null
    let feeCheckFailed = false
    if (feeCurrencies.length > 0) {
      try {
        picked = yield* call(pickFeeCurrencyForSend, {
          tx,
          liveFeeCurrencies: feeCurrencies,
          spend: options.spend,
          exclude: [],
        })
      } catch (error) {
        // The check is a safety net: when it cannot run, send as prepared.
        feeCheckFailed = true
        Logger.warn(`${TAG}/sendTransactionsSaga`, 'Fee currency check at send failed', error)
      }
      if (picked && picked.tx !== tx) {
        const from = feeCurrencyOfTransaction(tx, feeCurrencies)?.symbol ?? 'unknown'
        Logger.warn(
          `${TAG}/sendTransactionsSaga`,
          `Fee currency switched at send from ${from} to ${picked.feeCurrency.symbol}`
        )
        // A breadcrumb, not an event: when many users run low on CELO this
        // would otherwise raise one Sentry event per transaction.
        addFeeCurrencyBreadcrumb(picked.feeCurrency, {
          origin: `${options.feature ?? 'transactions'}:switch_at_send_from_${from}`,
          stage: 'sent',
        })
        tx = picked.tx
      }
      if (
        options.spend &&
        spendTokenIsShort({
          tx,
          liveFeeCurrencies: feeCurrencies,
          spend: options.spend,
          noOtherFeeCurrency: !picked && !feeCheckFailed,
        })
      ) {
        throw new SpendBalanceShortError()
      }
    }
  }

  const maxAttempts = feeCurrencies.length + 1
  for (let attempt = 0; ; attempt++) {
    const signedTx = (yield* call([wallet, 'signTransaction'], {
      ...tx,
      nonce,
    } as any)) as `0x${string}`
    try {
      const hash = (yield* call([wallet, 'sendRawTransaction'], {
        serializedTransaction: signedTx,
      })) as Hash
      return { hash, tx }
    } catch (error) {
      const hash = hashOfSignedTransaction(signedTx)
      const lookup = hash
        ? yield* call(lookupBroadcastTransaction, network, hash)
        : ('unknown' as const)
      const insufficientFunds = !isGasSubsidized && isInsufficientFundsError(error)
      const used = feeCurrencyOfTransaction(tx, feeCurrencies)
      const refused =
        !isGasSubsidized &&
        !insufficientFunds &&
        !!used &&
        !used.isNative &&
        lookup === 'not-found' &&
        isFeeCurrencyRefusalError(error)
      if (insufficientFunds && lookup !== 'found') {
        captureBusinessError(error, {
          feature: options.feature ?? 'transactions',
          provider: options.provider ?? 'internal',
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
      // Only a not-found answer means nothing left the phone. When the node
      // has the tx, or cannot be asked, the receipt wait decides between
      // success and pending, so the user is never invited to send it twice.
      if (hash && lookup !== 'not-found') {
        Logger.warn(
          `${TAG}/sendTransactionsSaga`,
          lookup === 'found'
            ? 'Broadcast call failed but the node has the transaction'
            : 'Broadcast failed and the node could not be asked; treating as pending',
          hash
        )
        return { hash, tx }
      }
      if ((!insufficientFunds && !refused) || attempt + 1 >= maxAttempts) {
        throw error
      }
      if (used) tried.push(used.tokenId)
      try {
        feeCurrencies = yield* call(readLiveFeeCurrencies, networkId, network, address)
      } catch (readError) {
        Logger.warn(TAG, 'Fee currency retry balance read failed', readError)
        throw error
      }
      let next: { tx: TransactionRequest; feeCurrency: TokenBalance } | null = null
      try {
        next = yield* call(pickFeeCurrencyForSend, {
          tx,
          liveFeeCurrencies: feeCurrencies,
          spend: options.spend,
          exclude: tried,
        })
      } catch (pickError) {
        Logger.warn(`${TAG}/sendTransactionsSaga`, 'Fee currency retry pick failed', pickError)
      }
      if (!next) {
        throw error
      }
      Logger.warn(
        `${TAG}/sendTransactionsSaga`,
        `Retrying send with fee currency ${next.feeCurrency.symbol} after ${
          refused ? 'fee currency refusal' : 'insufficient funds'
        }`
      )
      tx = next.tx
    }
  }
}

/**
 * Sends prepared transactions and adds standby transactions to the store.
 * Returns the hashes of the sent transactions. Throws if the transactions fail
 * to be sent to the network.
 *
 * Idempotency: each submission is logged (nonce + hash + index) to the
 * `sentTransactionLog` slice BEFORE the next iteration begins. On saga reentry
 * after a crash/restart with the same `flowId`, previously-confirmed records
 * are skipped, previously-pending records are awaited via
 * `waitForTransactionReceipt` instead of re-broadcast, and failed records are
 * re-attempted. This avoids double-spend / nonce collisions when the user
 * relaunches a flow that crashed mid-batch.
 *
 * @param {string} serializablePreparedTransactions - serialized prepared
 * transactions
 * @param {number} networkId - network id of the network the transactions are
 * being sent on
 * @param {number} createBaseStandbyTransactions - functions that create the
 * standby transactions, each element corresponding to the prepared transaction
 * of the matching index. It can return null if no standby transaction is needed.
 * @param {boolean} isGasSubsidized - an optional boolean that indicates whether
 * gas is subsidized for the transaction, which means an internal rpc node will be
 * used instead of the default alchemy rpc node
 * @param {string} flowId - optional idempotency key. Defaults to a per-call
 * unique value so existing callers that do not need reentry-safety behave the
 * same as before. Pass a stable id (e.g. a swap/earn flow id) to opt into the
 * resume-on-restart behaviour described above.
 */
export class UnresolvedTransactionError extends Error {
  constructor(readonly hash: string) {
    super(`an earlier transaction of this flow may still land: ${hash}`)
    this.name = 'UnresolvedTransactionError'
  }
}

async function hasReceipt(network: Network, hash: string): Promise<boolean> {
  try {
    await publicClient[network].getTransactionReceipt({ hash: hash as Hash })
    return true
  } catch (err) {
    if (err instanceof TransactionReceiptNotFoundError) return false
    throw err
  }
}

// Whether a sent transaction whose receipt wait failed was mined, can no
// longer land (its nonce went to another transaction) or is still unknown.
// Any failed read counts as unknown.
export async function resolveFailedRecord(
  network: Network,
  address: Address,
  record: { hash: string; nonce: number }
): Promise<'mined' | 'replaced' | 'unknown'> {
  try {
    if (await hasReceipt(network, record.hash)) return 'mined'
    const latest = await publicClient[network].getTransactionCount({
      address,
      blockTag: 'latest',
    })
    if (latest <= record.nonce) return 'unknown'
    // The nonce is used: read the receipt once more in case this node lagged.
    return (await hasReceipt(network, record.hash)) ? 'mined' : 'replaced'
  } catch {
    return 'unknown'
  }
}

export function* sendPreparedTransactions(
  serializablePreparedTransactions: SerializableTransactionRequest[],
  networkId: NetworkId,
  createBaseStandbyTransactions: ((
    transactionHash: string,
    feeCurrencyId?: string
  ) => BaseStandbyTransaction | null)[],
  isGasSubsidized: boolean = false,
  flowId: string = `viem-${Date.now()}-${Math.random()}`,
  options: SendPreparedTransactionsOptions = {}
) {
  if (serializablePreparedTransactions.length !== createBaseStandbyTransactions.length) {
    throw new Error('Mismatch in number of prepared transactions and standby transaction creators')
  }

  const network = getNetworkFromNetworkId(networkId)
  if (!network) {
    throw new Error(`No matching network found for network id: ${networkId}`)
  }

  const wallet = yield* call(getViemWallet, networkConfig.viemChain[network], isGasSubsidized)
  if (!wallet.account) {
    // this should never happen
    throw new Error('No account found in the wallet')
  }

  // Unlock account before executing tx
  yield* call(getConnectedUnlockedAccount)

  Logger.info(
    `${TAG}/sendTransactionsSaga`,
    `SEND_SAGA_START flowId=${flowId} preparedTxCount=${serializablePreparedTransactions.length} networkId=${networkId}`
  )

  // Hold the PIN cache for the duration of this multi-step transactional saga
  // so the inactivity TTL cannot expire between signing iterations and force
  // a mid-flow PIN re-prompt. Released on success, failure, or abort.
  const account = wallet.account.address
  pinTransactional(account)
  try {
    // @ts-ignore typed-redux-saga erases the parameterized types causing error, we can address this separately
    let nonce: number = yield* call(getTransactionCount, wallet, {
      address: wallet.account.address,
      blockTag: 'pending',
    })

    const preparedTransactions = getPreparedTransactions(serializablePreparedTransactions)
    const txHashes: Hash[] = []
    for (let i = 0; i < preparedTransactions.length; i++) {
      const preparedTransaction = preparedTransactions[i]
      const createBaseStandbyTransaction = createBaseStandbyTransactions[i]

      // Idempotency check: was this index already submitted on a prior saga
      // run with the same flowId? If so, skip resending (confirmed), wait for
      // receipt (pending), or fall through to re-attempt (failed).
      const existing = yield* select(findRecordByIndexSelector, flowId, i)
      if (existing && existing.status === 'confirmed') {
        Logger.debug(
          `${TAG}/sendTransactionsSaga`,
          `Skipping already-confirmed tx at index ${i} for flow ${flowId}`,
          existing.hash
        )
        // Advance the local nonce so subsequent un-submitted entries pick up
        // the correct value.
        nonce = Math.max(nonce, existing.nonce + 1)
        txHashes.push(existing.hash as Hash)
        continue
      }
      if (existing && existing.status === 'pending') {
        Logger.debug(
          `${TAG}/sendTransactionsSaga`,
          `Awaiting receipt for already-sent tx at index ${i} for flow ${flowId}`,
          existing.hash
        )
        try {
          // @ts-ignore typed-redux-saga loses the parameterized client type
          yield* call(publicClient[network].waitForTransactionReceipt, {
            hash: existing.hash as Hash,
          })
          yield* put(markConfirmed({ flowId, hash: existing.hash }))
        } catch (err) {
          yield* put(markFailed({ flowId, hash: existing.hash }))
          throw err
        }
        nonce = Math.max(nonce, existing.nonce + 1)
        txHashes.push(existing.hash as Hash)
        continue
      }
      if (existing && existing.status === 'failed') {
        // 'failed' only means the receipt wait threw: the transaction left and
        // may still land. Sign again only once its nonce went to another one.
        const outcome = yield* call(resolveFailedRecord, network, account, existing)
        if (outcome !== 'replaced') {
          if (outcome === 'mined') yield* put(markConfirmed({ flowId, hash: existing.hash }))
          else throw new UnresolvedTransactionError(existing.hash)
          nonce = Math.max(nonce, existing.nonce + 1)
          txHashes.push(existing.hash as Hash)
          continue
        }
      }

      const txNonce = nonce++
      const { hash, tx: sentTransaction } = yield* call(sendWithFeeCurrencyFallback, {
        wallet,
        network,
        networkId,
        preparedTransaction,
        nonce: txNonce,
        isGasSubsidized,
        options,
      })

      // Persist the submission BEFORE moving on, so a crash on the next
      // iteration can resume from this point on reentry.
      yield* put(recordSent({ flowId, index: i, nonce: txNonce, hash }))

      Logger.debug(
        `${TAG}/sendTransactionsSaga`,
        'Successfully sent transaction to the network',
        hash
      )

      // Mempool commit race: `sendRawTransaction` returns as soon as Forno
      // acknowledges the tx, but Forno's global pending-nonce view may not
      // reflect the new tx for another few hundred ms while the mempool
      // propagates. If the NEXT tx we sign (either within this call or in a
      // follow-up caller like the multi-swap saga chaining steps) uses a
      // fresh `getTransactionCount('pending')` before that propagation
      // completes, Forno rejects it with a generic `-32602 Missing or invalid
      // parameters` (misleadingly, since our nonce is correct). Always poll
      // until the pending nonce catches up before letting the caller move on.
      yield* call(waitForMempoolCommit, wallet, wallet.account.address, txNonce)

      const tokensById = yield* select((state) => tokensByIdSelector(state, [networkId]))
      const nativeFeeCurrency = yield* select((state) =>
        nativeFeeCurrencySelector(state, networkId)
      )
      const feeCurrencyId = getFeeCurrencyToken(
        [sentTransaction],
        networkId,
        tokensById,
        nativeFeeCurrency
      )?.tokenId

      const standByTx = createBaseStandbyTransaction(hash, feeCurrencyId)
      if (standByTx) {
        yield* put(addStandbyTransaction(standByTx))
      }
      // Single choke-point for tx.submitted breadcrumbs. Every feature that
      // routes through sendPreparedTransactions (send, swap, gold, earn,
      // tucopramp offramp deposit, dollars_spend, jumpstart, WRI) gets the
      // breadcrumb for free. Feature label is derived from the standby tx
      // context description when available, so the Sentry trail can tell
      // apart "swap tx" from "send tx" without extra callsite plumbing.
      addTxSubmittedBreadcrumb({
        feature: standByTx?.context?.description ?? 'unknown',
        feeCurrencySymbol: tokensById[feeCurrencyId ?? '']?.symbol,
        networkId,
      })
      txHashes.push(hash)
      if (options.progressFlowId) {
        yield* put(
          inFlightAdvance({
            flowId: options.progressFlowId,
            toStatus: 'progress',
            patch: { currentStep: i + 1 },
          })
        )
      }
    }

    return txHashes
  } finally {
    endTransactional(account)
  }
}
