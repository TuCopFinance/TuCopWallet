import Clipboard from '@react-native-clipboard/clipboard'
import type { TFunction } from 'i18next'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Toast from 'react-native-simple-toast'
import { getNumberFormatSettings } from 'src/utils/numberFormat'
import { p2pFeeSplit } from 'src/tucopramp/fee'
import { formatCop as formatCopGrouped } from 'src/tucopramp/format'
import Screen from 'src/components/Screen'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Dialog from 'src/components/Dialog'
import TextButton from 'src/components/TextButton'
import RampPinCancelled from 'src/fiatExchanges/RampPinCancelled'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import CopyIcon from 'src/icons/actions/CopyIcon'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { vibrateInformative } from 'src/styles/hapticFeedback'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { errorMessageKey } from 'src/tucopramp/errorCopy'
import { OrderStatusChip, toneColors } from 'src/tucopramp/OrderStatusChip'
import {
  P2POrderDetail,
  availableReceipt,
  canCancelOrder,
  describeOrderStatus,
  rejectedReasonText,
  withinLateProofWindow,
  orderTxHash,
} from 'src/tucopramp/orderStatus'
import ProofViewer from 'src/tucopramp/proof/ProofViewer'
import { fetchBanks, offrampDepositFlowId } from 'src/tucopramp/saga'
import { banksSelector } from 'src/tucopramp/selectors'
import { useP2POrder } from 'src/tucopramp/useP2POrders'
import Logger from 'src/utils/Logger'
import { findRecordByIndexSelector } from 'src/viem/sentTransactionLog'

// A missing amount shows a dash instead of "NaN pesos".
function copText(t: TFunction, unit: 'pesos' | 'digitalPesos', value: unknown): string {
  const amount = Number(value)
  if (value === null || value === undefined || value === '' || !Number.isFinite(amount)) {
    return '-'
  }
  return t(`bridgeramp.units.${unit}`, { amount: formatCopGrouped(amount, 0) })
}

type Props = NativeStackScreenProps<StackParamList, Screens.TuCOPRampOrderDetailScreen>

const TAG = 'tucopramp/TuCOPRampOrderDetailScreen'
// Operators move orders by hand; a slow poll is enough while one is open.
const REFRESH_INTERVAL_MS = 15_000

