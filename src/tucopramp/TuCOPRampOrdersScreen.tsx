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
import { dollarsLabel, pesosLabel } from 'src/bridgeramp/display'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import {
  RampHistoryItem,
  RampHistoryKind,
  mergeHistory,
  p2pItem,
} from 'src/fiatExchanges/rampHistory'
import { useDirectHistory } from 'src/fiatExchanges/useDirectHistory'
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
import { OrderStatusChip } from 'src/tucopramp/OrderStatusChip'
import { unlockWallet } from 'src/tucopramp/unlock'
import { useP2POrderList } from 'src/tucopramp/useP2POrders'
import { formatHourMinute, formatShortDayMonth } from 'src/utils/time'
import { walletAddressSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.TuCOPRampOrdersScreen>

type Filter = 'all' | 'buy' | 'sell'

const FILTERS: Filter[] = ['all', 'buy', 'sell']

const matches = (filter: Filter, kind: RampHistoryKind) =>
  filter === 'all' || (filter === 'buy' ? kind === 'buy' : kind !== 'buy')

function directEnabled() {
  return (
    getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP) ||
    getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP) ||
    getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)
  )
}

// "Mis ordenes": purchases, sales and payments of both ramps in one list,
// newest first, each row tagged with its ramp. A P2P row opens the order's
// detail; a payment still on its way reopens the pay screen.
function TuCOPRampOrdersScreen({ navigation }: Props) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<Filter>('all')
  const walletAddress = useSelector(walletAddressSelector)
  // null while the PIN is asked; false when it was cancelled. What needs no
  // signature (an open session, payments already read) still shows.
  const [canSign, setCanSign] = useState<boolean | null>(null)
  const askPin = useCallback(() => {
    setCanSign(null)
    void unlockWallet(walletAddress).then(setCanSign)
  }, [walletAddress])
  useEffect(askPin, [askPin])

  const p2p = useP2POrderList(canSign)
  const direct = useDirectHistory(directEnabled(), canSign)
  const locked = p2p.status === 'locked' || direct.status === 'locked'

  const items = mergeHistory(p2p.orders.map(p2pItem), direct.items).filter((item) =>
    matches(filter, item.kind)
  )
  const loading = p2p.status === 'loading' || direct.status === 'loading'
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

  if (loading && items.length === 0) {
    return (
      <Screen edges={['bottom']} padding="Thick24" contentContainerStyle={styles.centered}>
        <ActivityIndicator size="large" color={Colors.primary} testID="p2p-orders-loading" />
      </Screen>
    )
  }

  if (p2p.status === 'error' && direct.status !== 'loaded' && items.length === 0) {
    return (
      <Screen edges={['bottom']} padding="Thick24" contentContainerStyle={styles.centered}>
        <Text style={styles.errorText} testID="p2p-orders-error">
          {t(errorMessageKey(p2p.errorCode), { defaultValue: t('tucopramp.errors.unknown') })}
        </Text>
        <Button
          text={t('tucopramp.retryCta')}
          onPress={refresh}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.MEDIUM}
          testID="p2p-orders-retry"
        />
      </Screen>
    )
  }

  return (
    <Screen edges={['bottom']} padding={0}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={styles.title}>{t('rampOrders.title')}</Text>
            <View style={styles.tabs} accessibilityRole="tablist">
              {FILTERS.map((option) => {
                const selected = option === filter
                return (
                  <TouchableOpacity
                    key={option}
                    style={[styles.tab, selected && styles.tabSelected]}
                    onPress={() => setFilter(option)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    testID={`ramp-orders-filter-${option}`}
                  >
                    <Text style={[styles.tabText, selected && styles.tabTextSelected]}>
                      {t(`rampOrders.filters.${option}`)}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>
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
            {(direct.status === 'error' || (p2p.status === 'error' && items.length > 0)) && (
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
          locked ? null : (
            <Text style={styles.empty} testID="p2p-orders-empty">
              {t('rampOrders.empty')}
            </Text>
          )
        }
        renderItem={({ item }) => <HistoryRow item={item} />}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={refresh} tintColor={Colors.primary} />
        }
        onEndReached={p2p.loadMore}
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
    ? pesosLabel(t, item.amountCop)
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
      <View style={styles.rowMain}>
        <View style={styles.rowTitleLine}>
          <Text style={styles.rowTitle}>{t(`rampOrders.kind.${item.kind}`)}</Text>
          <Text
            style={[styles.rampTag, item.ramp === 'p2p' ? styles.rampTagP2P : styles.rampTagDirect]}
            testID={`ramp-order-tag-${item.ramp}`}
          >
            {t(`rampOrders.ramp.${item.ramp}`)}
          </Text>
        </View>
        <Text style={styles.rowDate}>
          {t('p2pOrders.createdAt', {
            date: created.toLocaleDateString(),
            time: created.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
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
      <View style={styles.rowSide}>
        {!!amount && <Text style={styles.rowAmount}>{amount}</Text>}
        <OrderStatusChip tone={item.tone} label={t(item.labelKey, item.labelParams)} />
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
  content: { padding: Spacing.Thick24 },
  header: { marginBottom: Spacing.Regular16, gap: Spacing.Regular16 },
  title: { ...typeScale.titleMedium, color: Colors.black },
  tabs: {
    flexDirection: 'row',
    backgroundColor: Colors.gray1,
    borderRadius: Spacing.Thick24,
    padding: Spacing.Tiny4,
    gap: Spacing.Tiny4,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.Smallest8,
    borderRadius: Spacing.Regular16,
  },
  tabSelected: { backgroundColor: Colors.white },
  tabText: { ...typeScale.labelSemiBoldSmall, color: Colors.gray4 },
  tabTextSelected: { color: Colors.primary },
  partialError: { marginTop: Spacing.Tiny4 },
  empty: { ...typeScale.bodyMedium, color: Colors.gray4, marginTop: Spacing.Thick24 },
  errorText: { ...typeScale.bodyMedium, color: Colors.black, textAlign: 'center' },
  separator: { height: 1, backgroundColor: Colors.gray2 },
  row: { flexDirection: 'row', paddingVertical: Spacing.Regular16, alignItems: 'center' },
  rowMain: { flex: 1 },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Smallest8 },
  rowTitle: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  rampTag: {
    ...typeScale.labelSmall,
    borderRadius: Spacing.Tiny4,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  rampTagDirect: { color: Colors.infoDark, backgroundColor: Colors.infoLight },
  rampTagP2P: { color: Colors.warningDark, backgroundColor: Colors.warningLight },
  rowPayBy: { ...typeScale.labelSemiBoldXSmall, color: Colors.warningDark, marginTop: 2 },
  rowDate: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: 2 },
  rowSide: { alignItems: 'flex-end', gap: Spacing.Tiny4 },
  rowAmount: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  footer: { marginVertical: Spacing.Regular16 },
})

export default TuCOPRampOrdersScreen
