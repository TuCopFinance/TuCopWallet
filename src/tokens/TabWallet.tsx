import BigNumber from 'bignumber.js'
import React, { useMemo, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { hideWalletBalancesSelector } from 'src/app/selectors'
import BalanceCard from 'src/components/BalanceCard'
import OfflineBar from 'src/components/OfflineBar'
import SectionHead from 'src/components/SectionHead'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import TextButton from 'src/components/TextButton'
import Touchable from 'src/components/Touchable'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import GoldIconSelector from 'src/gold/GoldIconSelector'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { refreshAllBalances } from 'src/home/actions'
import HeaderQuickActions from 'src/home/HeaderQuickActions'
import { FlatCard } from 'src/home/TabHome'
import {
  SUPPORTED_INVESTMENT_APP_IDS,
  useHomeTotalLocalBalance,
} from 'src/home/useHomeTotalLocalBalance'
import i18n from 'src/i18n'
import Grow from 'src/icons/tab-home/Grow'
import DollarsIcon from 'src/icons/tokens/DollarsIcon'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getPositionBalanceLocal } from 'src/positions/getPositionBalanceUsd'
import { positionsByBalanceUsdSelector } from 'src/positions/selectors'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import { DOLLAR_TOKEN_IDS } from 'src/tokens/dollarGroup'
import { useCOPm, useDollarUsdBalance } from 'src/tokens/hooks'
import { COPmFirstTokensListSelector } from 'src/tokens/selectors'
import { TokenBalanceItem } from 'src/tokens/TokenBalanceItem'
import { getSupportedNetworkIdsForTokenBalances } from 'src/tokens/utils'
import networkConfig from 'src/web3/networkConfig'
import { formatFiatBalance } from 'src/utils/numberFormat'

const MASK = '••••••'

function MoneyRow({
  icon,
  title,
  amount,
  converted,
  hidden,
  onPress,
  testID,
}: {
  icon: React.ReactNode
  title: string
  amount: string
  converted: string
  hidden: boolean
  onPress: () => void
  testID: string
}) {
  const { t } = useTranslation()
  return (
    <Touchable
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={
        hidden
          ? `${title}, ${t('tabHome.balanceHiddenA11y')}`
          : `${title}, ${amount}, ≈ ${converted}`
      }
    >
      <View style={styles.row}>
        {icon}
        <View style={styles.rowText}>
          <Text style={styles.rowTitle}>{title}</Text>
          <View style={styles.rowAmounts}>
            <Text style={styles.rowAmount} testID={`${testID}/Amount`}>
              {hidden ? MASK : amount}
            </Text>
            {!hidden && <Text style={styles.rowConverted}>≈ {converted}</Text>}
          </View>
        </View>
      </View>
    </Touchable>
  )
}

