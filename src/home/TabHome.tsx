import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { PostHogMaskView } from 'posthog-react-native'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { backupCompletedSelector } from 'src/account/selectors'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TabHomeEvents } from 'src/analytics/Events'
import { AppState } from 'src/app/actions'
import { appStateSelector, phoneNumberVerifiedSelector } from 'src/app/selectors'
import { useDepositArrivalCheck } from 'src/bridgeramp/useDepositArrivalCheck'
import AlianzasRow from 'src/components/AlianzasRow'
import BalanceBlock, { BalanceBlockAction } from 'src/components/BalanceBlock'
import { MoneyTile, MoneyTileGrid } from 'src/components/MoneyTile'
import OfflineBar from 'src/components/OfflineBar'
import RadialGradientBackground from 'src/components/RadialGradientBackground'
import SectionTitle from 'src/components/SectionTitle'
import { HideBalanceButton } from 'src/components/TokenBalance'
import Touchable from 'src/components/Touchable'
import { useRouteNotice } from 'src/components/useRouteNotice'
import { navigateToDeposit, navigateToWithdraw } from 'src/fiatExchanges/rampEntry'
import { refreshAllBalances, visitHome } from 'src/home/actions'
import InProgressBlock from 'src/home/InProgressBlock'
import { balancesLoadingSelector } from 'src/home/selectors'
import SystemNotices from 'src/home/SystemNotices'
import { useInProgressItems } from 'src/home/useInProgressItems'
import { useMoneyBuckets } from 'src/home/useMoneyBuckets'
import { useMoneyFormat } from 'src/home/useMoneyFormat'
import Warning from 'src/icons/status/Warning'
import { importContacts } from 'src/identity/actions'
import { ensurePincode, navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { phoneRecipientCacheSelector } from 'src/recipients/reducer'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Layout } from 'src/styles/layout'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { useCOPm } from 'src/tokens/hooks'
import FeedItem from 'src/transactions/feed/FeedItem'
import { fetchGoldPrice } from 'src/gold/slice'
import { moneyActionIcon } from 'src/components/moneyActionIcons'
import { useStoredActivityFeed } from 'src/transactions/feed/useActivityFeed'
import { hasGrantedContactsPermission } from 'src/utils/contacts'
import Logger from 'src/utils/Logger'

const TAG = 'home/TabHome'
const LAST_MOVEMENTS = 3

type Props = NativeStackScreenProps<StackParamList, Screens.TabHome>

