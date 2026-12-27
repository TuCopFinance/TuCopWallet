import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { dollarsLabel } from 'src/bridgeramp/display'
import { hasUsedBridgeRampSelector } from 'src/bridgeramp/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import EmptyState from 'src/components/EmptyState'
import FilterChipsCarousel, { BooleanFilterChip } from 'src/components/FilterChipsCarousel'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import {
  OrderGroup,
  OrderListEntry,
  RampHistoryItem,
  RampHistoryKind,
  groupOrders,
  mergeHistory,
  p2pItem,
} from 'src/fiatExchanges/rampHistory'
import RampPinCancelled from 'src/fiatExchanges/RampPinCancelled'
import Activity from 'src/icons/features/Activity'
import { useDirectHistory } from 'src/fiatExchanges/useDirectHistory'
import Bank from 'src/icons/Bank'
import { navigate } from 'src/navigator/NavigationService'
import { useSelector } from 'src/redux/hooks'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { errorMessageKey } from 'src/tucopramp/errorCopy'
import { formatCop as formatCopGrouped } from 'src/tucopramp/format'
import { OrderStatusChip } from 'src/tucopramp/OrderStatusChip'
import { unlockWallet } from 'src/tucopramp/unlock'
import { useP2POrderList } from 'src/tucopramp/useP2POrders'
import { formatDayMonthYear, formatHourMinute, formatShortDayMonth } from 'src/utils/time'
import { walletAddressSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.TuCOPRampOrdersScreen>

type Filter = 'all' | RampHistoryKind

// Payments show with the pay gate on, or when the user already made some.
export const orderFilters = (payShown: boolean): Filter[] =>
  payShown ? ['all', 'buy', 'sell', 'pay'] : ['all', 'buy', 'sell']

export const matchesOrderFilter = (filter: Filter, kind: RampHistoryKind) =>
  filter === 'all' || filter === kind

function directEnabled() {
  return (
    getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP) ||
    getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP) ||
    getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP) ||
    getFeatureGate(StatsigFeatureGates.SHOW_BREB_PAYMENTS)
  )
}