function TuCOPRampOrderDetailScreen({ route }: Props) {
  const { t } = useTranslation()
  const { orderId } = route.params
  const { status: unlockStatus, retry: retryUnlock } = useRampUnlock(
    'rampProviders.pinReason.order'
  )
  const unlocked = unlockStatus === 'unlocked'
  const state = useP2POrder(orderId, unlocked)
  const { order } = state
  const [showDetail, setShowDetail] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const followed = order
    ? describeOrderStatus(order.order_type, order.status, order.expires_at).followed
    : true

  useEffect(() => {
    if (!followed || !unlocked) return
    const timer = setInterval(state.refresh, REFRESH_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [followed, unlocked, state.refresh])

  if (unlockStatus === 'cancelled') {
    return (
      <RampPinCancelled
        title={t('rampOrders.pinCancelled.title')}
        body={t('rampOrders.pinCancelled.body')}
        onRetry={retryUnlock}
        testID="p2p-order-pin-cancelled"
      />
    )
  }

  if (!order) {
    return (
      <Screen edges={['bottom']} padding="Regular16" contentContainerStyle={styles.centered}>
        {state.status === 'error' ? (
          <>
            <Text style={styles.body} testID="p2p-order-error">
              {t(errorMessageKey(state.errorCode), {
                defaultValue: t('tucopramp.errors.unknown'),
              })}
            </Text>
            <Button
              text={t('tucopramp.retryCta')}
              onPress={state.refresh}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.MEDIUM}
            />
          </>
        ) : (
          <ActivityIndicator size="large" color={Colors.primary} testID="p2p-order-loading" />
        )}
      </Screen>
    )
  }

  // An app dialog, not the system alert: the system alert would stay above the
  // app lock and could cancel the order without the PIN.
  const onCancel = () => setConfirmCancel(true)
  const onConfirmCancel = () => {
    setConfirmCancel(false)
    state.cancel().catch((error) => Logger.warn(TAG, 'Order cancel failed', error))
  }

  return (
    <Screen
      edges={['bottom']}
      padding="Regular16"
      scroll
      contentContainerStyle={styles.content}
      testID="p2p-order-detail"
    >
      <View style={styles.header}>
        <Text style={styles.title}>{t(`p2pOrders.type.${order.order_type}`)}</Text>
        <OrderStatusChip tone="neutral" label={t('rampOrders.ramp.p2p')} />
      </View>
      {!!state.cancelErrorCode && (
        <Text style={styles.error} testID="p2p-order-cancel-error">
          {t(errorMessageKey(state.cancelErrorCode), {
            defaultValue: t('tucopramp.errors.unknown'),
          })}
        </Text>
      )}
      <StatusCard order={order} />
      <NetAmount order={order} />
      {showDetail ? (
        <View testID="p2p-order-full-detail">
          <Amounts order={order} />
          <Payout order={order} />
          <Dates order={order} />
          <Links order={order} />
          <Text style={styles.reference}>{t('p2pOrders.reference', { id: order.id })}</Text>
        </View>
      ) : (
        <TextButton
          onPress={() => setShowDetail(true)}
          style={styles.link}
          containerStyle={styles.helpContainer}
          testID="p2p-order-show-detail"
        >
          {t('rampOrders.showDetail')}
        </TextButton>
      )}
      {order.order_type === 'onramp' && order.status === 'AWAITING_PROOF' && (
        <Button
          text={t(
            order.rejected_reason ? 'p2pOrders.uploadNewProofCta' : 'p2pOrders.continuePayCta'
          )}
          onPress={() => navigate(Screens.TuCOPRampOnrampFlow, { orderId: order.id })}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cancel}
          testID="p2p-order-upload-proof"
        />
      )}
      {takesLateProof(order) && (
        <Button
          text={t('p2pOrders.lateProofCta')}
          onPress={() => navigate(Screens.TuCOPRampOnrampFlow, { lateProofOrderId: order.id })}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cancel}
          testID="p2p-order-late-proof"
        />
      )}
      {canCancelOrder(order) && (
        <TextButton
          onPress={onCancel}
          disabled={state.cancelling}
          style={styles.cancelLink}
          containerStyle={styles.helpContainer}
          testID="p2p-order-cancel"
        >
          {state.cancelling ? t('tucopramp.cancelling') : t('tucopramp.cancelOrderButton')}
        </TextButton>
      )}
      <Dialog
        isVisible={confirmCancel}
        title={t('tucopramp.cancelConfirmTitle')}
        actionText={t('tucopramp.cancelConfirmYes')}
        actionPress={onConfirmCancel}
        secondaryActionText={t('tucopramp.cancelConfirmNo')}
        secondaryActionPress={() => setConfirmCancel(false)}
        onBackgroundPress={() => setConfirmCancel(false)}
        testID="p2p-order-cancel-confirm"
      >
        {t('tucopramp.cancelConfirmBody')}
      </Dialog>
      <TextButton
        onPress={() => navigate(Screens.SupportContact, { order: { id: order.id } })}
        style={styles.link}
        containerStyle={styles.helpContainer}
        testID="p2p-order-help"
      >
        {t('rampOrders.help')}
      </TextButton>
    </Screen>
  )
}

function takesLateProof(order: P2POrderDetail): boolean {
  if (order.order_type !== 'onramp' || order.status !== 'EXPIRED') return false
  return withinLateProofWindow(order.expires_at)
}

// A rejected receipt sends an on-ramp order back to AWAITING_PROOF with the operator's reason.
function proofRejected(order: P2POrderDetail): boolean {
  return (
    order.order_type === 'onramp' && order.status === 'AWAITING_PROOF' && !!order.rejected_reason
  )
}

// The ramp sends the fee percent as a plain number ("1.5"): shown with the local separator.
export function feePercentLabel(percent: string | number): string {
  return String(percent).replace('.', getNumberFormatSettings().decimalSeparator)
}

function StatusCard({ order }: { order: P2POrderDetail }) {
  const { t } = useTranslation()
  const view = describeOrderStatus(order.order_type, order.status)
  const colors = toneColors(view.tone)
  const bodyKey = proofRejected(order)
    ? 'p2pOrders.body.onramp.PROOF_REJECTED'
    : order.order_type === 'onramp' &&
        order.status === 'EXPIRED' &&
        !withinLateProofWindow(order.expires_at)
      ? 'p2pOrders.body.onramp.EXPIRED_CLOSED'
      : view.key.replace('.status.', '.body.')
  return (
    <View
      style={[styles.statusCard, { backgroundColor: colors.background }]}
      testID={`p2p-order-status-${order.status}`}
    >
      <Text style={[styles.statusTitle, { color: colors.text }]}>
        {t(view.key, { status: order.status })}
      </Text>
      <Text style={styles.body}>{t(bodyKey, { defaultValue: t('p2pOrders.body.unknown') })}</Text>
      {order.status === 'DEPOSIT_CONFIRMED' && order.deposit_confirmed_via === 'operator' && (
        <Text style={styles.body}>{t('p2pOrders.depositAppliedByOperator')}</Text>
      )}
      {!!rejectedReasonText(order.rejected_reason) && (
        <Text style={styles.reason} testID="p2p-order-rejected-reason">
          {t('p2pOrders.rejectedReason', { reason: rejectedReasonText(order.rejected_reason) })}
        </Text>
      )}
    </View>
  )
}

