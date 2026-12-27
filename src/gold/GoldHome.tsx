import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import i18n from 'src/i18n'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { GoldEvents } from 'src/analytics/Events'
import { hideWalletBalancesSelector } from 'src/app/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Card from 'src/components/Card'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import { SettingsItemTextValue } from 'src/components/SettingsItem'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import StateCard from 'src/components/StateCard'
import { MIN_COPM_AMOUNT } from 'src/gold/consts'
import GoldIconSelector from 'src/gold/GoldIconSelector'
import {
  goldPrice24hChangeSelector,
  goldPriceFetchStatusSelector,
  goldPriceIsDegradedSelector,
  goldPriceIsFallbackSelector,
  goldPriceUsdSelector,
} from 'src/gold/selectors'
import { fetchGoldPrice, toggleGoldIconVariant } from 'src/gold/slice'
import { ouncesLabel } from 'src/gold/ounces'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { useMoneyFormat } from 'src/home/useMoneyFormat'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { headerWithBackButton } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { useFeatureGate } from 'src/statsig/hooks'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { localAmountLabel } from 'src/swap/exchangeFormat'
import SwapFeedItem from 'src/transactions/feed/SwapFeedItem'
import { transactionsSelector } from 'src/transactions/selectors'
import { TokenExchange, TokenTransactionTypeV2 } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'

type Props = NativeStackScreenProps<StackParamList, Screens.GoldHome>

const MAX_MOVEMENTS = 5
const HIDDEN = '••••••'

