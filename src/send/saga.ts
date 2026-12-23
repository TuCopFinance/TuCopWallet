import AppAnalytics from 'src/analytics/AppAnalytics'
import { trackTxConfirmed, trackTxPending } from 'src/analytics/txTiming'
import { CeloExchangeEvents, SendEvents } from 'src/analytics/Events'
import { ErrorMessages } from 'src/app/ErrorMessages'
import { classifyError } from 'src/lib/errors'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { classifyHttpError } from 'src/sentry/classifyHttpError'
import {
  inFlightAbort,
  inFlightAdvance,
  inFlightFail,
  inFlightStart,
} from 'src/lib/useTransactionInFlight/actions'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { handleQRCodeDefault, handleQRCodeSecureSend, shareSVGImage } from 'src/qrcode/utils'
import {
  Actions,
  SendPaymentAction,
  ShareQRCodeAction,
  sendPaymentFailure,
  sendPaymentSuccess,
} from 'src/send/actions'
import { vibrateSuccess } from 'src/styles/hapticFeedback'
import { getTokenInfo } from 'src/tokens/saga'
import { allInFlightSelector } from 'src/lib/useTransactionInFlight/selectors'
import type { RootState } from 'src/redux/reducers'
import {
  BaseStandbyTransaction,
  transactionConfirmed,
  updateTransactions,
} from 'src/transactions/slice'
import {
  NetworkId,
  TokenTransactionTypeV2,
  TransactionStatus,
  newTransactionContext,
} from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { categoryForFailure, cleanErrorMessage, extractHttpMeta } from 'src/utils/errors/appError'
import { ensureError } from 'src/utils/ensureError'
import { safely } from 'src/utils/safely'
import { publicClient } from 'src/viem'
import { SendPreparedTransactionsOptions, sendPreparedTransactions } from 'src/viem/saga'
import { networkIdToNetwork } from 'src/web3/networkConfig'
import { call, put, select, spawn, take, takeEvery, takeLeading } from 'typed-redux-saga'

export const TAG = 'send/saga'

class SendRevertedError extends Error {
  constructor(hash: string) {
    super(`Send transaction reverted: ${hash}`)
    this.name = 'SendRevertedError'
  }
}

function* watchQrCodeShare() {
  while (true) {
    const action = (yield* take(Actions.QRCODE_SHARE)) as ShareQRCodeAction
    try {
      const result = yield* call(shareSVGImage, action.qrCodeSvg, action.message)
      // Note: when user cancels the share sheet, result contains {"dismissedAction":true}
      Logger.info(TAG, 'Share done', result)
    } catch (error) {
      Logger.error(TAG, 'Error sharing qr code', error)
    }
  }
}

