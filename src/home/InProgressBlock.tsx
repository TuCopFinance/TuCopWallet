import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { formatFiatAmount, getNumberFormatSettings } from 'src/utils/numberFormat'
import { hideWalletBalancesSelector } from 'src/app/selectors'
import Touchable from 'src/components/Touchable'
import { InProgressItem, InProgressKind } from 'src/home/useInProgressItems'
import Bank from 'src/icons/Bank'
import Recharge from 'src/icons/tab-home/Recharge'
import Send from 'src/icons/tab-home/Send'
import SwapIcon from 'src/icons/tab-home/Swap'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { OrderStatusChip } from 'src/tucopramp/OrderStatusChip'

const MAX_ROWS = 3

function KindIcon({ kind }: { kind: InProgressKind }) {
  switch (kind) {
    case 'deposit':
    case 'p2pRecharge':
      return <Recharge size={22} />
    case 'directWithdraw':
    case 'p2pWithdraw':
      return <Bank />
    case 'swapFinish':
      return <SwapIcon size={22} />
    default:
      return <Send size={22} />
  }
}

export function formatInProgressAmount(item: InProgressItem, hidden: boolean): string | null {
  if (!item.amount) return null
  if (hidden) return null
  const symbol = item.currency === 'USD' ? LocalCurrencySymbol.USD : LocalCurrencySymbol.COP
  return `${item.outgoing ? '-' : ''}${symbol}${formatFiatAmount(item.amount, symbol)}`
}

/**
 * "En curso": what the user started and has not finished. Hidden when empty. Shows up to
 * three rows; more than that adds a row to Movimientos.
 */
export default function InProgressBlock({
  items,
  showSeeAll = true,
  testID = 'InProgressBlock',
}: {
  items: InProgressItem[]
  showSeeAll?: boolean
  testID?: string
}) {
  const { t } = useTranslation()
  const hidden = useSelector(hideWalletBalancesSelector)
  if (items.length === 0) return null

  const visible = showSeeAll ? items.slice(0, MAX_ROWS) : items
  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.pill}>
        <OrderStatusChip tone="warning" label={t('inProgress.pill')} />
      </View>
      {visible.map((item) => {
        const amount = formatInProgressAmount(item, hidden)
        const a11yAmount = hidden && item.amount ? t('tabHome.balanceHiddenA11y') : (amount ?? '')
        return (
          <Touchable
            key={item.key}
            onPress={item.onPress}
            style={styles.row}
            testID={`${testID}/${item.kind}`}
            accessibilityRole="button"
            accessibilityLabel={[item.title, item.status, a11yAmount].filter(Boolean).join(', ')}
          >
            <>
              <View style={styles.icon}>
                <KindIcon kind={item.kind} />
              </View>
              <View style={styles.texts}>
                <Text style={styles.title} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={styles.status} numberOfLines={1}>
                  {item.status}
                </Text>
              </View>
              {item.amount && (
                <Text style={styles.amount} numberOfLines={1}>
                  {hidden ? `XX${getNumberFormatSettings().decimalSeparator}XX` : amount}
                </Text>
              )}
            </>
          </Touchable>
        )
      })}
      {showSeeAll && items.length > MAX_ROWS && (
        <Touchable
          onPress={() => navigate(Screens.TabActivity)}
          style={styles.seeAll}
          testID={`${testID}/SeeAll`}
          accessibilityRole="button"
        >
          <Text style={styles.seeAllText}>{t('inProgress.seeAll')}</Text>
        </Touchable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.gray1,
    borderRadius: Spacing.Small12,
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  pill: {
    flexDirection: 'row',
  },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Colors.primary10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  texts: {
    flex: 1,
  },
  title: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  status: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  amount: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  seeAll: {
    minHeight: 44,
    justifyContent: 'center',
  },
  seeAllText: {
    ...typeScale.labelMedium,
    color: Colors.primary,
  },
})