// Oro (s5-02 family): your gold, today's price, last gold movements, and
// Comprar / Vender.
export default function GoldHome(_props: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const insets = useSafeAreaInsets()

  const goldPriceUsd = useSelector(goldPriceUsdSelector)
  const goldPrice24hChange = useSelector(goldPrice24hChangeSelector)
  const priceFetchStatus = useSelector(goldPriceFetchStatusSelector)
  const priceIsDegraded = useSelector(goldPriceIsDegradedSelector)
  const priceIsFallback = useSelector(goldPriceIsFallbackSelector)
  const hideBalances = useSelector(hideWalletBalancesSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const money = useMoneyFormat()
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const transactions = useSelector(transactionsSelector)
  const canBuy = useFeatureGate(StatsigFeatureGates.SHOW_GOLD)
  const { balance, refetch, loading: balanceLoading } = useXaut0Balance()
  const [refreshing, setRefreshing] = React.useState(false)
  const [balanceLoaded, setBalanceLoaded] = React.useState(!balanceLoading)

  useEffect(() => {
    AppAnalytics.track(GoldEvents.gold_home_view)
    dispatch(fetchGoldPrice())
  }, [dispatch])

  useEffect(() => {
    if (!balanceLoading) setBalanceLoaded(true)
  }, [balanceLoading])

  const onRefresh = async () => {
    setRefreshing(true)
    dispatch(fetchGoldPrice())
    await refetch()
    setRefreshing(false)
  }

  const localPrice = useMemo(() => {
    if (!goldPriceUsd || !usdToLocalRate) return null
    return new BigNumber(goldPriceUsd).multipliedBy(usdToLocalRate)
  }, [goldPriceUsd, usdToLocalRate])

  const movements = useMemo(
    () =>
      transactions
        .filter(
          (tx): tx is TokenExchange =>
            (tx.type === TokenTransactionTypeV2.SwapTransaction ||
              tx.type === TokenTransactionTypeV2.Exchange ||
              tx.type === TokenTransactionTypeV2.CrossChainSwapTransaction) &&
            (tx.inAmount.tokenId === networkConfig.xaut0TokenId ||
              tx.outAmount.tokenId === networkConfig.xaut0TokenId)
        )
        .slice(0, MAX_MOVEMENTS),
    [transactions]
  )

  const isLoading = !balanceLoaded || (priceFetchStatus === 'loading' && !goldPriceUsd)
  const noPrice = !isLoading && !localPrice && (priceFetchStatus === 'error' || priceIsFallback)
  const isEmpty = !isLoading && balance.isZero()

  const onPressBuy = () => {
    AppAnalytics.track(GoldEvents.gold_buy_press)
    navigate(Screens.GoldBuyPayWith)
  }
  const onPressSell = () => {
    AppAnalytics.track(GoldEvents.gold_sell_press)
    navigate(Screens.GoldSellEnterAmount)
  }

  const changeText =
    goldPrice24hChange === null || goldPrice24hChange === undefined
      ? null
      : `${goldPrice24hChange >= 0 ? '+' : ''}${new BigNumber(goldPrice24hChange).toFormat(1)}%`

  const priceCard = (
    <Card rounded style={styles.card} testID="GoldHome/PriceCard">
      <Text style={styles.cardLabel}>
        {isLoading ? t('goldFlow.home.priceLabel') : t('goldFlow.home.pricePerOunce')}
      </Text>
      {isLoading ? (
        <SkeletonPlaceholder>
          <View style={styles.skeletonPrice} />
        </SkeletonPlaceholder>
      ) : (
        <View style={styles.priceRow}>
          <Text style={styles.price} testID="GoldHome/Price">
            {localPrice ? localAmountLabel(localCurrencySymbol, localPrice) : '--'}
          </Text>
          {!!changeText && !!localPrice && (
            <View style={[styles.pill, goldPrice24hChange! >= 0 ? styles.pillUp : styles.pillDown]}>
              <Text
                style={[
                  styles.pillText,
                  { color: goldPrice24hChange! >= 0 ? Colors.successDark : Colors.errorDark },
                ]}
              >
                {t('goldFlow.home.changeToday', { change: changeText })}
              </Text>
            </View>
          )}
          {(priceIsDegraded || priceIsFallback) && !!localPrice && (
            <Text style={styles.stale} testID="GoldHome/StalePrice">
              {t('goldFlow.stalePriceBadge')}
            </Text>
          )}
        </View>
      )}
    </Card>
  )

  const valueText = hideBalances ? HIDDEN : money.local(balance.multipliedBy(localPrice ?? 0))

  const holdingsCard = (
    <Card rounded style={styles.card} testID="GoldHome/HoldingsCard">
      <Pressable onPress={() => dispatch(toggleGoldIconVariant())} style={styles.holdingsHeader}>
        <GoldIconSelector size={24} />
        <Text style={styles.cardLabel}>{t('goldFlow.home.yourGold')}</Text>
      </Pressable>
      {isLoading ? (
        <SkeletonPlaceholder>
          <View>
            <View style={styles.skeletonValue} />
            <View style={styles.skeletonOunces} />
          </View>
        </SkeletonPlaceholder>
      ) : noPrice || !localPrice ? (
        <>
          <Text
            style={styles.value}
            adjustsFontSizeToFit
            numberOfLines={1}
            testID="GoldHome/OuncesOnly"
          >
            {hideBalances ? HIDDEN : t('goldFlow.home.ounces', { amount: ouncesLabel(balance) })}
          </Text>
          <Text style={styles.sub}>{t('goldFlow.home.valueUnavailable')}</Text>
        </>
      ) : (
        <>
          <Text
            style={[styles.value, fitValue(valueText)]}
            adjustsFontSizeToFit
            numberOfLines={1}
            testID="GoldHome/Value"
          >
            {valueText}
          </Text>
          <Text style={styles.sub} testID="GoldHome/Ounces">
            {hideBalances ? HIDDEN : t('goldFlow.home.ounces', { amount: ouncesLabel(balance) })}
          </Text>
        </>
      )}
    </Card>
  )

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              onRefresh().catch(() => setRefreshing(false))
            }}
            tintColor={Colors.primary}
          />
        }
      >
        {isEmpty ? (
          <>
            {priceCard}
            <StateCard
              variant="info"
              icon={<GoldIconSelector size={40} />}
              title={t('goldFlow.home.emptyTitle')}
              subtitle={
                canBuy
                  ? t('goldFlow.home.emptyBody', {
                      amount: localAmountLabel(localCurrencySymbol, MIN_COPM_AMOUNT),
                    })
                  : t('goldFlow.home.buyOffBody')
              }
              testID="GoldHome/Empty"
            />
          </>
        ) : (
          <>
            {holdingsCard}
            {priceCard}
          </>
        )}

        {isLoading && (
          <View style={styles.loadingLine} accessibilityLiveRegion="polite">
            <ActivityIndicator size="small" color={Colors.primary} />
            <Text style={styles.sub}>{t('goldFlow.home.loading')}</Text>
          </View>
        )}

        {!isEmpty && !isLoading && movements.length > 0 && (
          <View testID="GoldHome/Movements">
            <Text style={styles.sectionTitle}>{t('goldFlow.home.movements')}</Text>
            {movements.map((tx) => (
              <SwapFeedItem key={tx.transactionHash} transaction={tx} />
            ))}
          </View>
        )}

        <SettingsItemTextValue
          title={t('goldFlow.home.priceAlerts')}
          value={t('rampProviders.comingSoon')}
          testID="GoldHome/PriceAlerts"
          borderless
        />
        <SettingsItemTextValue
          title={t('goldFlow.home.whatIsGold')}
          showChevron
          onPress={() => navigate(Screens.GoldInfoScreen, { origin: 'goldHome' })}
          testID="GoldHome/WhatIsGold"
          borderless
        />
      </ScrollView>

      {noPrice && (
        <View style={styles.notice}>
          <InLineNotification
            variant={NotificationVariant.Error}
            title={t('goldFlow.home.noPriceTitle')}
            description={
              canBuy ? t('goldFlow.home.noPriceBody') : t('goldFlow.home.noPriceSellBody')
            }
            ctaLabel={t('swapFlow.retry')}
            onPressCta={() => dispatch(fetchGoldPrice())}
            testID="GoldHome/NoPrice"
          />
        </View>
      )}

      {(canBuy || !balance.isZero()) && (
        <View
          style={[styles.buttons, { paddingBottom: Math.max(insets.bottom, Spacing.Regular16) }]}
        >
          <View style={styles.button}>
            <Button
              onPress={onPressSell}
              text={t('goldFlow.home.sell')}
              type={canBuy ? BtnTypes.SECONDARY : BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              disabled={isLoading || balance.isZero()}
              testID="GoldHome/SellButton"
            />
          </View>
          {canBuy && (
            <View style={styles.button}>
              <Button
                onPress={onPressBuy}
                text={t('goldFlow.home.buy')}
                size={BtnSizes.FULL}
                disabled={isLoading || noPrice || priceIsFallback}
                testID="GoldHome/BuyButton"
              />
            </View>
          )}
        </View>
      )}
    </View>
  )
}

