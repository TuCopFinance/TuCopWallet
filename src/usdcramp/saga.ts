import { createAction, PayloadAction } from '@reduxjs/toolkit'
import BigNumber from 'bignumber.js'
import { Address, Hex, erc20Abi } from 'viem'
import { USDC_ADDRESS_CELO, USDC_DECIMALS } from 'src/bridgeramp/mentoRouter'
import { bridgeRampWithdrawSelector } from 'src/bridgeramp/selectors'
import {
  BridgeRampSwapErrorCode,
  swapBroadcast,
  swapConfirmed,
  swapFailed,
  swapSubmitting,
} from 'src/bridgeramp/slice'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import { TokenBalanceWithAddress } from 'src/tokens/slice'
import { BaseStandbyTransaction } from 'src/transactions/slice'
import { NetworkId, TokenTransactionTypeV2, newTransactionContext } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { publicClient } from 'src/viem'
import { prepareERC20TransferTransaction } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { sendPreparedTransactions } from 'src/viem/saga'
import { clearFlow, findRecordByIndexSelector } from 'src/viem/sentTransactionLog'
import networkConfig, { networkIdToNetwork } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'
import { call, put, select } from 'typed-redux-saga'

const TAG = 'usdcramp/saga'

// TuCOP Ramp USDC withdraw: the user already holds USDC, so the withdrawal
// address is funded with a plain transfer instead of the Mento swap the COPm
// withdraw uses. Everything else is the Bridge withdraw state machine as is:
// startBridgeRampWithdraw opens the operation, and swapConfirmed (reused as
// "the funding transaction confirmed") makes onSwapConfirmedSaga follow the
// payout. No Mento, so no dependency on the COPm oracle or market hours.
export interface SendUsdcToBridgeWithdrawalPayload {
  // USDC base units (6 decimals) as a decimal string.
  amount: string
  // Only wait for a transfer already broadcast (the app closed while waiting).
  // Never signs.
  waitOnly?: { txHash: string }
}

export const sendUsdcToBridgeWithdrawal = createAction<SendUsdcToBridgeWithdrawalPayload>(
  'usdcramp/sendToWithdrawal'
)

export function usdcSendFlowId(withdrawalId: string, attemptId: string | null): string {
  return `usdcramp-${withdrawalId}:${attemptId ?? 'none'}`
}