function DetailRow({
  label,
  value,
  sub,
  testID,
}: {
  label: string
  value: string
  sub?: string
  testID?: string
}) {
  return (
    <View style={styles.detailRow} testID={testID}>
      <Text style={styles.detailLabel}>{label}</Text>
      <View style={styles.detailValueBox}>
        <Text style={styles.detailValue}>{value}</Text>
        {!!sub && <Text style={styles.detailSub}>{sub}</Text>}
      </View>
    </View>
  )
}

function Amounts({ order }: { order: P2POrderDetail }) {
  const { t } = useTranslation()
  const offramp = order.order_type === 'offramp'
  const feeSplit = p2pFeeSplit(order)
  return (
    <View style={styles.section}>
      <DetailRow
        label={t(offramp ? 'p2pOrders.youSend' : 'p2pOrders.youPay')}
        value={
          offramp
            ? copText(t, 'digitalPesos', order.gross_amount_copm)
            : copText(t, 'pesos', order.gross_amount_cop)
        }
      />
      <DetailRow
        label={t('p2pOrders.feeLabel', { percent: feePercentLabel(order.fee_percent) })}
        value={t('rampCommon.feeForYou', { amount: copText(t, 'pesos', feeSplit.user) })}
        sub={
          feeSplit.tucop > 0
            ? t('rampCommon.feeTucopPays', { amount: copText(t, 'pesos', feeSplit.tucop) })
            : undefined
        }
        testID="p2p-order-fee"
      />
      <DetailRow
        label={t(offramp ? 'p2pOrders.youReceiveBank' : 'p2pOrders.youReceiveWallet')}
        value={
          offramp
            ? copText(t, 'pesos', order.net_amount_to_user_cop)
            : copText(t, 'digitalPesos', order.net_amount_to_user_cop)
        }
        testID="p2p-order-net"
      />
    </View>
  )
}

// What the user gets, the one number the short view keeps.
function NetAmount({ order }: { order: P2POrderDetail }) {
  const { t } = useTranslation()
  const offramp = order.order_type === 'offramp'
  return (
    <View style={styles.section}>
      <DetailRow
        label={t(offramp ? 'p2pOrders.youReceiveBank' : 'p2pOrders.youReceiveWallet')}
        value={
          offramp
            ? copText(t, 'pesos', order.net_amount_to_user_cop)
            : copText(t, 'digitalPesos', order.net_amount_to_user_cop)
        }
        testID="p2p-order-net-short"
      />
    </View>
  )
}

function Payout({ order }: { order: P2POrderDetail }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const banks = useSelector(banksSelector)
  const payout = order.payout
  const needsBanks = payout?.method === 'bank_account' && !banks
  useEffect(() => {
    if (needsBanks) dispatch(fetchBanks())
  }, [needsBanks, dispatch])
  if (!payout) return null
  const bankName =
    banks?.find((bank) => bank.code === payout.bank_code)?.display_name ?? payout.bank_code ?? ''
  const value =
    payout.method === 'bre_b_key'
      ? (payout.bre_b_key ?? '')
      : t('p2pOrders.bankAccountEnding', {
          bank: bankName,
          last4: payout.bank_account_number_last_4 ?? '',
        })
  return (
    <View style={styles.section}>
      <DetailRow label={t(`tucopramp.payoutMethod_${payout.method}`)} value={value} />
    </View>
  )
}

