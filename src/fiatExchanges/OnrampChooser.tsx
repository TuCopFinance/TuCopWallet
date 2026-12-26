import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { partyCanTransact } from 'src/bridgeramp/api'
import { bridgeRampDepositSelector, bridgeRampPartySelector } from 'src/bridgeramp/selectors'
import {
  BridgeRampAvailability,
  useBridgeRampAvailability,
} from 'src/bridgeramp/useBridgeRampAvailability'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import Touchable from 'src/components/Touchable'
import ChooserRow from 'src/fiatExchanges/ChooserRow'
import { mergeHistory, p2pItem } from 'src/fiatExchanges/rampHistory'
import RampWhichOneSheet from 'src/fiatExchanges/RampWhichOneSheet'
import { useDirectHistory } from 'src/fiatExchanges/useDirectHistory'
import { useHasActiveP2POfframp } from 'src/fiatExchanges/useHasActiveP2POfframp'
import RampPinCancelled from 'src/fiatExchanges/RampPinCancelled'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import QRCode from 'src/icons/features/QRCode'
import Help from 'src/icons/settings/Help'
import Clipboard from 'src/icons/ui/Clipboard'
import User from 'src/icons/user/User'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useClientLimitsState } from 'src/tucopramp/clientLimits'
import { unlockWallet } from 'src/tucopramp/unlock'
import { useP2POrderList } from 'src/tucopramp/useP2POrders'
import { walletAddressSelector } from 'src/web3/selectors'

// Remounting (new key) restarts the availability check right away: that is the retry.
function BridgeAvailability({
  enabled,
  children,
}: {
  enabled: boolean
  children: (availability: BridgeRampAvailability) => React.ReactElement
}) {
  const availability = useBridgeRampAvailability(enabled)
  return children(availability)
}

