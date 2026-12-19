import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  Image,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { Shadow } from 'react-native-shadow-2'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TabHomeEvents } from 'src/analytics/Events'
import { backupCompletedSelector } from 'src/account/selectors'
import { AppState } from 'src/app/actions'
import {
  appStateSelector,
  hideWalletBalancesSelector,
  phoneNumberVerifiedSelector,
} from 'src/app/selectors'
import { PostHogMaskView } from 'posthog-react-native'
import RadialGradientBackground from 'src/components/RadialGradientBackground'
import BalanceCard from 'src/components/BalanceCard'
import TextButton from 'src/components/TextButton'
import Touchable from 'src/components/Touchable'
import { useFeatureGate } from 'src/statsig/hooks'
import { StatsigFeatureGates } from 'src/statsig/types'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { refreshAllBalances, visitHome } from 'src/home/actions'
import HeaderQuickActions from 'src/home/HeaderQuickActions'
import InProgressBlock from 'src/home/InProgressBlock'
import { balancesLoadingSelector } from 'src/home/selectors'
import { useHomeTotalLocalBalance } from 'src/home/useHomeTotalLocalBalance'
import { useInProgressItems } from 'src/home/useInProgressItems'
import { useSubsidyCardStatus } from 'src/home/useSubsidyCardStatus'
import { useDepositArrivalCheck } from 'src/bridgeramp/useDepositArrivalCheck'
import HiddenEyeIcon from 'src/icons/auth/HiddenEyeIcon'
import Warning from 'src/icons/status/Warning'
import Swap from 'src/icons/tab-home/Swap'
import Grow from 'src/icons/tab-home/Grow'
import Recharge from 'src/icons/tab-home/Recharge'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend'
import { importContacts } from 'src/identity/actions'
import { ensurePincode, navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { networkConnectedSelector } from 'src/networkInfo/selectors'
import { phoneRecipientCacheSelector } from 'src/recipients/reducer'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { useCOPm } from 'src/tokens/hooks'
import { tokenFetchErrorSelector } from 'src/tokens/selectors'
import FeedItem from 'src/transactions/feed/FeedItem'
import { useStoredActivityFeed } from 'src/transactions/feed/useActivityFeed'
import { hasGrantedContactsPermission } from 'src/utils/contacts'
import Logger from 'src/utils/Logger'
import GoldEntrypoint from 'src/gold/GoldEntrypoint'
import { useRouteNotice } from 'src/components/useRouteNotice'
import SystemNotices from 'src/home/SystemNotices'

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
  const hideBalances = useSelector(hideWalletBalancesSelector)
  const balancesLoading = useSelector(balancesLoadingSelector)
  const isConnected = useSelector(networkConnectedSelector)
  const tokenFetchError = useSelector(tokenFetchErrorSelector)
  const backupCompleted = useSelector(backupCompletedSelector)

  const dispatch = useDispatch()
  // Statsig gate is reactive so the card becomes visible as soon as
  // Statsig finishes loading its bundle, not stuck on the initial
  // Uninitialized default. Prior version used useMemo([]) which froze the
  // false value returned during SDK boot, so any gate created server-side
  // AFTER the last cached bundle stayed hidden for the whole session even
  // if the user force-closed and reopened.
  const earthquakeDonationEnabled = useFeatureGate(
    StatsigFeatureGates.SHOW_EARTHQUAKE_DONATION_2026_08
  )

  const totalBalance = useHomeTotalLocalBalance()
  const inProgressItems = useInProgressItems()
  const { confirmed: movements } = useStoredActivityFeed()
  const lastMovements = movements.slice(0, LAST_MOVEMENTS)
  const {
    status: subsidyStatus,
    updating: subsidyUpdating,
    retry: retrySubsidyStatus,
  } = useSubsidyCardStatus()

  const [refreshing, setRefreshing] = React.useState(false)
  useDepositArrivalCheck()

  useEffect(() => {
    dispatch(visitHome())
  }, [])

  const onRefresh = React.useCallback(() => {
    setRefreshing(true)
    dispatch(refreshAllBalances())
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
    }
  }, [appState])

  const COPmToken: any = useCOPm()

  function onPressSwap() {
    AppAnalytics.track(TabHomeEvents.hold_usd)
    // Default direction: Dolares (aggregate) -> Pesos. The multi-swap saga
    // consumes the user's full dollar balance via the multi-step planner
    // (USDT -> USDm -> USDC spend order) when FROM=virtual, or a single
    // settlement token (USDT) when the user drills into a concrete dollar.
    // User can reverse the direction inside the swap screen if they want
    // to buy dollars with pesos.
    !!COPmToken &&
      navigate(Screens.SwapScreenWithBack, {
        fromTokenId: DOLARES_VIRTUAL_TOKEN_ID,
        toTokenId: COPmToken.tokenId,
      })
  }

  function onPressEarn() {
    navigate(Screens.EarnHome)
  }

  function onPressReFiColombiaSubsidies() {
    AppAnalytics.track(TabHomeEvents.refi_medellin_ubi_pressed)
    navigate(Screens.ReFiColombiaSubsidies)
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

  function onPressRecharge() {
    AppAnalytics.track(TabHomeEvents.home_recharge_card_pressed)
    navigateToDeposit()
  }

  function onPressSeeAllMovements() {
    AppAnalytics.track(TabHomeEvents.home_see_all_movements)
    navigate(Screens.TabActivity)
  }

  const isEmptyWallet = totalBalance !== null && totalBalance.isZero()
  const showRechargeCard = isEmptyWallet && inProgressItems.length === 0
  // An empty wallet that can claim this week sees the subsidy before the recharge card.
  const subsidyFirst = isEmptyWallet && subsidyStatus === 'claimable'
  const showOfflineBar = !isConnected || !!tokenFetchError

  const subsidyCard = (
    <FlatCard testID="FlatCard/ReFiColombiaSubsidies" onPress={onPressReFiColombiaSubsidies}>
      <View style={styles.cardRow}>
        <View style={styles.cardIconBox}>
          <Image source={require('./refi-colombia-logo.webp')} style={styles.refiLogo} />
        </View>
        <View style={styles.cardTextBox}>
          {subsidyStatus === 'claimed' ? (
            <>
              <Text style={styles.cardText}>{t('tabHome.reFiColombiaSubsidies.claimedTitle')}</Text>
              <Text style={styles.cardSubText}>
                {subsidyUpdating
                  ? t('tabHome.reFiColombiaSubsidies.updating')
                  : t('tabHome.reFiColombiaSubsidies.claimedSubtitle')}
              </Text>
            </>
          ) : (
            <>
              <Text style={styles.cardText}>{t('tabHome.reFiColombiaSubsidies.button')}</Text>
              <Text style={styles.cardSubText}>
                {subsidyStatus === 'error'
                  ? t('tabHome.reFiColombiaSubsidies.statusError')
                  : t('tabHome.reFiColombiaSubsidies.subtitle')}
              </Text>
            </>
          )}
        </View>
      </View>
      {subsidyStatus === 'error' && (
        <TextButton
          onPress={retrySubsidyStatus}
          style={styles.retryText}
          testID="FlatCard/ReFiColombiaSubsidies/Retry"
        >
          {t('tabHome.reFiColombiaSubsidies.retry')}
        </TextButton>
      )}
    </FlatCard>
  )

  const rechargeCard = showRechargeCard && (
    <FlatCard testID="FlatCard/Recharge" onPress={onPressRecharge}>
      <View style={styles.cardRow}>
        <View style={[styles.cardIconBox, styles.cardIconBoxPrimary]}>
          <Recharge size={25} />
        </View>
        <View style={styles.cardTextBox}>
          <Text style={styles.cardText}>{t('tabHome.rechargeCard.title')}</Text>
          <Text style={styles.cardSubText}>{t('tabHome.rechargeCard.subtitle')}</Text>
        </View>
      </View>
    </FlatCard>
  )

  return (
    <View testID="TabHome" style={styles.container}>
      <SystemNotices notice={homeNotice} onDismissNotice={dismissHomeNotice} />
      {showOfflineBar && (
        <View style={styles.offlineBar} accessibilityRole="alert" testID="TabHome/OfflineBar">
          <Text style={styles.offlineText}>{t('tabHome.offlineBalance')}</Text>
          <TextButton
            onPress={() => dispatch(refreshAllBalances())}
            style={styles.offlineRetry}
            testID="TabHome/OfflineRetry"
          >
            {t('tabHome.retry')}
          </TextButton>
        </View>
      )}
      <ScrollView
        style={styles.scrollStyle}
        contentContainerStyle={styles.scrollContainer}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.primary}
          />
        }
      >
        {/* Wrapped in PostHogMaskView because the card is the headline balance
            display: Pesos / Dolares / Oro amounts never land in a session replay. */}
        <PostHogMaskView>
          <BalanceCard testID="TabHome/BalanceCard" />
        </PostHogMaskView>

        <View style={styles.quickActions}>
          <HeaderQuickActions />
        </View>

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
        ) : (
          hideBalances && (
            <View style={styles.statusLine} testID="TabHome/BalanceHidden">
              <HiddenEyeIcon color={Colors.gray4} />
              <Text style={styles.statusText}>{t('tabHome.balanceHidden')}</Text>
            </View>
          )
        )}

        <View style={styles.featureCardsWrap}>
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

          {subsidyFirst ? (
            <>
              {subsidyCard}
              {rechargeCard}
            </>
          ) : (
            <>
              {rechargeCard}
              {subsidyCard}
            </>
          )}

          {earthquakeDonationEnabled && (
            <FlatCard
              testID="FlatCard/EarthquakeDonation"
              onPress={() => navigate(Screens.EarthquakeDonationIntro)}
            >
              <View style={styles.cardRow}>
                <View style={styles.cardIconBox}>
                  <Image source={require('./refi-colombia-logo.webp')} style={styles.refiLogo} />
                </View>
                <View style={styles.cardTextBox}>
                  <Text style={styles.cardText}>{t('tabHome.earthquakeDonation.button')}</Text>
                  <Text style={styles.cardSubText}>{t('tabHome.earthquakeDonation.subtitle')}</Text>
                  <Text style={styles.donationHighlight}>
                    {t('tabHome.earthquakeDonation.highlight')}
                  </Text>
                </View>
              </View>
            </FlatCard>
          )}

          <FlatCard testID="FlatCard/Swap" onPress={onPressSwap}>
            <View style={styles.cardRow}>
              <View style={styles.cardIconBox}>
                <Swap />
              </View>
              <View style={styles.cardTextBox}>
                <Text style={styles.cardText}>{t('tabHome.swapCard.title')}</Text>
                <Text style={styles.cardSubText}>{t('tabHome.swapCard.subtitle')}</Text>
              </View>
            </View>
          </FlatCard>

          <FlatCard testID="FlatCard/Earn" onPress={onPressEarn}>
            <View style={styles.cardRow}>
              <View style={styles.cardIconBox}>
                <Grow size={25} />
              </View>
              <View style={styles.cardTextBox}>
                <Text style={styles.cardText}>{t('tabHome.earnSimple')}</Text>
                <Text style={styles.cardSubText}>{t('tabHome.earnSubtitle')}</Text>
              </View>
            </View>
          </FlatCard>

          <GoldEntrypoint />
        </View>

        <View style={styles.lastMovements} testID="TabHome/LastMovements">
          <Text style={styles.sectionTitle}>{t('tabHome.lastMovements')}</Text>
          {lastMovements.length === 0 ? (
            <Text style={styles.emptyText}>{t('tabHome.lastMovementsEmpty')}</Text>
          ) : (
            <PostHogMaskView>
              {lastMovements.map((tx) => (
                <FeedItem key={tx.transactionHash} transaction={tx} />
              ))}
            </PostHogMaskView>
          )}
          <TextButton
            onPress={onPressSeeAllMovements}
            style={styles.seeAll}
            testID="TabHome/SeeAllMovements"
          >
            {t('tabHome.seeAllMovements')}
          </TextButton>
        </View>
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
    <Shadow style={styles.shadow} offset={[0, 4]} startColor="rgba(190, 201, 255, 0.28)">
      <Touchable borderRadius={Spacing.Small12} style={flatStyle} testID={testID} onPress={onPress}>
        <>
          {type === 'primary' && <RadialGradientBackground style={styles.grandient} />}
          {children}
        </>
      </Touchable>
    </Shadow>
  ) : (
    <Touchable borderRadius={Spacing.Small12} style={flatStyle} testID={testID} onPress={onPress}>
      <>{children}</>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  scrollStyle: {
    flex: 1,
    marginHorizontal: -variables.contentPadding,
  },
  scrollContainer: {
    flexGrow: 1,
    paddingHorizontal: variables.contentPadding,
  },
  featureCardsWrap: {
    // Vertical stack of feature cards under the balance carousel. No
    // border, no wrap-level shadow: the earlier Shadow + border created a
    // visible seam. Now the two sections read as one continuous surface,
    // and each FlatCard owns its own shadow.
    // marginTop needed because BalanceCard + this wrap are siblings inside
    // a ScrollView (not the outer SafeAreaView), so the outer
    // container.gap does NOT put space between them. Without this margin
    // the first feature card visually touched the balance-front bottom.
    marginTop: 32,
    gap: 12,
  },
  container: {
    flex: 1,
    paddingHorizontal: variables.contentPadding,
    position: 'relative',
    // gap between QuickActions, BalanceCard, and the containerShadow that
    // wraps feature cards. Must be >= Shadow distance (10) + a comfortable
    // clearance so the containerShadow drop-shadow does not almost overlap
    // the balance card above it. Small12 (12) left only 2px clearance and
    // read as visually stuck to the balance card.
    gap: Spacing.Thick24,
    backgroundColor: 'white',
  },
  flatCard: {
    backgroundColor: 'white',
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
  shadow: {
    width: '100%',
    borderRadius: 15,
  },
  refiLogo: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  // ubiRow: {
  //   alignItems: 'center',
  //   display: 'flex',
  // },
  // textColumn: {
  //   alignItems: 'center',
  //   justifyContent: 'center',
  // },
  // Estilos uniformes para tarjetas grandes
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingLeft: 16,
    paddingRight: 16,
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
  cardTextBox: {
    flex: 1,
    alignItems: 'flex-end',
  },
  cardText: {
    ...typeScale.labelMedium,
    color: Colors.black,
    textAlign: 'right',
  },
  cardSubText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    textAlign: 'right',
    marginTop: 2,
  },
  donationHighlight: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
    textAlign: 'right',
  },
  cardIconBoxPrimary: {
    backgroundColor: Colors.primary10,
  },
  cardIconBoxWarning: {
    backgroundColor: Colors.warningLight,
  },
  retryText: {
    ...typeScale.labelMedium,
    color: Colors.primary,
    alignSelf: 'flex-end',
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Small12,
  },
  quickActions: {
    marginTop: Spacing.Thick24,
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
  offlineBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.warningLight,
    paddingLeft: Spacing.Regular16,
    marginHorizontal: -variables.contentPadding,
  },
  offlineText: {
    ...typeScale.bodySmall,
    color: Colors.warningDark,
    flex: 1,
  },
  offlineRetry: {
    ...typeScale.labelSmall,
    color: Colors.warningDark,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Small12,
  },
  lastMovements: {
    marginTop: Spacing.Thick24,
    marginBottom: Spacing.Thick24,
  },
  sectionTitle: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  emptyText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    paddingVertical: Spacing.Regular16,
  },
  seeAll: {
    ...typeScale.labelMedium,
    color: Colors.primary,
    paddingVertical: Spacing.Small12,
  },
})

export default TabHome
