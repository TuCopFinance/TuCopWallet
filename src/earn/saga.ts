import { PayloadAction } from '@reduxjs/toolkit'
import BigNumber from 'bignumber.js'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { trackTxConfirmed, trackTxPending } from 'src/analytics/txTiming'
import { EarnEvents } from 'src/analytics/Events'
import { EarnDepositTxsReceiptProperties } from 'src/analytics/Properties'
import { NEERU_APP_ID } from 'src/earn/neeru/constants'
import { handleNeeruDepositOptimistic } from 'src/earn/neeru/saga'
import {
  depositCancel,
  depositError,
  depositPending,
  depositStart,
  depositSuccess,
  withdrawCancel,
  withdrawError,
  withdrawPending,
  withdrawStart,
  withdrawSuccess,
} from 'src/earn/slice'
import {
  depositPinReason,
  undoDepositStart,
  undoWithdrawStart,
  withdrawPinReason,
} from 'src/earn/pinReasons'
import { DepositInfo, WithdrawInfo } from 'src/earn/types'
import { isGasSubsidizedForNetwork } from 'src/earn/utils'
import { classifyError } from 'src/lib/errors'
import { BusinessProvider, captureBusinessError } from 'src/sentry/captureBusinessError'
import {
  inFlightAbort,
  inFlightAdvance,
  inFlightFail,
  inFlightStart,
} from 'src/lib/useTransactionInFlight/actions'
import { CANCELLED_PIN_INPUT } from 'src/pincode/authentication'
import { vibrateError, vibrateSuccess } from 'src/styles/hapticFeedback'
import { getTokenInfo } from 'src/tokens/saga'
import { tokensByIdSelector } from 'src/tokens/selectors'
import { TokenBalances } from 'src/tokens/slice'
import { withPin } from 'src/tucopramp/pinSaga'
import { BaseStandbyTransaction } from 'src/transactions/slice'
import {
  NetworkId,
  TokenTransactionTypeV2,
  TrackedTx,
  newTransactionContext,
} from 'src/transactions/types'
import {
  getPrefixedTxAnalyticsProperties,
  getTxReceiptAnalyticsProperties,
} from 'src/transactions/utils'
import Logger from 'src/utils/Logger'
import { ensureError } from 'src/utils/ensureError'
import { categoryForFailure, extractHttpMeta } from 'src/utils/errors/appError'
import { safely } from 'src/utils/safely'
import { publicClient } from 'src/viem'
import { getPreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { sendPreparedTransactions } from 'src/viem/saga'
import { networkIdToNetwork } from 'src/web3/networkConfig'
import { Actions as AccountActions } from 'src/account/actions'
import { clearMarranitoStakesCache } from 'src/earn/marranitos/stakesCache'
import { sentLogByFlowSelector } from 'src/viem/sentTransactionLog/selectors'
import { all, call, fork, put, select, takeEvery, takeLeading } from 'typed-redux-saga'
import { decodeFunctionData, erc20Abi } from 'viem'

const TAG = 'earn/saga'

function getDepositTxsReceiptAnalyticsProperties(
  trackedTxs: TrackedTx[],
  networkId: NetworkId,
  tokensById: TokenBalances
): EarnDepositTxsReceiptProperties {
  const txs = trackedTxs.map((trackedTx) =>
    getTxReceiptAnalyticsProperties(trackedTx, networkId, tokensById)
  )

  const approveTx = trackedTxs.length > 1 ? txs[0] : undefined
  const depositTx = trackedTxs.length > 0 ? txs[txs.length - 1] : undefined

  return {
    ...getPrefixedTxAnalyticsProperties(approveTx || {}, 'approve'),
    ...getPrefixedTxAnalyticsProperties(depositTx || {}, 'deposit'),
    gasUsed: depositTx?.txGasUsed
      ? txs.reduce((sum, tx) => sum + (tx.txGasUsed || 0), 0)
      : undefined,
    gasFee: depositTx?.txGasFee ? txs.reduce((sum, tx) => sum + (tx.txGasFee || 0), 0) : undefined,
    gasFeeUsd: depositTx?.txGasFeeUsd
      ? txs.reduce((sum, tx) => sum + (tx.txGasFeeUsd || 0), 0)
      : undefined,
  }
}

function earnProvider(appId: string): BusinessProvider {
  if (appId === NEERU_APP_ID) return 'earn-vault'
  if (appId === 'allbridge') return 'allbridge'
  return 'internal'
}

function earnFailureFields(error: Error, reverted: boolean) {
  const kind = classifyError(error).kind
  return {
    error_code: reverted ? 'reverted_onchain' : kind,
    category: reverted ? 'chain' : categoryForFailure(kind, extractHttpMeta(error).status),
  }
}

export function* depositSubmitSaga(action: PayloadAction<DepositInfo>) {
  const {
    pool,
    preparedTransactions: serializablePreparedTransactions,
    amount,
    mode,
    fromTokenAmount,
    fromTokenId,
  } = action.payload
  const depositTokenId = pool.dataProps.depositTokenId
  const flowId = `earn-deposit-${Date.now()}-${Math.floor(Math.random() * 1e6)}`

  yield* put(
    inFlightStart({
      flowId,
      flowKind: 'earn',
      steps: 1,
      currentStep: 0,
      status: 'preparing',
      preparedTransactions: serializablePreparedTransactions,
      networkId: pool.networkId,
      retryCount: 0,
      startedAt: Date.now(),
    })
  )

  const preparedTransactions = getPreparedTransactions(serializablePreparedTransactions)

  const depositTokenInfo = yield* call(getTokenInfo, depositTokenId)
  const fromTokenInfo = yield* call(getTokenInfo, fromTokenId)
  if (!depositTokenInfo || !fromTokenInfo) {
    Logger.error(
      `${TAG}/depositSubmitSaga`,
      `Token info not found for token ids ${depositTokenId} and/or ${fromTokenId}`
    )
    yield* put(depositError())
    yield* put(
      inFlightFail({
        flowId,
        errorClass: classifyError(
          new Error(`Token info missing: ${depositTokenId}/${fromTokenId}`)
        ),
      })
    )
    return
  }

  const tokensById = yield* select((state) =>
    tokensByIdSelector(state, { networkIds: [pool.networkId], includePositionTokens: true })
  )

  const trackedTxs: TrackedTx[] = []
  const networkId = pool.networkId
  const commonAnalyticsProps = {
    depositTokenId,
    depositTokenAmount: amount,
    networkId,
    providerId: pool.appId,
    poolId: pool.positionId,
    fromTokenAmount,
    fromTokenId,
    mode,
  }

  let submitted = false
  let broadcastAt: number | null = null
  let receiptsDone = false
  let reverted = false

  try {
    Logger.debug(
      `${TAG}/depositSubmitSaga`,
      `Starting ${mode} with token ${fromTokenId}, total transactions: ${preparedTransactions.length}`
    )

    for (const tx of preparedTransactions) {
      trackedTxs.push({
        tx,
        txHash: undefined,
        txReceipt: undefined,
      })
    }

    const createDepositStandbyTxHandlers = []

    if (preparedTransactions.length <= 2) {
      // if there are 1 or 2 transactions, its an approve (optional) and deposit
      if (preparedTransactions.length > 1 && preparedTransactions[0].data) {
        const { functionName, args } = decodeFunctionData({
          abi: erc20Abi,
          data: preparedTransactions[0].data,
        })
        if (
          functionName === 'approve' &&
          preparedTransactions[0].to === fromTokenInfo.address &&
          args
        ) {
          Logger.debug(`${TAG}/depositSubmitSaga`, 'First transaction is an approval transaction')
          const approvedAmountInSmallestUnit = args[1] as bigint
          const approvedAmount = new BigNumber(approvedAmountInSmallestUnit.toString())
            .shiftedBy(-fromTokenInfo.decimals)
            .toString()

          const createApprovalStandbyTx = (
            transactionHash: string,
            feeCurrencyId?: string
          ): BaseStandbyTransaction => {
            return {
              context: newTransactionContext(TAG, 'Earn/Approve'),
              networkId,
              type: TokenTransactionTypeV2.Approval,
              transactionHash,
              tokenId: fromTokenId,
              approvedAmount,
              feeCurrencyId,
            }
          }
          createDepositStandbyTxHandlers.push(createApprovalStandbyTx)
        } else {
          Logger.info(
            TAG,
            'First transaction is not an expected approval transaction, using empty standby handler'
          )
          createDepositStandbyTxHandlers.push(() => null)
        }
      }

      const createDepositStandbyTx = (
        transactionHash: string,
        feeCurrencyId?: string
      ): BaseStandbyTransaction => {
        return {
          context: newTransactionContext(TAG, 'Earn/Deposit'),
          networkId,
          type: TokenTransactionTypeV2.EarnDeposit,
          inAmount: {
            value: amount,
            tokenId: pool.dataProps.withdrawTokenId,
          },
          outAmount: {
            value: amount,
            tokenId: depositTokenId,
          },
          providerId: pool.appId,
          transactionHash,
          feeCurrencyId,
        }
      }
      const createSwapDepositStandbyTx = (
        transactionHash: string,
        feeCurrencyId?: string
      ): BaseStandbyTransaction => {
        return {
          context: newTransactionContext(TAG, 'Earn/SwapDeposit'),
          networkId,
          type: TokenTransactionTypeV2.EarnSwapDeposit,
          swap: {
            inAmount: { value: amount, tokenId: depositTokenId },
            outAmount: { value: fromTokenAmount, tokenId: fromTokenId },
          },
          deposit: {
            inAmount: { value: amount, tokenId: pool.dataProps.withdrawTokenId },
            outAmount: { value: amount, tokenId: depositTokenId },
            providerId: pool.appId,
          },
          transactionHash,
          feeCurrencyId,
        }
      }
      createDepositStandbyTxHandlers.push(
        mode === 'deposit' ? createDepositStandbyTx : createSwapDepositStandbyTx
      )
    } else {
      Logger.info(TAG, 'More than 2 deposit transactions, using empty standby handlers')
      createDepositStandbyTxHandlers.push(...preparedTransactions.map(() => () => null))
    }

    AppAnalytics.track(EarnEvents.earn_deposit_submit_start, commonAnalyticsProps)

    const txHashes = yield* call(
      sendPreparedTransactions,
      serializablePreparedTransactions,
      networkId,
      createDepositStandbyTxHandlers,
      isGasSubsidizedForNetwork(networkId),
      flowId
    )
    txHashes.forEach((txHash, i) => {
      trackedTxs[i].txHash = txHash
    })

    Logger.debug(
      `${TAG}/depositSubmitSaga`,
      'Successfully sent deposit transaction(s) to the network',
      txHashes
    )

    submitted = true
    const sentAt = Date.now()
    broadcastAt = sentAt

    // wait for the tx receipts, so that we can track them
    Logger.debug(`${TAG}/depositSubmitSaga`, 'Waiting for transaction receipts')
    const txReceipts = yield* all(
      txHashes.map((txHash) => {
        return call([publicClient[networkIdToNetwork[networkId]], 'waitForTransactionReceipt'], {
          hash: txHash,
        })
      })
    )
    txReceipts.forEach((receipt, index) => {
      trackedTxs[index].txReceipt = receipt
      Logger.debug(
        `${TAG}/depositSubmitSaga`,
        `Received transaction receipt ${index + 1} of ${txReceipts.length}`,
        receipt
      )
    })

    const depositTxReceipt = txReceipts[txReceipts.length - 1]
    receiptsDone = true
    trackTxConfirmed({
      flow: 'earn_deposit',
      broadcastAt: sentAt,
      status: depositTxReceipt.status === 'success' ? 'success' : 'reverted',
    })
    if (depositTxReceipt.status !== 'success') {
      reverted = true
      throw new Error(`Deposit transaction reverted: ${depositTxReceipt?.transactionHash}`)
    }

    // Both fire only after the deposit receipt came back with status success.
    // earn_deposit_confirmed is the explicit on-chain confirmation signal for
    // funnels; earn_deposit_submit_success is kept for dashboard continuity.
    const depositReceiptProperties = {
      ...commonAnalyticsProps,
      ...getDepositTxsReceiptAnalyticsProperties(trackedTxs, networkId, tokensById),
    }
    AppAnalytics.track(EarnEvents.earn_deposit_confirmed, depositReceiptProperties)
    AppAnalytics.track(EarnEvents.earn_deposit_submit_success, depositReceiptProperties)
    yield* put(
      depositSuccess({
        tokenId: depositTokenInfo.tokenId,
        networkId,
        transactionHash: txHashes[txHashes.length - 1],
      })
    )
    yield* put(inFlightAdvance({ flowId, toStatus: 'succeeded' }))

    if (pool.appId === NEERU_APP_ID) {
      // Detached so the review screen shows its result while the polling
      // loop runs in the background. The Neeru position row renders an
      // optimistic placeholder until the backend indexer surfaces the real
      // entry.
      yield* fork(handleNeeruDepositOptimistic, depositTxReceipt)
    }

    // The review screen that dispatched depositStart shows the result in place.
    vibrateSuccess()
  } catch (err) {
    if (err === CANCELLED_PIN_INPUT) {
      Logger.info(`${TAG}/depositSubmitSaga`, 'Transaction cancelled by user')
      yield* put(depositCancel())
      yield* put(inFlightAbort({ flowId }))
      AppAnalytics.track(EarnEvents.earn_deposit_submit_cancel, commonAnalyticsProps)
      return
    }

    const error = ensureError(err)
    Logger.error(`${TAG}/depositSubmitSaga`, 'Error sending deposit transaction', error)
    // Any tx broadcast (an approve included) and no clean revert: the money
    // may have moved, so the screen must not say it didn't. The send log
    // knows a hash even when sendPreparedTransactions threw after it.
    const broadcast =
      submitted || (yield* select((state) => sentLogByFlowSelector(state, flowId).length > 0))
    yield* put(broadcast && !reverted ? depositPending() : depositError())
    yield* put(inFlightFail({ flowId, errorClass: classifyError(error) }))
    if (broadcastAt !== null && !receiptsDone) {
      trackTxPending({ flow: 'earn_deposit', broadcastAt })
    }
    const failure = earnFailureFields(error, reverted)
    AppAnalytics.track(EarnEvents.earn_deposit_submit_error, {
      ...commonAnalyticsProps,
      error: error.message,
      ...failure,
      ...getDepositTxsReceiptAnalyticsProperties(trackedTxs, networkId, tokensById),
    })
    captureBusinessError(error, {
      feature: 'earn',
      provider: earnProvider(pool.appId),
      action: 'deposit_submit',
      errorCode: failure.error_code,
      extra: { mode, submitted, reverted },
    })

    // Only vibrate if we haven't already submitted the transaction
    // since the user may be doing something else on the app by now
    if (!submitted) {
      vibrateError()
    }
  }
}

export function* withdrawSubmitSaga(action: PayloadAction<WithdrawInfo>) {
  const {
    pool,
    preparedTransactions: serializablePreparedTransactions,
    rewardsTokens,
    amount,
    mode,
  } = action.payload
  const tokenId = pool.dataProps.depositTokenId
  const preparedTransactions = getPreparedTransactions(serializablePreparedTransactions)
  const tokenInfo = yield* call(getTokenInfo, tokenId)
  const flowId = `earn-withdraw-${Date.now()}-${Math.floor(Math.random() * 1e6)}`

  yield* put(
    inFlightStart({
      flowId,
      flowKind: 'earn',
      steps: 1,
      currentStep: 0,
      status: 'preparing',
      preparedTransactions: serializablePreparedTransactions,
      networkId: pool.networkId,
      retryCount: 0,
      startedAt: Date.now(),
    })
  )

  if (!tokenInfo) {
    Logger.error(`${TAG}/withdrawSubmitSaga/${mode}`, 'Token info not found for token id', tokenId)
    yield* put(withdrawError())
    yield* put(
      inFlightFail({
        flowId,
        errorClass: classifyError(new Error(`Token info missing: ${tokenId}`)),
      })
    )
    return
  }

  const networkId = tokenInfo.networkId
  let submitted = false
  let broadcastAt: number | null = null
  let receiptsDone = false
  let reverted = false
  let anyReverted = false
  const commonAnalyticsProps = {
    depositTokenId: tokenId,
    networkId,
    poolId: pool.positionId,
    // Exclude tokenAmount for claim-rewards mode
    ...(mode !== 'claim-rewards' && { tokenAmount: amount ?? pool.balance }),
    providerId: pool.appId,
    rewards: rewardsTokens.map(({ tokenId, balance }) => ({
      tokenId,
      amount: balance,
    })),
    mode,
  }

  try {
    Logger.debug(
      `${TAG}/withdrawSubmitSaga/${mode}`,
      `Starting ${mode} for token ${tokenId}, total transactions: ${preparedTransactions.length}`
    )

    const transactionHandlers: Array<
      (transactionHash: string, feeCurrencyId?: string) => BaseStandbyTransaction
    > = []

    if (mode !== 'claim-rewards') {
      const createWithdrawStandbyTxHandler = (
        transactionHash: string,
        feeCurrencyId?: string
      ): BaseStandbyTransaction => ({
        context: newTransactionContext(TAG, 'Earn/Withdraw'),
        networkId,
        type: TokenTransactionTypeV2.EarnWithdraw,
        inAmount: { value: amount ?? pool.balance, tokenId },
        outAmount: { value: amount ?? pool.balance, tokenId: pool.dataProps.withdrawTokenId },
        transactionHash,
        feeCurrencyId,
        providerId: pool.appId,
      })
      transactionHandlers.push(createWithdrawStandbyTxHandler)
    }

    rewardsTokens.forEach(({ balance, tokenId }, index) => {
      const createClaimRewardStandbyTx = (
        transactionHash: string,
        feeCurrencyId?: string
      ): BaseStandbyTransaction => ({
        context: newTransactionContext(TAG, `Earn/ClaimReward-${index + 1}`),
        networkId,
        amount: { value: balance, tokenId },
        type: TokenTransactionTypeV2.EarnClaimReward,
        transactionHash,
        feeCurrencyId,
        providerId: pool.appId,
      })

      if (mode === 'claim-rewards' || !pool.dataProps.withdrawalIncludesClaim) {
        transactionHandlers.push(createClaimRewardStandbyTx)
      }
    })

    const eventStart = EarnEvents.earn_withdraw_submit_start
    AppAnalytics.track(eventStart, commonAnalyticsProps)

    const txHashes = yield* call(
      sendPreparedTransactions,
      serializablePreparedTransactions,
      networkId,
      transactionHandlers,
      isGasSubsidizedForNetwork(networkId),
      flowId
    )

    Logger.debug(
      `${TAG}/withdrawSubmitSaga/${mode}`,
      `Successfully sent ${mode} transaction(s) to the network`,
      txHashes
    )
    submitted = true
    const sentAt = Date.now()
    broadcastAt = sentAt

    // Wait for transaction receipts
    Logger.debug(`${TAG}/withdrawSubmitSaga/${mode}`, 'Waiting for transaction receipts')
    const txReceipts = yield* all(
      txHashes.map((txHash) => {
        return call([publicClient[networkIdToNetwork[networkId]], 'waitForTransactionReceipt'], {
          hash: txHash,
        })
      })
    )

    txReceipts.forEach((receipt, index) => {
      Logger.debug(
        `${TAG}/withdrawSubmitSaga/${mode}`,
        `Received transaction receipt ${index + 1} of ${txReceipts.length}`,
        receipt
      )
    })

    // Only a clean revert of every tx means nothing moved; a mix is unknown.
    reverted = txReceipts.every((receipt) => receipt.status !== 'success')
    anyReverted = txReceipts.some((receipt) => receipt.status !== 'success')
    receiptsDone = true
    trackTxConfirmed({
      flow: 'earn_withdraw',
      broadcastAt: sentAt,
      status: anyReverted ? 'reverted' : 'success',
    })
    txReceipts.forEach((receipt, index) => {
      if (receipt.status !== 'success') {
        throw new Error(`Transaction ${index + 1} reverted: ${receipt?.transactionHash}`)
      }
    })

    yield* put(withdrawSuccess())
    yield* put(inFlightAdvance({ flowId, toStatus: 'succeeded' }))
    AppAnalytics.track(EarnEvents.earn_withdraw_submit_success, commonAnalyticsProps)

    // The review screen that dispatched withdrawStart shows the result in place.
    vibrateSuccess()
  } catch (err) {
    if (err === CANCELLED_PIN_INPUT) {
      Logger.info(`${TAG}/withdrawSubmitSaga/${mode}`, 'Transaction(s) cancelled by user')
      yield* put(withdrawCancel())
      yield* put(inFlightAbort({ flowId }))
      AppAnalytics.track(EarnEvents.earn_withdraw_submit_cancel, commonAnalyticsProps)
      return
    }

    const error = ensureError(err)
    Logger.error(`${TAG}/withdrawSubmitSaga/${mode}`, `Error sending ${mode} transaction(s)`, error)
    // Any tx broadcast and not every one cleanly reverted: the money may have
    // moved, so the screen must not say it didn't.
    const broadcast =
      submitted || (yield* select((state) => sentLogByFlowSelector(state, flowId).length > 0))
    yield* put(broadcast && !reverted ? withdrawPending() : withdrawError())
    yield* put(inFlightFail({ flowId, errorClass: classifyError(error) }))
    if (broadcastAt !== null && !receiptsDone) {
      trackTxPending({ flow: 'earn_withdraw', broadcastAt })
    }
    const failure = earnFailureFields(error, anyReverted)
    AppAnalytics.track(EarnEvents.earn_withdraw_submit_error, {
      ...commonAnalyticsProps,
      error: error.message,
      ...failure,
    })
    captureBusinessError(error, {
      feature: 'earn',
      provider: earnProvider(pool.appId),
      action: 'withdraw_submit',
      errorCode: failure.error_code,
      extra: { mode, submitted, reverted },
    })

    if (!submitted) {
      vibrateError()
    }
  }
}

export function* clearMarranitoStakesSaga() {
  yield* call(clearMarranitoStakesCache)
}

export function* earnSaga() {
  yield* takeEvery(AccountActions.CLEAR_STORED_ACCOUNT, clearMarranitoStakesSaga)
  yield* takeLeading(
    depositStart.type,
    safely(withPin(depositSubmitSaga, { reason: depositPinReason, onCancel: undoDepositStart }))
  )
  yield* takeLeading(
    withdrawStart.type,
    safely(withPin(withdrawSubmitSaga, { reason: withdrawPinReason, onCancel: undoWithdrawStart }))
  )
}
