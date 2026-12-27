import BigNumber from 'bignumber.js'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TabHomeEvents } from 'src/analytics/Events'
import {
  bridgeRampDepositSelector,
  bridgeRampPendingPaymentSelector,
  bridgeRampWithdrawSelector,
} from 'src/bridgeramp/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import { savedRecipientsSelector } from 'src/send/selectors'
import { twoStepWaitingSelector } from 'src/swap/twoStep/selectors'
import { DOLLAR_TOKEN_IDS } from 'src/tokens/dollarGroup'
import { useStoredActivityFeed } from 'src/transactions/feed/useActivityFeed'
import { TokenTransactionTypeV2, TokenTransfer } from 'src/transactions/types'
import {
  offrampActiveOrderIdSelector,
  offrampCurrentOrderSelector,
  offrampStatusSelector,
  onrampCurrentOrderSelector,
  onrampStatusSelector,
} from 'src/tucopramp/selectors'
import {
  OFFRAMP_FINAL_STATUSES,
  ONRAMP_FINAL_STATUSES,
  OfframpFlowStatus,
  OnrampFlowStatus,
} from 'src/tucopramp/slice'
import { unlockWallet } from 'src/tucopramp/unlock'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

export type InProgressKind =
  | 'send'
  | 'payment'
  | 'directWithdraw'
  | 'deposit'
  | 'p2pRecharge'
  | 'p2pWithdraw'
  | 'swapFinish'

export interface InProgressItem {
  key: string
  kind: InProgressKind
  title: string
  status: string
  // Positive; `outgoing` says whether it is shown with a minus. Null when the amount is
  // not known on the phone (a payment saved before it kept its dollars).
  amount: BigNumber | null
  currency: 'COP' | 'USD'
  outgoing: boolean
  onPress: () => void
}

const USDC_DECIMALS = 6
const COPM_DECIMALS = 18

function onrampStatusKey(status: OnrampFlowStatus): string {
  return status === 'awaiting-proof-upload'
    ? 'inProgress.awaitingYourPayment'
    : 'inProgress.inReview'
}

// Null status: only the id of an order from an earlier run is known.
function offrampStatusKey(status: OfframpFlowStatus | null): string {
  switch (status) {
    case 'awaiting-deposit':
      return 'inProgress.awaitingYourPesos'
    case 'deposit-confirmed':
    case 'processing':
      return 'inProgress.payingYou'
    case null:
      return 'inProgress.pill'
    default:
      return 'inProgress.inReview'
  }
}

/**
 * Everything the user started that has not finished, for the "En curso" block on Inicio
 * and Movimientos. Reads stored state only (no fetch, no PIN): P2P orders made in an
 * earlier session are not here, they live in Mis ordenes behind its own unlock.
 */