function TabWallet() {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [refreshing, setRefreshing] = React.useState(false)
  const [showMoreCoins, setShowMoreCoins] = useState(false)

  const onRefresh = React.useCallback(() => {
    setRefreshing(true)
    dispatch(refreshAllBalances())
    setRefreshing(false)
  }, [])

  const hideWalletBalances = useSelector(hideWalletBalancesSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol) ?? ''
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)

  const supportedNetworkIds = getSupportedNetworkIdsForTokenBalances()
  const allTokens = useSelector((state) => COPmFirstTokensListSelector(state, supportedNetworkIds))
  const copmToken = useCOPm()

  // Pesos and Dolares have their own rows; Oro is under investments.
  const otherTokens = useMemo(
    () =>
      allTokens.filter(
        (token) =>
          token.tokenId !== networkConfig.xaut0TokenId &&
          token.tokenId !== networkConfig.copmTokenId &&
          !DOLLAR_TOKEN_IDS.has(token.tokenId)
      ),
    [allTokens]
  )

  const pesos = copmToken ? copmToken.balance : new BigNumber(0)
  const pesosUsd = usdToLocalRate ? pesos.dividedBy(usdToLocalRate) : null
  const dollarsUsd = useDollarUsdBalance()
  const dollarsLocal = usdToLocalRate ? dollarsUsd.multipliedBy(usdToLocalRate) : null

  const { balance: goldBalance } = useXaut0Balance()
  const totalLocal = useHomeTotalLocalBalance()

  const allPositions = useSelector(positionsByBalanceUsdSelector)
  const otherInvestmentsLocalValue = useMemo(
    () =>
      allPositions
        .filter((p) => SUPPORTED_INVESTMENT_APP_IDS.has(p.appId))
        .reduce((sum, p) => sum.plus(getPositionBalanceLocal(p, usdToLocalRate)), new BigNumber(0)),
    [allPositions, usdToLocalRate]
  )

  const local = (value: BigNumber | null) =>
    value
      ? `${localCurrencySymbol}${formatFiatBalance(value, localCurrencySymbol)}`
      : `${localCurrencySymbol}--`
  const usd = (value: BigNumber | null) => (value ? `US$${formatFiatBalance(value)}` : 'US$--')

  const openToken = (tokenId: string) => navigate(Screens.TokenDetails, { tokenId })

  return (
    <View style={styles.container} testID="TabWallet">
      <OfflineBar testID="TabWallet" />
      <View style={styles.balanceCardWrapper}>
        <BalanceCard testID="TabWallet/BalanceCard" />
        <View style={styles.quickActions}>
          <HeaderQuickActions />
        </View>
      </View>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.contentContainer}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.primary}
          />
        }
      >
        <View style={styles.total} testID="TabWallet/Total" accessibilityLiveRegion="polite">
          <Text style={styles.totalLabel}>{t('walletTab.totalLabel')}</Text>
          {totalLocal === null ? (
            <>
              <SkeletonPlaceholder>
                <View style={styles.totalSkeleton} />
              </SkeletonPlaceholder>
              <Text style={styles.totalHelper}>{t('walletTab.checkingBalance')}</Text>
            </>
          ) : totalLocal.isZero() ? (
            <Text style={styles.totalAmount} testID="TabWallet/Total/Empty">
              {t('walletTab.noMoneyYet')}
            </Text>
          ) : (
            <>
              <Text style={styles.totalAmount} testID="TabWallet/Total/Amount">
                {hideWalletBalances ? MASK : `≈ ${local(totalLocal)}`}
              </Text>
              <Text style={styles.totalHelper}>{t('walletTab.totalHelper')}</Text>
            </>
          )}
        </View>

        <SectionHead text={t('assets.yourMoney')} style={styles.sectionHead} />
        <MoneyRow
          icon={
            copmToken ? (
              <TokenIcon token={copmToken} size={IconSize.MEDIUM} />
            ) : (
              <View style={styles.iconPlaceholder} />
            )
          }
          title={t('assets.pesos')}
          amount={local(pesos)}
          converted={usd(pesosUsd)}
          hidden={hideWalletBalances}
          onPress={() => copmToken && openToken(copmToken.tokenId)}
          testID="PesosBalanceItem"
        />
        <MoneyRow
          icon={<DollarsIcon size={32} />}
          title={t('assets.dollars')}
          amount={usd(dollarsUsd)}
          converted={local(dollarsLocal)}
          hidden={hideWalletBalances}
          onPress={() => openToken(DOLARES_VIRTUAL_TOKEN_ID)}
          testID="DollarsBalanceItem"
        />
        {otherTokens.length > 0 &&
          (showMoreCoins ? (
            otherTokens.map((token) => (
              <TokenBalanceItem
                token={token}
                key={token.tokenId}
                onPress={() => navigate(Screens.TokenDetails, { tokenId: token.tokenId })}
                hideBalances={hideWalletBalances}
              />
            ))
          ) : (
            <TextButton
              containerStyle={styles.seeMore}
              onPress={() => setShowMoreCoins(true)}
              testID="TabWallet/SeeMoreCoins"
            >
              {t('walletTab.seeMoreCoins')}
            </TextButton>
          ))}

        <SectionHead text={t('assets.yourInvestments')} style={styles.sectionHeadDivided} />
        <Touchable onPress={() => navigate(Screens.GoldHome)} testID="GoldBalanceItem">
          <View style={styles.row}>
            <GoldIconSelector size={32} />
            <View style={styles.rowText}>
              <View>
                <Text style={styles.rowTitle}>{t('assets.gold')}</Text>
                <TextButton
                  style={styles.inlineLink}
                  onPress={() => navigate(Screens.GoldInfoScreen)}
                  testID="TabWallet/GoldHowItWorks"
                >
                  {t('walletTab.goldHowItWorks')}
                </TextButton>
              </View>
              <Text style={styles.rowAmount} testID="GoldBalanceItem/Amount">
                {hideWalletBalances
                  ? MASK
                  : `${goldBalance.toFormat(6, BigNumber.ROUND_DOWN)} ${t('tabHome.goldOunces').toLowerCase()}`}
              </Text>
            </View>
          </View>
        </Touchable>
        <Touchable onPress={() => navigate(Screens.EarnHome)} testID="OtherInvestmentsItem">
          <View style={styles.row}>
            <Grow size={32} />
            <View style={styles.rowText}>
              <View>
                <Text style={styles.rowTitle}>{t('walletTab.investmentsRow')}</Text>
                <Text style={styles.rowConverted}>{t('walletTab.investmentsSubtitle')}</Text>
              </View>
              {otherInvestmentsLocalValue.gt(0) ? (
                <Text style={styles.rowAmount} testID="OtherInvestmentsItem/Amount">
                  {hideWalletBalances ? MASK : local(otherInvestmentsLocalValue)}
                </Text>
              ) : (
                <Text style={styles.link}>{t('walletTab.seeOptions')}</Text>
              )}
            </View>
          </View>
        </Touchable>

        {otherInvestmentsLocalValue.isZero() && (
          <View style={styles.earnCard}>
            <FlatCard
              type="scrollmenu"
              testID="FlatCard/Earn"
              onPress={() => navigate(Screens.EarnHome)}
            >
              <View style={styles.earnRow}>
                <Grow size={25} />
                <Text style={styles.ctaText}>
                  <Trans
                    i18n={i18n}
                    i18nKey="tabHome.earn"
                    components={[<Text key={0} style={{ fontWeight: '700' }} />]}
                  />
                </Text>
              </View>
            </FlatCard>
          </View>
        )}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  balanceCardWrapper: {
    paddingHorizontal: Spacing.Regular16,
  },
  quickActions: {
    marginTop: Spacing.Thick24,
  },
  scroll: {
    flex: 1,
  },
  contentContainer: {
    paddingTop: Spacing.Thick24,
    paddingBottom: Spacing.Large32,
  },
  total: {
    paddingHorizontal: Spacing.Regular16,
    marginBottom: Spacing.Regular16,
    gap: Spacing.Tiny4,
  },
  totalLabel: {
    ...typeScale.labelSmall,
    color: Colors.gray4,
  },
  totalAmount: {
    ...typeScale.titleLarge,
    color: Colors.black,
  },
  totalHelper: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  totalSkeleton: {
    width: 180,
    height: 32,
    borderRadius: 8,
  },
  sectionHead: {
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: 0,
    marginBottom: Spacing.Smallest8,
  },
  sectionHeadDivided: {
    marginTop: Spacing.Regular16,
    marginBottom: Spacing.Smallest8,
    marginHorizontal: Spacing.Regular16,
    paddingHorizontal: 0,
    paddingVertical: 0,
    paddingTop: Spacing.Regular16,
    borderTopWidth: 1,
    borderTopColor: Colors.gray2,
  },
  row: {
    minHeight: 56,
    marginHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Smallest8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
  },
  rowText: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rowTitle: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  rowAmounts: {
    alignItems: 'flex-end',
  },
  rowAmount: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  rowConverted: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  iconPlaceholder: {
    width: 32,
    height: 32,
  },
  seeMore: {
    marginHorizontal: Spacing.Regular16,
    marginVertical: Spacing.Smallest8,
  },
  inlineLink: {
    ...typeScale.bodyXSmall,
  },
  link: {
    ...typeScale.labelSmall,
    color: Colors.primary,
  },
  earnCard: {
    marginHorizontal: Spacing.Regular16,
    marginTop: Spacing.Regular16,
  },
  earnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.Smallest8,
    paddingVertical: Spacing.Smallest8,
  },
  ctaText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.gray6,
  },
})

export default TabWallet