// "Mis ordenes": purchases, sales and payments of both ramps in one list,
// newest first, each row tagged with its ramp. A P2P row opens the order's
// detail; a payment still on its way reopens the pay screen.
function TuCOPRampOrdersScreen({ navigation }: Props) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<Filter>('all')
  const [expanded, setExpanded] = useState<Partial<Record<OrderGroup, boolean>>>({})
  const onSelectChip = (chip: { id: string }) => {
    // Same as Movimientos: tapping the selected chip goes back to Todas.
    setFilter(chip.id === filter ? 'all' : (chip.id as Filter))
    setExpanded({})
  }
  const walletAddress = useSelector(walletAddressSelector)
  // null while the PIN is asked; false when it was cancelled. What needs no
  // signature (an open session, payments already read) still shows.
  const [canSign, setCanSign] = useState<boolean | null>(null)
  const askPin = useCallback(() => {
    setCanSign(null)
    void unlockWallet(walletAddress, t('rampProviders.pinReason.orders')).then(setCanSign)
  }, [walletAddress])
  useEffect(askPin, [askPin])

  const p2p = useP2POrderList(canSign)
  // The gates stop new operations; whoever already used the service keeps the history.
  const usedDirect = useSelector(hasUsedBridgeRampSelector)
  const direct = useDirectHistory(directEnabled() || usedDirect, canSign)
  const locked = p2p.status === 'locked' || direct.status === 'locked'

  const allItems = mergeHistory(p2p.orders.map(p2pItem), direct.items)
  const items = allItems.filter((item) => matchesOrderFilter(filter, item.kind))
  const filters = orderFilters(
    getFeatureGate(StatsigFeatureGates.SHOW_BREB_PAYMENTS) ||
      allItems.some((item) => item.kind === 'pay')
  )
  const chips: BooleanFilterChip<unknown>[] = filters.map((option) => ({
    id: option,
    name: t(`rampOrders.filters.${option}`),
    isSelected: filter === option,
    filterFn: () => true,
  }))
  const loading = p2p.status === 'loading' || direct.status === 'loading'
  // "Nothing here" only after every service answered; a failed one shows its warning instead.
  const allAnswered =
    p2p.status === 'loaded' && (direct.status === 'loaded' || direct.status === 'off')
  const refresh = () => {
    if (canSign === false) {
      askPin()
      return
    }
    p2p.refresh()
    direct.refresh()
  }

  // The ramp can reopen a closed order, so the list is read again each time
  // the user comes back to it (not while the first load or the PIN is pending).
  const refreshOnReturn = useRef<() => void>(() => undefined)
  refreshOnReturn.current = () => {
    if (canSign !== true || p2p.status === 'loading') return
    p2p.refresh()
    direct.refresh()
  }
  useEffect(() => navigation.addListener('focus', () => refreshOnReturn.current()), [navigation])

  const entries = groupOrders(items, expanded)

  // Nothing could be read without the PIN: say so instead of an empty list.
  if (canSign === false && locked && items.length === 0) {
    return (
      <RampPinCancelled
        title={t('rampOrders.pinCancelledList.title')}
        body={t('rampOrders.pinCancelledList.body')}
        onRetry={askPin}
        testID="ramp-orders-pin-cancelled"
      />
    )
  }

  if (loading && items.length === 0) {
    return (
      <Screen edges={['bottom']} padding="Regular16" contentContainerStyle={styles.centered}>
        <ActivityIndicator size="large" color={Colors.primary} testID="p2p-orders-loading" />
      </Screen>
    )
  }

  if (p2p.status === 'error' && direct.status !== 'loaded' && items.length === 0) {
    return (
      <Screen edges={['bottom']} padding="Regular16" contentContainerStyle={styles.centered}>
        <Text style={styles.title}>{t('rampOrders.loadError.title')}</Text>
        <Text style={styles.errorText} testID="p2p-orders-error">
          {t(errorMessageKey(p2p.errorCode), { defaultValue: t('tucopramp.errors.unknown') })}
        </Text>
        <Button
          text={t('tucopramp.retryCta')}
          onPress={refresh}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.MEDIUM}
          testID="p2p-orders-retry"
        />
        <Button
          text={t('rampOrders.help')}
          onPress={() => navigate(Screens.SupportContact)}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.MEDIUM}
          testID="p2p-orders-help"
        />
      </Screen>
    )
  }

  return (
    <Screen edges={['bottom']} padding={0}>
      <FlatList
        data={entries}
        keyExtractor={entryKey}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={styles.header}>
            <FilterChipsCarousel
              chips={chips}
              onSelectChip={onSelectChip}
              style={styles.chips}
              contentContainerStyle={styles.chipsContent}
            />
            {locked && (
              <InLineNotification
                variant={NotificationVariant.Info}
                description={t('rampOrders.pinRequired.description')}
                ctaLabel={t('rampOrders.pinRequired.cta')}
                onPressCta={askPin}
                style={styles.partialError}
                testID="ramp-orders-pin-required"
              />
            )}
            {(direct.status === 'error' || p2p.status === 'error') && (
              <InLineNotification
                variant={NotificationVariant.Warning}
                description={t(
                  direct.status === 'error'
                    ? 'rampOrders.partialError.direct'
                    : 'rampOrders.partialError.p2p'
                )}
                ctaLabel={t('tucopramp.retryCta')}
                onPressCta={refresh}
                style={styles.partialError}
                testID="ramp-orders-partial-error"
              />
            )}
          </View>
        }
        ListEmptyComponent={
          locked || !allAnswered ? null : filter !== 'all' && allItems.length > 0 ? (
            <EmptyState
              icon={<Activity color={Colors.primary} />}
              title={t(`rampOrders.emptyFiltered.${filter}`)}
              testID="p2p-orders-empty-filtered"
            />
          ) : (
            <EmptyState
              icon={<Activity color={Colors.primary} />}
              title={t('rampOrders.empty')}
              body={t('rampOrders.emptyBody')}
              testID="p2p-orders-empty"
            />
          )
        }
        renderItem={({ item: entry }) => (
          <ListEntry
            entry={entry}
            onMore={(group) => setExpanded((open) => ({ ...open, [group]: true }))}
          />
        )}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={refresh} tintColor={Colors.primary} />
        }
        onEndReached={expanded.finished ? p2p.loadMore : undefined}
        onEndReachedThreshold={0.4}
        ListFooterComponent={
          p2p.loadingMore ? (
            <ActivityIndicator style={styles.footer} color={Colors.primary} />
          ) : null
        }
        testID="p2p-orders-list"
      />
    </Screen>
  )
}

function entryKey(entry: OrderListEntry): string {
  return entry.type === 'item' ? entry.item.id : `${entry.type}-${entry.group}`
}