function TabHome({ route, navigation }: Props) {
  const { t } = useTranslation()
  const [homeNotice, dismissHomeNotice] = useRouteNotice(route.params?.notice, () =>
    navigation.setParams({ notice: undefined })
  )

  const appState = useSelector(appStateSelector)
  const recipientCache = useSelector(phoneRecipientCacheSelector)
  const isNumberVerified = useSelector(phoneNumberVerifiedSelector)
  const balancesLoading = useSelector(balancesLoadingSelector)
  const backupCompleted = useSelector(backupCompletedSelector)
  const COPmToken = useCOPm()

  const dispatch = useDispatch()
  const buckets = useMoneyBuckets()
  const money = useMoneyFormat()
  const inProgressItems = useInProgressItems()
  const { confirmed: movements } = useStoredActivityFeed()
  const lastMovements = movements.slice(0, LAST_MOVEMENTS)

  const [refreshing, setRefreshing] = React.useState(false)
  useDepositArrivalCheck()

  useEffect(() => {
    dispatch(visitHome())
  }, [])

  const onRefresh = React.useCallback(() => {
    setRefreshing(true)
    dispatch(refreshAllBalances())
    dispatch(fetchGoldPrice())
    setRefreshing(false)
  }, [])

  const tryImportContacts = async () => {
    // Skip if contacts have already been imported or the user hasn't verified their phone number.
    if (Object.keys(recipientCache).length || !isNumberVerified) {
      return
    }

    const contactPermissionStatusGranted = await hasGrantedContactsPermission()
    if (contactPermissionStatusGranted) {
      dispatch(importContacts())
    }
  }

  useEffect(() => {
    // Waiting 1/2 sec before triggering to allow
    // rest of feed to load unencumbered
    setTimeout(tryImportContacts, 500)
  }, [])

  useEffect(() => {
    if (appState === AppState.Active) {
      dispatch(refreshAllBalances())
      // Inicio shows the Oro tile from the gold price feed; without this it kept the
      // price saved from the last session until another gold screen fetched it.
      dispatch(fetchGoldPrice())
    }
  }, [appState])

  function onPressRecharge() {
    navigateToDeposit()
  }

  function onPressEmptyRecharge() {
    AppAnalytics.track(TabHomeEvents.home_recharge_card_pressed)
    navigateToDeposit()
  }

  function onPressWithdraw() {
    navigateToWithdraw()
  }

  function onPressSend() {
    if (!COPmToken) return
    AppAnalytics.track(TabHomeEvents.send_money)
    navigate(Screens.SendSelectRecipient, { defaultTokenIdOverride: COPmToken.tokenId })
  }

  function onPressReceive() {
    AppAnalytics.track(TabHomeEvents.receive_money)
    navigate(Screens.QRNavigator, { screen: Screens.QRCode })
  }

  function onPressBackup() {
    AppAnalytics.track(TabHomeEvents.home_backup_card_pressed)
    ensurePincode()
      .then((pinIsCorrect) => {
        if (pinIsCorrect) {
          navigate(Screens.BackupIntroduction)
        }
      })
      .catch((error) => {
        Logger.error(TAG, 'PIN ensure error', error)
      })
  }

  function onPressSeeAllMovements() {
    AppAnalytics.track(TabHomeEvents.home_see_all_movements)
    navigate(Screens.TabActivity)
  }

  const showEmpty = buckets.loaded && buckets.isEmpty && inProgressItems.length === 0

  const actions: BalanceBlockAction[] = [
    {
      id: 'recharge',
      label: t('tabHome.addCOPm'),
      icon: moneyActionIcon('recharge'),
      onPress: onPressRecharge,
      testID: 'Header/AddCOPm',
    },
    {
      id: 'withdraw',
      label: t('tabHome.spendMoney'),
      icon: moneyActionIcon('withdraw'),
      onPress: onPressWithdraw,
      testID: 'Header/SpendMoney',
    },
    {
      id: 'send',
      label: t('tabHome.sendMoney'),
      icon: moneyActionIcon('send'),
      onPress: onPressSend,
      testID: 'Header/SendMoney',
    },
    {
      id: 'receive',
      label: t('tabHome.receiveMoney'),
      icon: moneyActionIcon('receive'),
      onPress: onPressReceive,
      testID: 'Header/ReceiveMoney',
    },
  ]

  const totalUsd =
    buckets.loaded && buckets.usdToLocalRate && !buckets.usdToLocalRate.isZero()
      ? t('tabHome.approxUsd', {
          amount: money.usd(buckets.totalLocal.div(buckets.usdToLocalRate)),
        })
      : undefined

  // The header shows its hairline only once the content scrolls under it.
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    navigation.setOptions({ headerShadowVisible: scrolled })
  }, [navigation, scrolled])
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = event.nativeEvent.contentOffset.y > 0
    if (next !== scrolled) setScrolled(next)
  }

  return (
    <View testID="TabHome" style={styles.container}>
      <SystemNotices notice={homeNotice} onDismissNotice={dismissHomeNotice} />
      <OfflineBar testID="TabHome" style={styles.offlineBar} />
      <ScrollView
        style={styles.scrollStyle}
        contentContainerStyle={styles.scrollContainer}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        testID="TabHome/Scroll"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.primary}
          />
        }
      >
        {/* Masked so Pesos / Dolares / Oro amounts never land in a session replay. */}
        <PostHogMaskView>
          <BalanceBlock
            testID="TabHome/BalanceBlock"
            label={t('tabHome.yourMoney')}
            labelAccessory={
              <HideBalanceButton hideBalance={money.hideBalances} color={Colors.white} />
            }
            amount={buckets.loaded ? money.local(buckets.totalLocal) : '-'}
            secondary={
              showEmpty
                ? undefined
                : buckets.dollarsRateMissing
                  ? t('tabHome.totalWithoutDollars')
                  : buckets.goldPriceMissing
                    ? t('tabHome.totalWithoutGold')
                    : totalUsd
            }
            actions={actions}
            empty={
              showEmpty
                ? {
                    text: t('tabHome.emptyWallet'),
                    ctaLabel: t('tabHome.addCOPm'),
                    onPress: onPressEmptyRecharge,
                    testID: 'TabHome/EmptyRecharge',
                    secondary: {
                      label: t('tabHome.receiveMoney'),
                      onPress: onPressReceive,
                      testID: 'TabHome/EmptyReceive',
                    },
                  }
                : undefined
            }
          />
        </PostHogMaskView>

        {balancesLoading ? (
          <View
            style={styles.statusLine}
            accessibilityLiveRegion="polite"
            accessibilityRole="progressbar"
            testID="TabHome/Updating"
          >
            <ActivityIndicator size="small" color={Colors.primary} />
            <Text style={styles.statusText}>{t('tabHome.updatingBalance')}</Text>
          </View>
        ) : null}

        {(inProgressItems.length > 0 || !backupCompleted) && (
          <View style={styles.section}>
            <InProgressBlock items={inProgressItems} />
            {!backupCompleted && (
              <FlatCard testID="FlatCard/Backup" onPress={onPressBackup}>
                <View style={styles.cardRow}>
                  <View style={[styles.cardIconBox, styles.cardIconBoxWarning]}>
                    <Warning size={22} color={Colors.warningDark} />
                  </View>
                  <View style={styles.cardTextBox}>
                    <Text style={styles.cardText}>{t('tabHome.backupCard.title')}</Text>
                    <Text style={styles.cardSubText}>{t('tabHome.backupCard.subtitle')}</Text>
                  </View>
                </View>
              </FlatCard>
            )}
          </View>
        )}

        {!showEmpty && (
          <View style={styles.section} testID="TabHome/MyMoney">
            <SectionTitle title={t('myMoney.title')} />
            <PostHogMaskView>
              <MoneyTileGrid>
                <MoneyTile
                  kind="pesos"
                  label={t('tabHome.tiles.pesos')}
                  value={money.local(buckets.pesosLocal)}
                  onPress={() => navigate(Screens.MyMoney)}
                />
                <MoneyTile
                  kind="dollars"
                  label={t('tabHome.tiles.dollars')}
                  value={money.usd(buckets.dollarsUsd)}
                  onPress={() => navigate(Screens.MyMoney)}
                />
                <MoneyTile
                  kind="gold"
                  label={t('tabInvest.gold.label')}
                  value={buckets.goldPriceMissing ? '--' : money.local(buckets.goldLocal)}
                  labelNote={buckets.goldPriceOld ? t('goldFlow.stalePriceBadge') : undefined}
                  onPress={() => navigate(Screens.GoldHome)}
                />
                <MoneyTile
                  kind="investments"
                  label={t('tabInvest.investments.label')}
                  value={money.local(buckets.investedLocal)}
                  onPress={() => navigate(Screens.EarnHome)}
                />
              </MoneyTileGrid>
            </PostHogMaskView>
          </View>
        )}

        <View style={styles.section}>
          <AlianzasRow onPress={() => navigate(Screens.Alianzas)} />
        </View>

        {(!showEmpty || lastMovements.length > 0) && (
          <View style={styles.section} testID="TabHome/LastMovements">
            <SectionTitle
              title={t('tabHome.lastMovements')}
              actionLabel={t('tabHome.seeAll')}
              onAction={onPressSeeAllMovements}
              testID="TabHome/LastMovementsTitle"
            />
            {lastMovements.length === 0 ? (
              <Text style={styles.emptyText}>{t('tabHome.lastMovementsEmpty')}</Text>
            ) : (
              <View style={styles.feed}>
                <PostHogMaskView>
                  {lastMovements.map((tx) => (
                    <FeedItem key={tx.transactionHash} transaction={tx} />
                  ))}
                </PostHogMaskView>
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </View>
  )
}

export function FlatCard({
  onPress,
  testID,
  type,
  children,
}: {
  children: React.ReactNode
  onPress: () => void
  testID: string
  type?: 'primary' | 'scrollmenu'
}) {
  const card_styles = {
    primary: styles.flatCardPrimary,
    scrollmenu: styles.flatCardScrollMenu,
    default: styles.flatCard,
  }

  const flatStyle = card_styles[type || 'default']
  return type !== 'scrollmenu' ? (
    <Touchable borderRadius={Spacing.Small12} style={flatStyle} testID={testID} onPress={onPress}>
      <>
        {type === 'primary' && <RadialGradientBackground style={styles.grandient} />}
        {children}
      </>
    </Touchable>
  ) : (
    <Touchable borderRadius={Spacing.Small12} style={flatStyle} testID={testID} onPress={onPress}>
      <>{children}</>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: Layout.screenMargin,
    position: 'relative',
    backgroundColor: 'white',
  },
  scrollStyle: {
    flex: 1,
    marginHorizontal: -Layout.screenMargin,
  },
  scrollContainer: {
    flexGrow: 1,
    paddingHorizontal: Layout.screenMargin,
    paddingTop: Spacing.Smallest8,
    paddingBottom: Layout.sectionGap,
  },
  offlineBar: {
    marginHorizontal: -variables.contentPadding,
  },
  section: {
    marginTop: Layout.sectionGap,
    gap: Spacing.Small12,
  },
  feed: {
    marginHorizontal: -Layout.screenMargin,
  },
  statusLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.Smallest8,
    marginTop: Spacing.Small12,
  },
  statusText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  emptyText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    paddingVertical: Spacing.Regular16,
  },
  flatCard: {
    backgroundColor: 'white',
    borderWidth: 1.5,
    borderColor: Colors.primary10,
    padding: Platform.select({ ios: 16, android: 13 }),
    width: '100%',
    borderRadius: Spacing.Small12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  flatCardScrollMenu: {
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
    zIndex: 1,
  },
  flatCardPrimary: {
    position: 'relative',
    height: 62,
    borderRadius: 15,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  grandient: {
    borderRadius: 15,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
    height: 124,
    width: 124,
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 16,
  },
  cardIconBox: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    backgroundColor: Colors.primary10,
    borderRadius: 10,
  },
  cardIconBoxWarning: {
    backgroundColor: Colors.warningLight,
  },
  cardTextBox: {
    flex: 1,
  },
  cardText: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  cardSubText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: 2,
  },
})

export default TabHome