export function* sendPaymentSaga({
  amount,
  tokenId,
  usdAmount,
  recipient,
  fromModal,
  preparedTransaction: serializablePreparedTransaction,
}: SendPaymentAction) {
  const flowId = `send-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
  let step: 'prepare' | 'submit' | 'receipt' = 'prepare'
  try {
    const context = newTransactionContext(TAG, 'Send payment')
    const recipientAddress = recipient.address
    if (!recipientAddress) {
      // should never happen. TODO(ACT-1046): ensure recipient type here
      // includes address
      throw new Error('No address found on recipient')
    }

    const tokenInfo = yield* call(getTokenInfo, tokenId)
    if (!tokenInfo) {
      throw new Error(`Could not find token info for token id: ${tokenId}`)
    }

    yield* put(
      inFlightStart({
        flowId,
        flowKind: 'send',
        steps: 1,
        currentStep: 0,
        status: 'preparing',
        preparedTransactions: [serializablePreparedTransaction],
        networkId: tokenInfo.networkId,
        retryCount: 0,
        startedAt: Date.now(),
      })
    )

    const createStandbyTransaction = (
      transactionHash: string,
      feeCurrencyId?: string
    ): BaseStandbyTransaction => ({
      type: TokenTransactionTypeV2.Sent,
      context,
      networkId: tokenInfo.networkId,
      amount: {
        value: amount.negated().toString(),
        tokenAddress: tokenInfo.address ?? undefined,
        tokenId,
      },
      address: recipientAddress,
      metadata: {},
      transactionHash,
      feeCurrencyId,
    })

    AppAnalytics.track(SendEvents.send_tx_start)
    Logger.debug(
      `${TAG}/sendPaymentSaga`,
      'Executing send transaction',
      context.description ?? 'No description',
      context.id,
      tokenId,
      amount
    )

    step = 'submit'
    yield* put(inFlightAdvance({ flowId, toStatus: 'submitting' }))

    // The sent token can only pay the fee when amount + fee fit in it.
    const sendOptions: SendPreparedTransactionsOptions = {
      feature: 'send',
      provider: 'internal',
      spend: { tokenId, amount },
    }
    const [hash] = yield* call(
      sendPreparedTransactions,
      [serializablePreparedTransaction],
      tokenInfo.networkId,
      [createStandbyTransaction],
      false,
      undefined,
      sendOptions
    )

    step = 'receipt'
    yield* put(
      inFlightAdvance({
        flowId,
        toStatus: 'pending-confirmation',
        patch: { pollContext: { hash } },
      })
    )

    const successParams = {
      fromTokenId: tokenId,
      toTokenId: tokenId, // same token for send
      fromAmount: amount.abs().toString(),
      toAmount: amount.abs().toString(),
      transactionHash: hash,
      networkId: tokenInfo.networkId,
      type: 'send' as const,
      recipientAddress,
      recipientName: recipient.name || undefined,
    }

    const broadcastAt = Date.now()
    // Once broadcast, only a reverted receipt fails the send. A receipt wait
    // error (timeout, RPC, offline) says nothing about the tx, so the flow
    // stays pending and the screen never offers to send it again.
    let receipt
    try {
      receipt = yield* call(
        [publicClient[networkIdToNetwork[tokenInfo.networkId]], 'waitForTransactionReceipt'],
        { hash }
      )
    } catch (receiptError) {
      Logger.warn(`${TAG}/sendPaymentSaga`, 'Receipt wait failed after broadcast', receiptError)
      AppAnalytics.track(SendEvents.send_tx_error, { error: 'receipt_wait_failed' })
      trackTxPending({ flow: 'send', broadcastAt })
      yield* put(
        inFlightAdvance({
          flowId,
          toStatus: 'pending-confirmation',
          patch: { pollContext: { hash, receiptWaitFailed: true, successParams } },
        })
      )
      yield* put(sendPaymentFailure()) // resets isSending state
      return
    }
    Logger.debug(`${TAG}/sendPaymentSaga`, 'Got send transaction receipt', receipt)
    trackTxConfirmed({
      flow: 'send',
      broadcastAt,
      status: receipt.status === 'reverted' ? 'reverted' : 'success',
    })
    if (receipt.status === 'reverted') {
      throw new SendRevertedError(hash)
    }

    AppAnalytics.track(SendEvents.send_tx_complete, {
      txId: context.id,
      recipientAddress,
      amount: amount.toString(),
      usdAmount: usdAmount?.toString(),
      tokenAddress: tokenInfo.address ?? undefined,
      tokenId: tokenInfo.tokenId,
      networkId: tokenInfo.networkId,
      isTokenManuallyImported: !!tokenInfo?.isManuallyImported,
    })

    if (tokenInfo?.symbol === 'CELO') {
      AppAnalytics.track(CeloExchangeEvents.celo_withdraw_completed, {
        amount: amount.toString(),
      })
    }

    yield* put(sendPaymentSuccess({ amount, tokenId, recipient }))
    yield* put(inFlightAdvance({ flowId, toStatus: 'succeeded' }))

    // Show success vibration and navigate to success screen
    vibrateSuccess()
    navigate(Screens.TransactionSuccessScreen, successParams)
  } catch (err) {
    // SendStatus shows the failure; no top banner.
    yield* put(sendPaymentFailure()) // resets isSending state
    const error = ensureError(err)
    if (error.message === ErrorMessages.PIN_INPUT_CANCELED) {
      Logger.info(`${TAG}/sendPaymentSaga`, 'Send cancelled by user')
      yield* put(inFlightAbort({ flowId }))
      return
    }
    Logger.warn(`${TAG}/sendPaymentSaga`, 'Send payment failed')
    AppAnalytics.track(SendEvents.send_tx_error, { error: error.message })
    const baseClass = classifyError(error)
    const errorClass =
      error instanceof SendRevertedError
        ? { ...baseClass, kind: 'revert' as const, retryable: false }
        : baseClass
    const { status, host } = extractHttpMeta(error)
    AppAnalytics.track(SendEvents.send_tx_failed, {
      error_code: errorClass.kind,
      category: categoryForFailure(errorClass.kind, status),
      step,
      ...(status !== undefined ? { status } : {}),
      ...(host ? { host } : {}),
      message: cleanErrorMessage(error.message),
    })
    // Send failures happen either at the wallet-side prep (RPC, gas) or at
    // chain execution (revert). captureBusinessError normalizes both into
    // the send/internal/send_payment fingerprint so the Sentry dashboard
    // shows a single issue per user; classifyHttpError buckets by network
    // family so 5xx spikes (Forno degradation) stand out from wallet-side
    // reverts.
    captureBusinessError(error, {
      feature: 'send',
      provider: 'internal',
      action: 'send_payment',
      errorCode: classifyHttpError(error),
    })
    yield* put(inFlightFail({ flowId, errorClass }))
  }
}

function settledStatusForHash(
  state: RootState,
  hash: string,
  networkId: NetworkId
): TransactionStatus | null {
  const candidates = [
    ...(state.transactions.transactionsByNetworkId[networkId] ?? []),
    ...state.transactions.standbyTransactions,
  ]
  for (const tx of candidates) {
    if (
      tx.transactionHash?.toLowerCase() === hash.toLowerCase() &&
      (tx.status === TransactionStatus.Complete || tx.status === TransactionStatus.Failed)
    ) {
      return tx.status
    }
  }
  return null
}

// Flows that record the broadcast hash in pollContext when their receipt wait
// fails. A multi-swap records the hash of the leg it stopped at.
const SETTLED_FROM_FEED_FLOW_KINDS = new Set(['send', 'swap', 'gold', 'dollarsSpend'])

// A send, swap or gold flow whose receipt wait failed stays pending until its
// standby tx or the feed shows the hash as complete or failed.
export function* settleBroadcastSendFlows() {
  const flows = yield* select(allInFlightSelector)
  const state = yield* select((s: RootState) => s)
  for (const flow of Object.values(flows)) {
    const hash = flow.pollContext?.hash
    if (
      !SETTLED_FROM_FEED_FLOW_KINDS.has(flow.flowKind) ||
      flow.status !== 'pending-confirmation' ||
      !flow.pollContext?.receiptWaitFailed ||
      typeof hash !== 'string'
    ) {
      continue
    }
    const status = settledStatusForHash(state, hash, flow.networkId)
    if (!status) {
      continue
    }
    const pollContext = { ...flow.pollContext, receiptWaitFailed: false }
    if (status === TransactionStatus.Complete) {
      Logger.info(`${TAG}/settleBroadcastSendFlows`, 'Broadcast send confirmed late')
      yield* put(
        inFlightAdvance({ flowId: flow.flowId, toStatus: 'succeeded', patch: { pollContext } })
      )
    } else {
      Logger.warn(`${TAG}/settleBroadcastSendFlows`, 'Broadcast send reverted')
      yield* put(
        inFlightAdvance({
          flowId: flow.flowId,
          toStatus: 'failed',
          patch: {
            pollContext,
            lastErrorClass: {
              kind: 'revert',
              message: 'Send transaction reverted',
              retryable: false,
            },
          },
        })
      )
    }
  }
}

function* watchBroadcastSendSettlement() {
  yield* takeEvery(
    [transactionConfirmed.type, updateTransactions.type, inFlightAdvance.type],
    safely(settleBroadcastSendFlows)
  )
}

function* watchSendPayment() {
  yield* takeLeading(Actions.SEND_PAYMENT, safely(sendPaymentSaga))
}

function* watchQrCodeDetections() {
  yield* takeEvery(Actions.BARCODE_DETECTED, safely(handleQRCodeDefault))
}

function* watchQrCodeDetectionsSecureSend() {
  yield* takeEvery(Actions.BARCODE_DETECTED_SECURE_SEND, safely(handleQRCodeSecureSend))
}

export function* sendSaga() {
  yield* spawn(watchQrCodeDetectionsSecureSend)
  yield* spawn(watchQrCodeDetections)
  yield* spawn(watchQrCodeShare)
  yield* spawn(watchSendPayment)
  yield* spawn(watchBroadcastSendSettlement)
}