function ListEntry({
  entry,
  onMore,
}: {
  entry: OrderListEntry
  onMore: (group: OrderGroup) => void
}) {
  const { t } = useTranslation()
  if (entry.type === 'header') {
    return (
      <Text style={styles.groupTitle} testID={`ramp-orders-group-${entry.group}`}>
        {t(`rampOrders.groups.${entry.group}`)}
      </Text>
    )
  }
  if (entry.type === 'more') {
    return (
      <TouchableOpacity
        onPress={() => onMore(entry.group)}
        style={styles.more}
        testID={`ramp-orders-more-${entry.group}`}
      >
        <Text style={styles.moreText}>{t('rampOrders.seeMore')}</Text>
      </TouchableOpacity>
    )
  }
  return <HistoryRow item={entry.item} />
}

function HistoryRow({ item }: { item: RampHistoryItem }) {
  const { t, i18n } = useTranslation()
  const created = new Date(item.createdAt)
  const payByMs = Date.parse(item.payBy ?? '')
  const onPress = item.p2pOrderId
    ? () => navigate(Screens.TuCOPRampOrderDetailScreen, { orderId: item.p2pOrderId! })
    : item.directRef
      ? () => navigate(Screens.DirectOrderDetailScreen, item.directRef!)
      : item.kind === 'pay'
        ? () => navigate(Screens.BridgeRampPay)
        : undefined
  const amount = item.amountCop
    ? t('tucopramp.amountPesos', { amount: formatCopGrouped(Number(item.amountCop), 0) })
    : item.amountUsd
      ? dollarsLabel(t, item.amountUsd)
      : null
  return (
    <TouchableOpacity
      style={styles.row}
      onPress={onPress}
      disabled={!onPress}
      testID={item.p2pOrderId ? `p2p-order-${item.p2pOrderId}` : `ramp-order-${item.id}`}
    >
      <View style={styles.rowIcon}>
        <Bank size={20} />
      </View>
      <View style={styles.rowMain}>
        <View style={styles.rowTop}>
          <Text
            style={styles.rowTitle}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            testID={`ramp-order-tag-${item.ramp}`}
          >
            {t(`rampOrders.kind.${item.kind}`)}
          </Text>
          {!!amount && <Text style={styles.rowAmount}>{amount}</Text>}
        </View>
        <View style={styles.rowStatus}>
          <OrderStatusChip tone={item.tone} label={t(item.labelKey, item.labelParams)} />
        </View>
        <Text style={styles.rowDate} testID={`ramp-order-service-${item.ramp}`}>
          {t('rampOrders.rowMeta', {
            service: t(`rampOrders.ramp.${item.ramp}`),
            date: t('p2pOrders.createdAt', {
              date: formatDayMonthYear(created.getTime(), i18n),
              time: formatHourMinute(created.getTime(), i18n),
            }),
          })}
        </Text>
        {Number.isFinite(payByMs) && (
          <Text style={styles.rowPayBy} testID={`p2p-order-pay-by-${item.p2pOrderId}`}>
            {new Date(payByMs).toDateString() === new Date().toDateString()
              ? t('p2pOrders.payBy', { time: formatHourMinute(payByMs, i18n) })
              : t('p2pOrders.payByDate', {
                  date: formatShortDayMonth(payByMs, i18n),
                  time: formatHourMinute(payByMs, i18n),
                })}
          </Text>
        )}
      </View>
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.Regular16,
  },
  content: { padding: Spacing.Regular16 },
  header: { marginBottom: Spacing.Regular16, gap: Spacing.Regular16 },
  title: { ...typeScale.titleMedium, color: Colors.black },
  chips: { marginHorizontal: -Spacing.Regular16 },
  chipsContent: { paddingHorizontal: Spacing.Regular16 },
  partialError: { marginTop: Spacing.Tiny4 },
  errorText: { ...typeScale.bodyMedium, color: Colors.black, textAlign: 'center' },
  row: {
    flexDirection: 'row',
    gap: Spacing.Small12,
    minHeight: 56,
    paddingVertical: Spacing.Small12,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray2,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.primary10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowMain: { flex: 1, minWidth: 0 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Smallest8 },
  rowTitle: { ...typeScale.labelMedium, color: Colors.black, flex: 1 },
  groupTitle: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.gray4,
    marginTop: Spacing.Regular16,
  },
  more: { minHeight: 44, justifyContent: 'center' },
  moreText: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  rowPayBy: { ...typeScale.labelSemiBoldXSmall, color: Colors.warningDark, marginTop: 2 },
  rowDate: { ...typeScale.bodyXSmall, color: Colors.gray4, marginTop: 2 },
  rowStatus: { flexDirection: 'row', marginTop: Spacing.Tiny4 },
  rowAmount: { ...typeScale.labelSemiBoldMedium, color: Colors.black, flexShrink: 0 },
  footer: { marginVertical: Spacing.Regular16 },
})

export default TuCOPRampOrdersScreen
