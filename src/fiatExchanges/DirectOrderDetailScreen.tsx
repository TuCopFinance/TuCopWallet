import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { dollarsLabel, pesosLabel } from 'src/bridgeramp/display'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import TextButton from 'src/components/TextButton'
import {
  OrderView,
  amountOf,
  depositEventView,
  paymentView,
  payoutView,
} from 'src/fiatExchanges/rampHistory'
import { useDirectOrder } from 'src/fiatExchanges/useDirectOrder'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { OrderStatusChip } from 'src/tucopramp/OrderStatusChip'

type Props = NativeStackScreenProps<StackParamList, Screens.DirectOrderDetailScreen>

// Payouts move with webhooks upstream; a slow poll is enough while one is open.
const REFRESH_INTERVAL_MS = 15_000
const MAX_REFRESH_INTERVAL_MS = 60_000

// 15 s, then 30 s and 60 s after failed reads in a row.
export function pollDelayMs(failures: number): number {
  return Math.min(REFRESH_INTERVAL_MS * 2 ** Math.max(0, failures), MAX_REFRESH_INTERVAL_MS)
}

function dateLabel(iso: string | null | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return null
  return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}`
}

function DirectOrderDetailScreen({ route }: Props) {
  const { t } = useTranslation()
  const ref = route.params
  const state = useDirectOrder(ref)
  const { payout, withdrawal, event, deposit, payment, destination } = state
  const following =
    (!!payout && payoutView(payout.status).tone === 'pending') ||
    (!!payment && paymentView(payment.status).tone === 'pending')

  const delay = pollDelayMs(state.failures)
  useEffect(() => {
    if (!following) return
    const timer = setTimeout(state.refresh, delay)
    return () => clearTimeout(timer)
  }, [following, delay, state.loads, state.refresh])

  if (
    (ref.kind === 'sell' && !payout) ||
    (ref.kind === 'buy' && !event) ||
    (ref.kind === 'pay' && !payment)
  ) {
    return (
      <Screen edges={['bottom']} padding="Regular16" contentContainerStyle={styles.centered}>
        {state.status === 'loading' ? (
          <ActivityIndicator size="large" color={Colors.primary} testID="direct-order-loading" />
        ) : (
          <>
            <Text style={styles.body} testID="direct-order-error">
              {t(
                state.status === 'notFound'
                  ? 'rampOrders.detail.notFound'
                  : 'rampOrders.detail.error'
              )}
            </Text>
            <Button
              text={t('tucopramp.retryCta')}
              onPress={state.retry}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.MEDIUM}
              testID="direct-order-retry"
            />
          </>
        )}
      </Screen>
    )
  }

  let view: OrderView
  let rows: Array<{ label: string; value: string | null; testID: string }>
  if (payment) {
    view = paymentView(payment.status)
    const usd = amountOf(payment.total_amount ?? payment.source_amount, 'USDC')
    const cop = amountOf(payment.destination_amount, 'COP')
    rows = [
      {
        label: t('rampOrders.detail.paidTo'),
        value: destination?.holder?.name ?? destination?.owner_name ?? null,
        testID: 'direct-order-payee',
      },
      {
        label: t('rampOrders.detail.payeeKey'),
        value: destination?.key_masked ?? null,
        testID: 'direct-order-payee-key',
      },
      {
        label: t('rampOrders.detail.youSent'),
        value: usd ? dollarsLabel(t, usd) : null,
        testID: 'direct-order-sent',
      },
      {
        label: t('rampOrders.detail.recipientGets'),
        value: cop ? pesosLabel(t, cop) : null,
        testID: 'direct-order-received',
      },
      {
        label: t('rampOrders.detail.date'),
        value: dateLabel(payment.created_at),
        testID: 'direct-order-date',
      },
      {
        label: t('rampOrders.detail.updated'),
        value: dateLabel(payment.updated_at),
        testID: 'direct-order-updated',
      },
      { label: t('rampOrders.detail.operationId'), value: payment.id, testID: 'direct-order-id' },
    ]
  } else if (payout && withdrawal) {
    view = payoutView(payout.status)
    const usd = amountOf(payout.amount, 'USDC')
    const cop = amountOf(payout.destination_amount, 'COP')
    rows = [
      {
        label: t('rampOrders.detail.youSent'),
        value: usd ? dollarsLabel(t, usd) : null,
        testID: 'direct-order-sent',
      },
      {
        label: t('rampOrders.detail.youReceive'),
        value: cop ? pesosLabel(t, cop) : null,
        testID: 'direct-order-received',
      },
      {
        label: t('rampOrders.detail.date'),
        value: dateLabel(payout.created_at),
        testID: 'direct-order-date',
      },
      {
        label: t('rampOrders.detail.updated'),
        value: dateLabel(payout.updated_at),
        testID: 'direct-order-updated',
      },
      { label: t('rampOrders.detail.operationId'), value: payout.id, testID: 'direct-order-id' },
    ]
  } else {
    const line = event!
    view = depositEventView(line.type) ?? { tone: 'pending', label: 'inProgress' }
    const cop = amountOf(line.amount, 'COP')
    const usd = amountOf(line.amount, 'USDC')
    rows = [
      {
        label: t('rampOrders.detail.amount'),
        value: cop ? pesosLabel(t, cop) : usd ? dollarsLabel(t, usd) : null,
        testID: 'direct-order-amount',
      },
      {
        label: t('rampOrders.detail.date'),
        value: dateLabel(line.created_at ?? deposit?.created_at),
        testID: 'direct-order-date',
      },
      { label: t('rampOrders.detail.operationId'), value: line.id, testID: 'direct-order-id' },
    ]
  }

  // A payment goes to someone else's key: never "your key".
  const chipLabel =
    payment && view.label === 'paying'
      ? destination?.key_masked
        ? t('rampOrders.status.payingTo', { key: destination.key_masked })
        : t('rampOrders.status.payingPayment')
      : t(`rampOrders.status.${view.label}`)

  return (
    <Screen edges={['bottom']} padding="Regular16">
      <View style={styles.header}>
        <Text style={styles.title}>{t(`rampOrders.kind.${ref.kind}`)}</Text>
        <OrderStatusChip tone="neutral" label={t('rampOrders.ramp.direct')} />
      </View>
      <OrderStatusChip tone={view.tone} label={chipLabel} />
      <View style={styles.section}>
        {rows
          .filter((row) => !!row.value)
          .map((row) => (
            <View key={row.testID} style={styles.row} testID={row.testID}>
              <Text style={styles.rowLabel}>{row.label}</Text>
              <Text style={styles.rowValue}>{row.value}</Text>
            </View>
          ))}
      </View>
      <TextButton
        onPress={() => {
          const id = rows.find((row) => row.testID === 'direct-order-id')?.value
          navigate(Screens.SupportContact, id ? { order: { id } } : undefined)
        }}
        style={styles.link}
        containerStyle={styles.helpContainer}
        testID="direct-order-help"
      >
        {t('rampOrders.help')}
      </TextButton>
    </Screen>
  )
}

const styles = StyleSheet.create({
  centered: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.Regular16,
  },
  body: { ...typeScale.bodyMedium, color: Colors.black, textAlign: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.Regular16,
  },
  title: { ...typeScale.titleMedium, color: Colors.black },
  section: { gap: Spacing.Small12, marginTop: Spacing.Regular16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.Regular16 },
  rowLabel: { ...typeScale.bodyMedium, color: Colors.gray4 },
  rowValue: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    flexShrink: 1,
    textAlign: 'right',
  },
  link: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  helpContainer: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
    marginTop: Spacing.Thick24,
  },
})

export default DirectOrderDetailScreen