// Date and hour, no seconds.
export function dateTimeLabel(iso: string): string {
  const date = new Date(iso)
  return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}`
}

function Dates({ order }: { order: P2POrderDetail }) {
  const { t } = useTranslation()
  const view = describeOrderStatus(order.order_type, order.status, order.expires_at)
  const expiring = order.status === 'AWAITING_DEPOSIT' || order.status === 'AWAITING_PROOF'
  return (
    <View style={styles.section}>
      <DetailRow label={t('p2pOrders.created')} value={dateTimeLabel(order.created_at)} />
      {expiring && (
        <DetailRow label={t('p2pOrders.expires')} value={dateTimeLabel(order.expires_at)} />
      )}
      {!view.followed && (
        <DetailRow label={t('p2pOrders.updated')} value={dateTimeLabel(order.updated_at)} />
      )}
    </View>
  )
}

function Links({ order }: { order: P2POrderDetail }) {
  const { t } = useTranslation()
  const receipt = availableReceipt(order)
  const txHash = orderTxHash(order)
  // The send of the Pesos, from this wallet's own record: there even before the ramp sees it.
  const sentHash = useSelector((state) =>
    order.order_type === 'offramp'
      ? (findRecordByIndexSelector(state, offrampDepositFlowId(order.id), 0)?.hash ?? null)
      : null
  )
  const [viewing, setViewing] = useState(false)

  if (!receipt && !txHash && !sentHash) return null
  return (
    <View style={styles.section}>
      {receipt && (
        <>
          <TouchableOpacity onPress={() => setViewing(true)} testID="p2p-order-receipt">
            <Text style={styles.link}>{t(`p2pOrders.receipt.${receipt}`)}</Text>
          </TouchableOpacity>
          <ProofViewer
            orderId={order.id}
            kind={receipt}
            visible={viewing}
            onClose={() => setViewing(false)}
          />
        </>
      )}
      {!!txHash && (
        <TouchableOpacity
          onPress={() =>
            Linking.openURL(`https://celoscan.io/tx/${txHash}`).catch((err) =>
              Logger.warn(TAG, 'open explorer failed', err)
            )
          }
          testID="p2p-order-tx"
        >
          <Text style={styles.link}>{t('tucopramp.viewOnCeloscan')}</Text>
        </TouchableOpacity>
      )}
      {!!sentHash && <SentHashRow hash={sentHash} />}
    </View>
  )
}

function splitHash(hash: string): string {
  const half = Math.ceil(hash.length / 2)
  return `${hash.slice(0, half)}\n${hash.slice(half)}`
}

function SentHashRow({ hash }: { hash: string }) {
  const { t } = useTranslation()
  const copy = () => {
    Clipboard.setString(hash)
    vibrateInformative()
    Toast.showWithGravity(t('p2pOrders.sentHashCopied'), Toast.SHORT, Toast.BOTTOM)
  }
  return (
    <View testID="p2p-order-sent-hash">
      <Text style={styles.hashLabel}>{t('p2pOrders.sentHash')}</Text>
      <View style={styles.hashRow}>
        {/* Whole, never cut: two halves at a readable size (one line would shrink to 7 px at
            320). The split is for display only; copy and the label give the full hash. */}
        <Text style={styles.hashValue} accessibilityLabel={hash} testID="p2p-order-sent-hash/Value">
          {splitHash(hash)}
        </Text>
        <TouchableOpacity
          onPress={copy}
          hitSlop={variables.iconHitslop}
          accessibilityRole="button"
          accessibilityLabel={t('copy') ?? undefined}
          testID="p2p-order-sent-hash/Copy"
        >
          <CopyIcon color={Colors.gray4} />
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.Regular16,
  },
  content: { paddingVertical: Spacing.Thick24 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.Regular16,
  },
  title: { ...typeScale.titleMedium, color: Colors.black },
  cancelLink: { ...typeScale.labelSemiBoldMedium, color: Colors.errorDark },
  statusCard: {
    borderRadius: Spacing.Small12,
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
    marginBottom: Spacing.Thick24,
  },
  statusTitle: { ...typeScale.labelSemiBoldMedium },
  body: { ...typeScale.bodyMedium, color: Colors.black },
  reason: { ...typeScale.bodyMedium, color: Colors.black, fontStyle: 'italic' },
  section: {
    borderTopWidth: 1,
    borderTopColor: Colors.gray2,
    paddingVertical: Spacing.Small12,
    gap: Spacing.Smallest8,
  },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.Regular16 },
  detailLabel: { ...typeScale.bodyMedium, color: Colors.gray4, flexShrink: 1 },
  detailValue: { ...typeScale.labelSemiBoldMedium, color: Colors.black, textAlign: 'right' },
  detailValueBox: { alignItems: 'flex-end', flexShrink: 1 },
  detailSub: { ...typeScale.bodyXSmall, color: Colors.gray4, textAlign: 'right' },
  link: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  hashLabel: { ...typeScale.bodyXSmall, color: Colors.gray4 },
  hashRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Smallest8 },
  hashValue: { ...typeScale.bodyXSmall, color: Colors.black, flex: 1 },
  helpContainer: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
    marginTop: Spacing.Regular16,
  },
  error: { ...typeScale.bodySmall, color: Colors.errorDark, marginBottom: Spacing.Regular16 },
  cancel: { marginTop: Spacing.Thick24 },
  reference: {
    ...typeScale.bodyXSmall,
    color: Colors.gray3,
    marginTop: Spacing.Thick24,
    textAlign: 'center',
  },
})

export default TuCOPRampOrderDetailScreen