GoldHome.navigationOptions = () => ({
  ...headerWithBackButton,
  headerTitle: i18n.t('goldFlow.gold') ?? '',
})

// Long peso values shrink instead of being cut on narrow phones (320 pt): the
// title size fits about 9 characters across the card there.
const VALUE_FIT_CHARS = 9
function fitValue(text: string) {
  if (text.length <= VALUE_FIT_CHARS) return undefined
  const scale = VALUE_FIT_CHARS / text.length
  return {
    fontSize: Math.round(typeScale.titleLarge.fontSize * scale),
    lineHeight: Math.round(typeScale.titleLarge.lineHeight * scale),
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    flexGrow: 1,
    padding: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
  card: {
    gap: Spacing.Tiny4,
  },
  holdingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  cardLabel: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.gray4,
  },
  value: {
    ...typeScale.titleLarge,
    color: Colors.black,
  },
  sub: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.Smallest8,
  },
  price: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  pill: {
    borderRadius: 100,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
  },
  pillUp: {
    backgroundColor: Colors.successLight,
  },
  pillDown: {
    backgroundColor: Colors.errorLight,
  },
  pillText: {
    ...typeScale.labelXSmall,
  },
  stale: {
    ...typeScale.bodyXSmall,
    color: Colors.warningDark,
  },
  skeletonPrice: {
    width: 160,
    height: 24,
    borderRadius: 4,
  },
  skeletonValue: {
    width: 180,
    height: 32,
    borderRadius: 4,
  },
  skeletonOunces: {
    width: 120,
    height: 16,
    borderRadius: 4,
    marginTop: Spacing.Tiny4,
  },
  loadingLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  sectionTitle: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  notice: {
    paddingHorizontal: Spacing.Regular16,
    paddingBottom: Spacing.Smallest8,
  },
  buttons: {
    flexDirection: 'row',
    gap: Spacing.Smallest8,
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    borderTopWidth: 1,
    borderTopColor: Colors.gray2,
  },
  button: {
    flex: 1,
  },
})