export function* sendUsdcToBridgeWithdrawalSaga(
  action: PayloadAction<SendUsdcToBridgeWithdrawalPayload>
) {
  const { amount, waitOnly } = action.payload
  const withdraw = yield* select(bridgeRampWithdrawSelector)
  const withdrawal = withdraw.withdrawal
  if (withdraw.status !== 'review' || !withdrawal) {
    Logger.warn(TAG, `ignored: withdraw is ${withdraw.status}`)
    return
  }
  const recipient = withdrawal.deposit.address
  const flowId = usdcSendFlowId(withdrawal.id, withdraw.attemptId)

  const fail = function* (code: BridgeRampSwapErrorCode, error: Error, actionName: string) {
    Logger.warn(TAG, `${flowId} failed: ${actionName}`, error)
    yield* put(swapFailed({ code }))
    captureBusinessError(error, {
      feature: 'bridgeramp',
      provider: 'bridge',
      action: actionName,
      errorCode: code,
      extra: { source: 'usdc' },
    })
  }

  // The address must take USDC on Celo, the token this sends. Anything else
  // would strand the funds.
  if (
    withdrawal.deposit.asset !== 'USDC' ||
    withdrawal.deposit.chain !== 'eip155:42220' ||
    withdrawal.deposit.token_contract.toLowerCase() !== USDC_ADDRESS_CELO.toLowerCase()
  ) {
    yield* fail(
      'invalid_recipient',
      new Error('withdrawal address is not USDC on Celo'),
      'usdc_send_bad_address'
    )
    return
  }

  // The pesos withdraw sends exactly the USDC reviewed and swapped for it.
  if (withdraw.transferUsdc && withdraw.transferUsdc !== amount) {
    yield* fail(
      'invalid_recipient',
      new Error('transfer amount differs from the reviewed amount'),
      'usdc_send_amount_mismatch'
    )
    return
  }

  yield* put(
    swapSubmitting({
      flowId,
      direction: 'copmToUsdc',
      amountIn: amount,
      quotedAmountOut: amount,
      recipient,
    })
  )

  const networkId = NetworkId['celo-mainnet']
  let txHash: Hex
  const alreadySent = yield* select(findRecordByIndexSelector, flowId, 0)
  const knownHash =
    alreadySent && (alreadySent.status !== 'failed' || waitOnly)
      ? alreadySent.hash
      : (waitOnly?.txHash ?? null)
  if (knownHash) {
    txHash = knownHash as Hex
    Logger.info(TAG, `${flowId} already broadcast, waiting for its receipt`, txHash)
    yield* put(swapBroadcast({ approveTxHash: null, swapTxHash: txHash }))
  } else if (waitOnly) {
    yield* fail(
      'broadcast_failed',
      new Error('no broadcast transfer to check'),
      'usdc_send_nothing_sent'
    )
    return
  } else {
    const walletAddress = yield* select(walletAddressSelector)
    const tokensById = yield* select(tokensByIdSelector, [networkId])
    const usdcToken = tokensById[networkConfig.usdcTokenId]
    const feeCurrencies = yield* select(feeCurrenciesSelector, networkId)
    if (!walletAddress || !usdcToken?.address) {
      yield* fail(
        'broadcast_failed',
        new Error('no wallet or USDC token info'),
        'usdc_send_no_token'
      )
      return
    }
    const balance = yield* call(readUsdcBalanceOf, walletAddress as Address)
    if (balance !== null && balance < BigInt(amount)) {
      yield* fail(
        'insufficient_usdc',
        new Error('USDC balance below the amount'),
        'usdc_send_short'
      )
      return
    }
    try {
      const prepared = yield* call(prepareERC20TransferTransaction, {
        fromWalletAddress: walletAddress,
        toWalletAddress: recipient,
        sendToken: usdcToken as TokenBalanceWithAddress,
        amount: BigInt(amount),
        feeCurrencies,
      })
      if (prepared.type !== 'possible') {
        yield* fail('insufficient_gas', new Error(prepared.type), 'usdc_send_cannot_pay_gas')
        return
      }
      const value = new BigNumber(amount).shiftedBy(-USDC_DECIMALS).toFixed()
      const context = newTransactionContext(TAG, `USDC withdraw ${flowId}`)
      const createStandbyTx = (
        transactionHash: string,
        feeCurrencyId?: string
      ): BaseStandbyTransaction => ({
        context,
        networkId,
        type: TokenTransactionTypeV2.Sent,
        amount: { value: `-${value}`, tokenId: networkConfig.usdcTokenId },
        address: recipient,
        metadata: {},
        transactionHash,
        feeCurrencyId,
      })
      const [hash] = yield* call(
        sendPreparedTransactions,
        getSerializablePreparedTransactions(prepared.transactions),
        networkId,
        [createStandbyTx],
        false,
        flowId
      )
      txHash = hash as Hex
      yield* put(swapBroadcast({ approveTxHash: null, swapTxHash: txHash }))
    } catch (err) {
      const sent = yield* select(findRecordByIndexSelector, flowId, 0)
      // A 'failed' record left too: only its receipt wait failed.
      const broadcast = !!sent
      yield* fail(
        broadcast ? 'receipt_unknown' : 'broadcast_failed',
        err instanceof Error ? err : new Error(String(err)),
        broadcast ? 'usdc_send_receipt_failed' : 'usdc_send_broadcast_failed'
      )
      return
    }
  }

  try {
    const receipt = yield* call(
      [publicClient[networkIdToNetwork[networkId]], 'waitForTransactionReceipt'],
      { hash: txHash }
    )
    yield* put(clearFlow({ flowId }))
    if (receipt.status !== 'success') {
      yield* fail('reverted', new Error(`USDC transfer reverted: ${txHash}`), 'usdc_send_reverted')
      return
    }
    yield* put(swapConfirmed({ confirmedAt: Math.floor(Date.now() / 1000) }))
  } catch (err) {
    yield* fail(
      'receipt_unknown',
      err instanceof Error ? err : new Error(String(err)),
      'usdc_send_receipt_failed'
    )
  }
}

// On-chain USDC balance; null when it cannot be read (the transfer's own
// pricing still refuses an amount the wallet cannot cover).
async function readUsdcBalanceOf(walletAddress: Address): Promise<bigint | null> {
  try {
    return await publicClient[networkIdToNetwork[NetworkId['celo-mainnet']]].readContract({
      address: USDC_ADDRESS_CELO,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [walletAddress],
    })
  } catch (error) {
    Logger.warn(TAG, 'USDC balance read failed', error)
    return null
  }
}

// Whole USDC a user can type, as base units. Null for anything that is not a
// positive amount with at most 6 decimals.
export function usdcToBaseUnits(input: string): string | null {
  const normalized = input.trim().replace(',', '.')
  if (!/^\d+(\.\d{0,6})?$/.test(normalized)) return null
  const value = new BigNumber(normalized)
  if (!value.isFinite() || value.lte(0)) return null
  return value.shiftedBy(USDC_DECIMALS).toFixed(0)
}
