import BigNumber from 'bignumber.js'
import React, { useMemo } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Shadow } from 'react-native-shadow-2'
import { hideWalletBalancesSelector } from 'src/app/selectors'
import BalanceCard from 'src/components/BalanceCard'
import SectionHead from 'src/components/SectionHead'
import Touchable from 'src/components/Touchable'
import GoldIconSelector from 'src/gold/GoldIconSelector'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { refreshAllBalances } from 'src/home/actions'
import HeaderQuickActions from 'src/home/HeaderQuickActions'
import { FlatCard } from 'src/home/TabHome'
import i18n from 'src/i18n'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getPositionBalanceLocal } from 'src/positions/getPositionBalanceUsd'
import { positionsByBalanceUsdSelector } from 'src/positions/selectors'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import {
  useDollarBalance,
  useDollarUsdBalance,
  useTotalBalanceWithInvestments,
} from 'src/tokens/hooks'
import { COPmFirstTokensListSelector } from 'src/tokens/selectors'
import { TokenBalanceItem } from 'src/tokens/TokenBalanceItem'
import { DOLLAR_TOKEN_IDS } from 'src/tokens/dollarGroup'
import { getSupportedNetworkIdsForTokenBalances } from 'src/tokens/utils'
import Logger from 'src/utils/Logger'
import Grow from 'src/icons/tab-home/Grow'
import DollarsIcon from 'src/icons/tokens/DollarsIcon'
import networkConfig from 'src/web3/networkConfig'