// Recargar (redesign v5, s3-02 to s3-03a). The wallet is unlocked on entry (s3-14) because
// the limits and the order history read here are signed; nothing signed runs before that.
export default function OnrampChooser() {
  const { t } = useTranslation()
  const { status: unlockStatus, retry: retryUnlock } = useRampUnlock(
    'rampProviders.pinReason.deposit'
  )
  const unlocked = unlockStatus === 'unlocked'
  const walletAddress = useSelector(walletAddressSelector)
  const party = useSelector(bridgeRampPartySelector)
  const deposit = useSelector(bridgeRampDepositSelector)
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0)
  const [p2pAttempt, setP2pAttempt] = useState(0)
  const sheetRef = useRef<BottomSheetModalRefType>(null)
  const opening = useRef(false)

  const bridgeShown = getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP)
  const p2pShown = getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP)
  // The deposit account is persisted and only exists once the party could transact. The
  // party itself is not persisted: when this run already loaded it, it must still be able to
  // transact. TuCOP Ramp's own flow checks the party again before showing the key.
  const returning = !!deposit.account && (!party.value || partyCanTransact(party.value))

  const p2pLimits = useClientLimitsState('p2p', unlocked && p2pShown, p2pAttempt)
  const directLimits = useClientLimitsState('direct', unlocked && bridgeShown)
  const p2pOrders = useP2POrderList(p2pShown ? (unlocked ? true : null) : false)
  const directHistory = useDirectHistory(bridgeShown && returning, unlocked ? true : null)
  const hasActiveP2POfframp = useHasActiveP2POfframp(unlocked)

  useEffect(() => {
    if (unlocked) AppAnalytics.track(FiatExchangeEvents.ramp_chooser_open, { direction: 'onramp' })
  }, [unlockStatus])

  const lastBuy = mergeHistory(p2pOrders.orders.map(p2pItem), directHistory.items).find(
    (item) => item.kind === 'buy' && item.tone === 'success'
  )

  // The unlock lasts 600 s: a flow opened later may need the PIN again.
  const openAfterPin = (open: () => void, service: string) => {
    if (opening.current) return
    opening.current = true
    unlockWallet(walletAddress, t('rampProviders.pinReason.openService', { service }))
      .then((ok) => {
        if (ok) open()
      })
      .catch(() => undefined)
      .finally(() => {
        opening.current = false
      })
  }

  const openBridge = () => {
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_bridge',
      direction: 'onramp',
    })
    openAfterPin(
      () => navigate(Screens.BridgeRampFlow, { direction: 'onramp' }),
      t('rampProviders.bridgeramp.name')
    )
  }

  const openP2P = () => {
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_p2p',
      direction: 'onramp',
    })
    openAfterPin(() => navigate(Screens.TuCOPRampOnrampFlow), t('rampProviders.tucopramp.name'))
  }

  const openExchange = () => {
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'exchange',
      direction: 'onramp',
    })
    navigate(Screens.QRNavigator, { screen: Screens.QRCode })
  }

  const openLevel = () => {
    sheetRef.current?.dismiss()
    navigate(Screens.RampLevelScreen)
  }

  const openSheet = () => {
    AppAnalytics.track(FiatExchangeEvents.ramp_which_one_open, { direction: 'onramp' })
    sheetRef.current?.snapToIndex(0)
  }

  if (unlockStatus === 'cancelled') {
    return (
      <RampPinCancelled
        title={t('rampProviders.pinCancelled.title')}
        body={t('rampProviders.pinCancelled.body')}
        onRetry={retryUnlock}
        testID="deposit-pin-cancelled"
      />
    )
  }

  const p2pUnreachable = p2pLimits.status === 'unreachable'

  return (
    <BridgeAvailability key={availabilityAttempt} enabled={bridgeShown && unlocked}>
      {(availability) => {
        // 'unavailable' is the pesos price closed outside banking hours: retrying does not help.
        const bridgeOffHours = availability.state === 'unavailable'
        const bridgeError = availability.state === 'error'
        const bridgeUnreachable = bridgeOffHours || bridgeError
        const p2pUsable = p2pShown && !p2pUnreachable
        const loading =
          !unlocked ||
          (bridgeShown && availability.state === 'checking') ||
          (p2pShown && p2pLimits.status === 'loading')
        // With both ramps off the exchange row is still shown on its own; the no-options
        // state is only for ramps that are on but cannot be reached.
        const noneUsable =
          (bridgeShown || p2pShown) &&
          (!bridgeShown || bridgeUnreachable) &&
          (!p2pShown || p2pUnreachable)

        if (unlocked && !loading && noneUsable) {
          const noneBody =
            bridgeShown && bridgeOffHours
              ? p2pShown
                ? t('rampProviders.v5.none.bodyOffHoursP2pDown')
                : t('rampProviders.v5.none.bodyOffHours')
              : bridgeShown && p2pShown
                ? t('rampProviders.v5.none.bodyUnreachableBoth')
                : t('rampProviders.v5.none.bodyUnreachable', {
                    service: bridgeShown
                      ? t('rampProviders.bridgeramp.name')
                      : t('rampProviders.tucopramp.name'),
                  })
          const canRetry = !(bridgeShown && bridgeOffHours && !p2pShown)
          return (
            <Screen edges={['bottom']} padding={0}>
              <View style={styles.stateContent}>
                <StateCard
                  variant="warning"
                  title={t('rampProviders.v5.none.title')}
                  subtitle={noneBody}
                  testID="ramp-provider-none"
                />
              </View>
              <StickyCtaBottom>
                <Button
                  text={t('homeActions.receive')}
                  onPress={openExchange}
                  type={BtnTypes.PRIMARY}
                  size={BtnSizes.FULL}
                  testID="ramp-provider-none/Receive"
                />
                {canRetry ? (
                  <Button
                    text={t('common.retry')}
                    onPress={() => {
                      setAvailabilityAttempt((value) => value + 1)
                      setP2pAttempt((value) => value + 1)
                    }}
                    type={BtnTypes.SECONDARY}
                    size={BtnSizes.FULL}
                    testID="ramp-provider-none/Retry"
                  />
                ) : null}
              </StickyCtaBottom>
            </Screen>
          )
        }

        return (
          <Screen edges={['bottom']} padding={0}>
            <View style={styles.content}>
              <Text style={styles.title}>{t('rampProviders.chooser.onramp.title')}</Text>

              {hasActiveP2POfframp ? (
                <InLineNotification
                  variant={NotificationVariant.Info}
                  title={t('rampProviders.resumeOfframp.title')}
                  description={t('rampProviders.resumeOfframp.description')}
                  ctaLabel={t('rampProviders.resumeOfframp.cta')}
                  onPressCta={() =>
                    openAfterPin(
                      () => navigate(Screens.TuCOPRampOfframpFlow),
                      t('rampProviders.tucopramp.name')
                    )
                  }
                  testID="ramp-resume-offramp"
                />
              ) : null}

              {loading ? (
                <View
                  accessible
                  accessibilityLabel={t('rampProviders.v5.loading')}
                  accessibilityLiveRegion="polite"
                  style={styles.rows}
                  testID="ramp-provider-loading"
                >
                  <SkeletonPlaceholder>
                    <View style={styles.rows}>
                      <View style={styles.skeletonRow} />
                      <View style={styles.skeletonRow} />
                      <View style={styles.skeletonRow} />
                    </View>
                  </SkeletonPlaceholder>
                  <Text style={styles.loadingText}>{t('rampProviders.v5.loading')}</Text>
                </View>
              ) : (
                <View style={styles.rows}>
                  {bridgeShown ? (
                    <ChooserRow
                      testID="ramp-provider-bridgeramp"
                      icon={<User color={Colors.primary} size={20} />}
                      serviceName={t('rampProviders.bridgeramp.name')}
                      pill={lastBuy?.ramp === 'direct' ? t('rampProviders.v5.lastUsed') : null}
                      headline={
                        returning
                          ? t('rampProviders.v5.direct.headlineReturning')
                          : t('rampProviders.v5.direct.headline')
                      }
                      body={
                        returning
                          ? t('rampProviders.v5.direct.bodyReturning')
                          : t('rampProviders.v5.direct.body')
                      }
                      disabledPill={t('rampProviders.v5.unavailable')}
                      disabledReason={
                        bridgeOffHours
                          ? p2pUsable
                            ? t('rampProviders.bridgeramp.outsideHours')
                            : t('rampProviders.bridgeramp.outsideHoursNoAlternative')
                          : bridgeError
                            ? t('rampProviders.unreachableShort')
                            : null
                      }
                      onPress={openBridge}
                      footer={
                        bridgeError ? (
                          <TextButton
                            onPress={() => setAvailabilityAttempt((value) => value + 1)}
                            style={styles.link}
                            containerStyle={styles.linkContainer}
                            testID="ramp-provider-bridgeramp-retry"
                          >
                            {t('rampProviders.retry')}
                          </TextButton>
                        ) : null
                      }
                    />
                  ) : null}
                  {p2pShown ? (
                    <ChooserRow
                      testID="ramp-provider-tucopramp"
                      icon={<Clipboard color={Colors.primary} size={20} />}
                      serviceName={t('rampProviders.tucopramp.name')}
                      pill={lastBuy?.ramp === 'p2p' ? t('rampProviders.v5.lastUsed') : null}
                      headline={t('rampProviders.v5.p2p.headline')}
                      body={t('rampProviders.v5.p2p.body')}
                      disabledPill={t('rampProviders.v5.unavailable')}
                      disabledReason={p2pUnreachable ? t('rampProviders.unreachableShort') : null}
                      onPress={openP2P}
                      footer={
                        p2pUnreachable ? (
                          <TextButton
                            onPress={() => setP2pAttempt((value) => value + 1)}
                            style={styles.link}
                            containerStyle={styles.linkContainer}
                            testID="ramp-provider-tucopramp-retry"
                          >
                            {t('rampProviders.retry')}
                          </TextButton>
                        ) : null
                      }
                    />
                  ) : null}
                  <ChooserRow
                    testID="ramp-provider-exchange"
                    icon={<QRCode color={Colors.primary} />}
                    headline={t('rampProviders.v5.exchange.headline')}
                    body={t('rampProviders.v5.exchange.body')}
                    onPress={openExchange}
                  />
                </View>
              )}

              <Touchable
                onPress={openSheet}
                accessibilityRole="button"
                accessibilityLabel={t('rampProviders.v5.whichOne')}
                style={styles.linkContainer}
                testID="ramp-which-one"
              >
                <View style={styles.linkRow}>
                  <Help size={16} color={Colors.primary} />
                  <Text style={styles.link}>{t('rampProviders.v5.whichOne')}</Text>
                </View>
              </Touchable>

              {bridgeShown || p2pShown ? (
                <TextButton
                  onPress={openLevel}
                  style={styles.link}
                  containerStyle={styles.linkContainer}
                  testID="ramp-view-level"
                >
                  {t('rampProviders.v5.viewLevel')}
                </TextButton>
              ) : null}

              <Touchable
                onPress={() => navigate(Screens.TuCOPRampOrdersScreen)}
                accessibilityRole="button"
                testID="ramp-orders"
                style={styles.ordersLinkTouchable}
              >
                <Text style={styles.ordersLink}>{t('rampOrders.entry')}</Text>
              </Touchable>
            </View>
            <RampWhichOneSheet
              forwardedRef={sheetRef}
              direction="onramp"
              p2pLimits={p2pLimits}
              directLimits={directLimits}
              p2pShown={p2pShown}
              directShown={bridgeShown}
              onViewLevel={openLevel}
            />
          </Screen>
        )
      }}
    </BridgeAvailability>
  )
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
    padding: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  stateContent: {
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.Thick24,
  },
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
  },
  rows: {
    gap: Spacing.Small12,
  },
  skeletonRow: {
    height: 72,
    borderRadius: Spacing.Small12,
  },
  loadingText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  link: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  linkContainer: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
  },
  ordersLinkTouchable: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
  ordersLink: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.primary,
  },
})
