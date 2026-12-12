import { assignProviderToTxHash, setProviderLogos } from 'src/fiatExchanges/actions'
import { TxHashToProvider, providerLogosSelector } from 'src/fiatExchanges/reducer'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { classifyHttpError } from 'src/sentry/classifyHttpError'
import {
  UpdateTransactionsPayload,
  updateFeedFirstPage,
  updateTransactions,
} from 'src/transactions/slice'
import { Network, TokenTransactionTypeV2 } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { safely } from 'src/utils/safely'
import { networkIdToNetwork } from 'src/web3/networkConfig'
import { getAccount } from 'src/web3/saga'
import { call, put, select, spawn, takeEvery } from 'typed-redux-saga'

const TAG = 'fiatExchanges/saga'

export function* fetchTxHashesToProviderMapping(): Generator<any, TxHashToProvider | null, any> {
  yield* call(getAccount)
  return null
}

export function* tagTxsWithProviderInfo(action: UpdateTransactionsPayload) {
  const { transactions, networkId } = action.payload
  try {
    if (!transactions || !transactions.length || networkIdToNetwork[networkId] !== Network.Celo) {
      return
    }

    Logger.debug(`${TAG}@tagTxsWithProviderInfo`, `Checking ${transactions.length} txs`)

    const providerLogos = yield* select(providerLogosSelector)
    const txHashesToProvider = yield* call(fetchTxHashesToProviderMapping)

    for (const tx of transactions) {
      if (tx.type !== TokenTransactionTypeV2.Received) {
        continue
      }

      const provider = txHashesToProvider?.[tx.transactionHash]
      const providerLogo = providerLogos[provider || '']

      if (provider && providerLogo) {
        yield* put(
          assignProviderToTxHash(tx.transactionHash, { name: provider, icon: providerLogo })
        )
      }
    }

    Logger.debug(`${TAG}@tagTxsWithProviderInfo`, 'Done checking txs')
  } catch (error) {
    // Non-fatal, users still see the tx, just without the CICO provider
    // logo attribution. Ship to Sentry so backend can spot outages of
    // the tx-hash-to-provider mapping endpoint.
    Logger.warn(`${TAG}@tagTxsWithProviderInfo`, 'Failed to tag txs with provider info')
    captureBusinessError(error, {
      feature: 'cico',
      provider: 'internal',
      action: 'tag_txs_with_provider_info',
      errorCode: classifyHttpError(error),
    })
  }
}

export function* importProviderLogos() {
  yield* put(setProviderLogos({}))
}

function* watchNewFeedTransactions() {
  yield* takeEvery(
    [updateTransactions.type, updateFeedFirstPage.type],
    safely(tagTxsWithProviderInfo)
  )
}

export function* fiatExchangesSaga() {
  yield* spawn(watchNewFeedTransactions)
  yield* spawn(importProviderLogos)
}
