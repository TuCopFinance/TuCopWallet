import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React from 'react'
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
import { pesosLabel } from 'src/bridgeramp/display'
import Screen from 'src/components/Screen'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { errorMessageKey } from 'src/tucopramp/errorCopy'
import { OrderStatusChip } from 'src/tucopramp/OrderStatusChip'
import { describeOrderStatus } from 'src/tucopramp/orderStatus'
import { OrderSummary } from 'src/tucopramp/types'
import { useP2POrderList } from 'src/tucopramp/useP2POrders'

type Props = NativeStackScreenProps<StackParamList, Screens.TuCOPRampOrdersScreen>

// Every TuCOP Ramp P2P order this wallet manages, withdrawals and deposits
// together. A row opens the order's detail, where its state, receipts and
// cancel live.
function TuCOPRampOrdersScreen(_props: Props) {
  const { t } = useTranslation()
  const list = useP2POrderList()

  if (list.status === 'loading' && list.orders.length === 0) {
    return (
      <Screen edges={['bottom']} padding="Thick24" contentContainerStyle={styles.centered}>
        <ActivityIndicator size="large" color={Colors.primary} testID="p2p-orders-loading" />
      </Screen>
    )
  }

  if (list.status === 'error' && list.orders.length === 0) {
    return (
      <Screen edges={['bottom']} padding="Thick24" contentContainerStyle={styles.centered}>
        <Text style={styles.errorText} testID="p2p-orders-error">
          {t(errorMessageKey(list.errorCode), { defaultValue: t('tucopramp.errors.unknown') })}
        </Text>
        <Button
          text={t('tucopramp.retryCta')}
          onPress={list.refresh}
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
        data={list.orders}
        keyExtractor={(order) => order.id}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={styles.title}>{t('p2pOrders.title')}</Text>
            <Text style={styles.subtitle}>{t('p2pOrders.subtitle')}</Text>
          </View>
        }
        ListEmptyComponent={
          <Text style={styles.empty} testID="p2p-orders-empty">
            {t('p2pOrders.empty')}
          </Text>
        }
        renderItem={({ item }) => <OrderRow order={item} />}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        refreshControl={
          <RefreshControl
            refreshing={list.status === 'loading'}
            onRefresh={list.refresh}
            tintColor={Colors.primary}
          />
        }
        onEndReached={list.loadMore}
        onEndReachedThreshold={0.4}
        ListFooterComponent={
          list.loadingMore ? (
            <ActivityIndicator style={styles.footer} color={Colors.primary} />
          ) : null
        }
        testID="p2p-orders-list"
      />
    </Screen>
  )
}

function OrderRow({ order }: { order: OrderSummary }) {
  const { t } = useTranslation()
  const view = describeOrderStatus(order.order_type, order.status)
  const created = new Date(order.created_at)
  return (
    <TouchableOpacity
      style={styles.row}
      onPress={() => navigate(Screens.TuCOPRampOrderDetailScreen, { orderId: order.id })}
      testID={`p2p-order-${order.id}`}
    >
      <View style={styles.rowMain}>
        <Text style={styles.rowTitle}>{t(`p2pOrders.type.${order.order_type}`)}</Text>
        <Text style={styles.rowDate}>
          {t('p2pOrders.createdAt', {
            date: created.toLocaleDateString(),
            time: created.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          })}
        </Text>
      </View>
      <View style={styles.rowSide}>
        <Text style={styles.rowAmount}>{pesosLabel(t, order.gross_amount_cop)}</Text>
        <OrderStatusChip tone={view.tone} label={t(view.key, { status: order.status })} />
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
  header: { marginBottom: Spacing.Regular16 },
  title: { ...typeScale.titleMedium, color: Colors.black, marginBottom: Spacing.Smallest8 },
  subtitle: { ...typeScale.bodyMedium, color: Colors.gray4 },
  empty: { ...typeScale.bodyMedium, color: Colors.gray4, marginTop: Spacing.Thick24 },
  errorText: { ...typeScale.bodyMedium, color: Colors.black, textAlign: 'center' },
  separator: { height: 1, backgroundColor: Colors.gray2 },
  row: { flexDirection: 'row', paddingVertical: Spacing.Regular16, alignItems: 'center' },
  rowMain: { flex: 1 },
  rowTitle: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  rowDate: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: 2 },
  rowSide: { alignItems: 'flex-end', gap: Spacing.Tiny4 },
  rowAmount: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  footer: { marginVertical: Spacing.Regular16 },
})

export default TuCOPRampOrdersScreen