function TabWallet() {
  const dispatch = useDispatch()
  const [refreshing, setRefreshing] = React.useState(false)

  const onRefresh = React.useCallback(() => {
    setRefreshing(true)
    dispatch(refreshAllBalances())
    setRefreshing(false)
  }, [])

  const hideWalletBalances = useSelector(hideWalletBalancesSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const { t } = useTranslation()

  const supportedNetworkIds = getSupportedNetworkIdsForTokenBalances()
  const allTokens = useSelector((state) => COPmFirstTokensListSelector(state, supportedNetworkIds))

  // Filter out XAUt0 (shown in Investments section) and individual dollar
  // stablecoins (USDT/USDC/USDm/USAT) — those collapse into a single
  // "Dolares" row below showing the aggregate, matching the BalanceCard.
  const regularTokens = useMemo(() => {
    return allTokens.filter(
      (token) =>
        token.tokenId !== networkConfig.xaut0TokenId && !DOLLAR_TOKEN_IDS.has(token.tokenId)
    )
  }, [allTokens])

  const dollarLocalValue = useDollarBalance()
  const dollarUsdValue = useDollarUsdBalance()

  // Get gold balance directly from blockchain
  const { balance: goldBalance } = useXaut0Balance()

  // Gold local value still needed for the Tus inversiones section below
  const { goldLocalValue } = useTotalBalanceWithInvestments(goldBalance)

  // Sum of external investments (Neeru + Allbridge) shown as a single
  // aggregated row below Gold. Only the protocols TuCop actually integrates.
  // COPm-denominated positions (Neeru) render 1:1; non-COPm (Allbridge etc)
  // convert through priceUsd * usdToLocalRate inside getPositionBalanceLocal.
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const allPositions = useSelector(positionsByBalanceUsdSelector)
  const otherInvestmentsLocalValue = useMemo(() => {
    const supportedApps = new Set(['allbridge', 'neeru-vaults'])
    return allPositions
      .filter((p) => supportedApps.has(p.appId))
      .reduce((sum, p) => sum.plus(getPositionBalanceLocal(p, usdToLocalRate)), new BigNumber(0))
  }, [allPositions, usdToLocalRate])

  Logger.info('TOKEN', allTokens)
  Logger.info('supportedNetworkIds', supportedNetworkIds)

  function onPressEarn() {
    navigate(Screens.EarnHome)
  }

  return (
    <View style={styles.container} testID="TabWallet">
      <View style={styles.balanceCardWrapper}>
        <BalanceCard testID="TabWallet/BalanceCard" />
        <View style={styles.quickActions}>
          <HeaderQuickActions />
        </View>
      </View>
      <View style={{ flex: 1, justifyContent: 'space-between', marginBottom: 28 }}>
        <ScrollView
          contentContainerStyle={[styles.contentContainerStyle, { flexGrow: 1 }]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={Colors.primary}
            />
          }
          style={{ flex: 1 }}
        >
          <View style={styles.shadowContainer}>
            <Shadow
              style={[styles.shadow, { justifyContent: 'space-between' }]}
              distance={10}
              offset={[0, 0]}
              startColor="rgba(190, 201, 255, 0.28)"
            >
              <View>
                {/* Money Section - Pesos & Dollars */}
                <SectionHead text={t('assets.yourMoney')} style={styles.sectionHeaderFirst} />
                {regularTokens.map((token, index) => (
                  <TokenBalanceItem
                    token={token}
                    key={index}
                    onPress={() => {
                      navigate(Screens.TokenDetails, { tokenId: token.tokenId })
                    }}
                    hideBalances={hideWalletBalances}
                  />
                ))}

                {dollarLocalValue.gt(0) && (
                  <View style={styles.goldItem} testID="DollarsBalanceItem">
                    <DollarsIcon size={32} />
                    <View style={styles.goldTextContainer}>
                      <View>
                        <Text style={styles.goldLabel}>{t('assets.dollars')}</Text>
                      </View>
                      <View style={styles.goldBalanceContainer}>
                        {!hideWalletBalances ? (
                          <>
                            <Text style={styles.goldBalance}>
                              {dollarUsdValue.toFormat(2)} {t('assets.dollars')}
                            </Text>
                            <Text style={styles.goldLocalValue}>
                              {localCurrencySymbol}
                              {dollarLocalValue.toFormat(2)}
                            </Text>
                          </>
                        ) : (
                          <Text style={styles.goldBalance}>••••••</Text>
                        )}
                      </View>
                    </View>
                  </View>
                )}

                {/* Investments Section - Gold */}
                <SectionHead text={t('assets.yourInvestments')} style={styles.sectionHeader} />
                <Touchable onPress={() => navigate(Screens.GoldHome)} testID="GoldBalanceItem">
                  <View style={styles.goldItem}>
                    <GoldIconSelector size={32} />
                    <View style={styles.goldTextContainer}>
                      <View>
                        <Text style={styles.goldLabel}>{t('assets.gold')}</Text>
                      </View>
                      <View style={styles.goldBalanceContainer}>
                        {!hideWalletBalances ? (
                          <>
                            <Text style={styles.goldBalance}>{goldBalance.toFormat(6)} Oro</Text>
                            {goldLocalValue && (
                              <Text style={styles.goldLocalValue}>
                                {localCurrencySymbol}
                                {goldLocalValue.toFormat(2)}
                              </Text>
                            )}
                          </>
                        ) : (
                          <Text style={styles.goldBalance}>••••••</Text>
                        )}
                      </View>
                    </View>
                  </View>
                </Touchable>

                {/* Other investments: single aggregated row summing all
                    external protocol positions (Neeru + Allbridge + Aave).
                    Only rendered when the user has at least one position. */}
                {otherInvestmentsLocalValue.gt(0) && (
                  <Touchable
                    onPress={() => navigate(Screens.EarnHome)}
                    testID="OtherInvestmentsItem"
                  >
                    <View style={styles.goldItem}>
                      <Grow size={32} />
                      <View style={styles.goldTextContainer}>
                        <View>
                          <Text style={styles.goldLabel}>{t('assets.otherInvestments')}</Text>
                        </View>
                        <View style={styles.goldBalanceContainer}>
                          {!hideWalletBalances ? (
                            <Text style={styles.goldBalance}>
                              {localCurrencySymbol}
                              {otherInvestmentsLocalValue.toFormat(2)}
                            </Text>
                          ) : (
                            <Text style={styles.goldBalance}>••••••</Text>
                          )}
                        </View>
                      </View>
                    </View>
                  </Touchable>
                )}
              </View>

              {/* Hide the "Haz crecer tu dinero" CTA when the user already
                  has an open external investment. The "Otras inversiones"
                  row above (rendered on the same gt(0) condition) already
                  surfaces the balance, so the CTA is redundant + noisy for
                  returning investors. Reappears automatically once all
                  positions close (otherInvestmentsLocalValue back to 0). */}
              {otherInvestmentsLocalValue.isZero() && (
                <View style={{ marginHorizontal: 20 }}>
                  <FlatCard type="scrollmenu" testID="FlatCard/Earn" onPress={onPressEarn}>
                    <View style={[styles.row, { paddingVertical: 8 }]}>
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
            </Shadow>
          </View>
        </ScrollView>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  shadowContainer: {
    flex: 1,
    backgroundColor: Colors.white,
    paddingHorizontal: 24,
    paddingVertical: 10,
    width: '100%',
    borderRadius: 15,
  },
  shadow: {
    borderRadius: 15,
    backgroundColor: Colors.white,
    paddingVertical: 10,
    height: '100%',
    width: '99%',
  },
  container: {
    flex: 1,
  },
  balanceCardWrapper: {
    paddingHorizontal: Spacing.Regular16,
  },
  quickActions: {
    marginTop: Spacing.Thick24,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.Smallest8,
    marginTop: Spacing.Smallest8,
  },
  contentContainerStyle: { marginTop: Spacing.Large32 },
  ctaText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.gray6,
  },
  sectionHeaderFirst: {
    marginTop: 0,
    paddingVertical: 0,
    paddingHorizontal: Spacing.Thick24,
    marginBottom: Spacing.Smallest8,
  },
  sectionHeader: {
    marginTop: Spacing.Regular16,
    marginBottom: Spacing.Smallest8,
    paddingVertical: 0,
    paddingHorizontal: Spacing.Thick24,
    borderTopWidth: 1,
    borderTopColor: Colors.gray2,
    paddingTop: Spacing.Regular16,
  },
  goldItem: {
    marginHorizontal: Spacing.Thick24,
    marginVertical: Spacing.Regular16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
  },
  goldTextContainer: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  goldLabel: {
    ...typeScale.labelMedium,
  },
  goldBalanceContainer: {
    alignItems: 'flex-end',
  },
  goldBalance: {
    ...typeScale.labelMedium,
  },
  goldLocalValue: {
    ...typeScale.bodyXXSmall,
    color: Colors.gray3,
  },
})

export default TabWallet