export function useInProgressItems(): InProgressItem[] {
  const { t } = useTranslation()
  const { pending } = useStoredActivityFeed()
  const savedRecipients = useSelector(savedRecipientsSelector)
  const pendingPayment = useSelector(bridgeRampPendingPaymentSelector)
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const deposit = useSelector(bridgeRampDepositSelector)
  const onrampOrder = useSelector(onrampCurrentOrderSelector)
  const onrampStatus = useSelector(onrampStatusSelector)
  const offrampOrder = useSelector(offrampCurrentOrderSelector)
  const offrampStatus = useSelector(offrampStatusSelector)
  const offrampActiveOrderId = useSelector(offrampActiveOrderIdSelector)
  const walletAddress = useSelector(walletAddressSelector)
  const twoStepWaiting = useSelector(twoStepWaitingSelector)

  return useMemo(() => {
    const items: InProgressItem[] = []
    const open = (kind: InProgressKind, go: () => void) => () => {
      AppAnalytics.track(TabHomeEvents.home_in_progress_row_pressed, { kind })
      go()
    }

    for (const tx of pending) {
      if (tx.type !== TokenTransactionTypeV2.Sent) continue
      const transfer = tx as TokenTransfer
      const isDollar = DOLLAR_TOKEN_IDS.has(transfer.amount.tokenId)
      const saved = savedRecipients.find((r) => r.address === transfer.address?.toLowerCase())
      items.push({
        key: `send-${tx.transactionHash}`,
        kind: 'send',
        title: saved
          ? t('inProgress.sendTo', { name: saved.name })
          : t('inProgress.sendTo', { name: t('inProgress.aWallet') }),
        status: t('inProgress.sending'),
        // Only Pesos and Dolares have a currency to show; another token is listed without one.
        amount:
          isDollar || transfer.amount.tokenId === networkConfig.copmTokenId
            ? new BigNumber(transfer.amount.value).abs()
            : null,
        currency: isDollar ? 'USD' : 'COP',
        outgoing: true,
        onPress: open('send', () =>
          navigate(Screens.TransactionDetailsScreen, { transaction: tx })
        ),
      })
    }

    if (pendingPayment) {
      items.push({
        key: `payment-${pendingPayment.paymentId}`,
        kind: 'payment',
        title: t('inProgress.payment'),
        status: t('inProgress.sending'),
        amount: pendingPayment.usdc ? new BigNumber(pendingPayment.usdc) : null,
        currency: 'USD',
        outgoing: true,
        onPress: open('payment', () => navigate(Screens.BridgeRampPay)),
      })
    }

    if (withdraw.status === 'awaiting_payout') {
      items.push({
        key: 'direct-withdraw',
        kind: 'directWithdraw',
        title: t('inProgress.withdraw'),
        status: t('inProgress.sending'),
        amount: withdraw.copmAmountIn
          ? new BigNumber(withdraw.copmAmountIn).shiftedBy(
              withdraw.currency === 'dollars' ? -USDC_DECIMALS : -COPM_DECIMALS
            )
          : null,
        currency: withdraw.currency === 'dollars' ? 'USD' : 'COP',
        outgoing: true,
        // The withdrawal status reads the party session, which is signed: PIN first.
        onPress: open('directWithdraw', () => {
          unlockWallet(walletAddress, t('inProgress.pinReason'))
            .then((ok) => {
              if (ok) navigate(Screens.BridgeRampFlow, { direction: 'offramp' })
            })
            .catch(() => undefined)
        }),
      })
    }

    if (deposit.pending) {
      items.push({
        key: `deposit-${deposit.pending.flowId}`,
        kind: 'deposit',
        title: t('inProgress.recharge'),
        status: t('inProgress.inReview'),
        amount: new BigNumber(deposit.pending.usdcAmount).shiftedBy(-USDC_DECIMALS),
        currency: 'USD',
        outgoing: false,
        onPress: open('deposit', () => navigate(Screens.DepositArrived)),
      })
    }

    if (onrampOrder && !ONRAMP_FINAL_STATUSES.includes(onrampStatus)) {
      items.push({
        key: `p2p-recharge-${onrampOrder.order_id}`,
        kind: 'p2pRecharge',
        title: t('inProgress.recharge'),
        status: t(onrampStatusKey(onrampStatus)),
        amount: new BigNumber(onrampOrder.gross_amount_cop),
        currency: 'COP',
        outgoing: false,
        onPress: open('p2pRecharge', () =>
          navigate(Screens.TuCOPRampOrderDetailScreen, { orderId: onrampOrder.order_id })
        ),
      })
    }

    const offrampOrderId =
      offrampOrder && !OFFRAMP_FINAL_STATUSES.includes(offrampStatus)
        ? offrampOrder.order_id
        : offrampActiveOrderId
    if (offrampOrderId) {
      const known = !!offrampOrder && offrampOrder.order_id === offrampOrderId
      items.push({
        key: `p2p-withdraw-${offrampOrderId}`,
        kind: 'p2pWithdraw',
        title: t('inProgress.withdraw'),
        status: t(offrampStatusKey(known ? offrampStatus : null)),
        amount: known && offrampOrder ? new BigNumber(offrampOrder.gross_amount_copm) : null,
        currency: 'COP',
        outgoing: true,
        onPress: open('p2pWithdraw', () =>
          navigate(Screens.TuCOPRampOrderDetailScreen, { orderId: offrampOrderId })
        ),
      })
    }

    for (const waiting of twoStepWaiting) {
      items.push({
        key: `swap-finish-${waiting.id}`,
        kind: 'swapFinish',
        title: t('inProgress.swapToPesos'),
        status: t('inProgress.oneStepLeft'),
        amount: waiting.amount,
        currency: 'USD',
        outgoing: false,
        onPress: open('swapFinish', () => navigate(Screens.SwapFinish, { id: waiting.id })),
      })
    }

    return items
  }, [
    t,
    twoStepWaiting,
    pending,
    savedRecipients,
    pendingPayment,
    withdraw.status,
    withdraw.copmAmountIn,
    withdraw.currency,
    deposit.pending,
    onrampOrder,
    onrampStatus,
    offrampOrder,
    offrampStatus,
    offrampActiveOrderId,
    walletAddress,
  ])
}
