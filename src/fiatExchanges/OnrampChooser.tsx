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
import Screen from 'src/components/Screen'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import Touchable from 'src/components/Touchable'
import ChooserRow from 'src/fiatExchanges/ChooserRow'
import { mergeHistory, p2pItem } from 'src/fiatExchanges/rampHistory'
import RampNoticeRow from 'src/fiatExchanges/RampNoticeRow'
import RampWhichOneSheet from 'src/fiatExchanges/RampWhichOneSheet'
import { useDirectHistory } from 'src/fiatExchanges/useDirectHistory'
import { useHasActiveP2POfframp } from 'src/fiatExchanges/useHasActiveP2POfframp'
import { useHasActiveP2POnramp } from 'src/fiatExchanges/useHasActiveP2POnramp'
import RampPinCancelled from 'src/fiatExchanges/RampPinCancelled'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import Help from 'src/icons/settings/Help'
import Clipboard from 'src/icons/ui/Clipboard'
import User from 'src/icons/user/User'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { levelRefusalShort, useClientLimitsState } from 'src/tucopramp/clientLimits'
import { unlockWallet } from 'src/tucopramp/unlock'
import { useP2POrderList } from 'src/tucopramp/useP2POrders'
import { USDC_RAMP_GATES } from 'src/usdcramp/gates'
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

// Recargar: one short row per service and one link. The wallet is unlocked on entry (s3-14) because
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
  // Recargar en Dolares keeps the ramp's USDC, so it needs no pesos price: with it on, only
  // the Pesos choice inside the flow closes (DepositReceiveChoice).
  const dollarsShown = getFeatureGate(USDC_RAMP_GATES.onramp)
  // The deposit account is persisted and only exists once the party could transact. The
  // party itself is not persisted: when this run already loaded it, it must still be able to
  // transact. TuCOP Ramp's own flow checks the party again before showing the key.
  const returning = !!deposit.account && (!party.value || partyCanTransact(party.value))

  const p2pLimits = useClientLimitsState('p2p', unlocked && p2pShown, p2pAttempt)
  const p2pOrders = useP2POrderList(p2pShown ? (unlocked ? true : null) : false)
  const directHistory = useDirectHistory(bridgeShown && returning, unlocked ? true : null)
  const hasActiveP2POfframp = useHasActiveP2POfframp(unlocked)
  const hasActiveP2POnramp = useHasActiveP2POnramp(unlocked && p2pShown)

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
  const p2pLevelRefusal = levelRefusalShort(t, p2pLimits.limits, 'p2p_onramp')

  return (
    <BridgeAvailability key={availabilityAttempt} enabled={bridgeShown && unlocked}>
      {(availability) => {
        // 'unavailable' is the pesos price closed outside banking hours: retrying does not help.
        const bridgeOffHours = availability.state === 'unavailable' && !dollarsShown
        const bridgeError = availability.state === 'error' && !dollarsShown
        const bridgeUnreachable = bridgeOffHours || bridgeError
        const loading =
          !unlocked ||
          (bridgeShown && availability.state === 'checking') ||
          (p2pShown && p2pLimits.status === 'loading')
        // Recargar is from a bank only: with both services off, or none reachable, there is
        // nothing to choose.
        const bothOff = !bridgeShown && !p2pShown
        const noneUsable =
          bothOff || ((!bridgeShown || bridgeUnreachable) && (!p2pShown || p2pUnreachable))

        if (unlocked && !loading && noneUsable) {
          const noneBody = bothOff
            ? t('rampProviders.v5.none.body')
            : bridgeShown && bridgeOffHours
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
          const canRetry = !bothOff && !(bridgeShown && bridgeOffHours && !p2pShown)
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
                {canRetry ? (
                  <Button
                    text={t('common.retry')}
                    onPress={() => {
                      setAvailabilityAttempt((value) => value + 1)
                      setP2pAttempt((value) => value + 1)
                    }}
                    type={BtnTypes.PRIMARY}
                    size={BtnSizes.FULL}
                    testID="ramp-provider-none/Retry"
                  />
                ) : (
                  <Button
                    text={t('rampProviders.v5.none.home')}
                    onPress={() => navigateHome()}
                    type={BtnTypes.PRIMARY}
                    size={BtnSizes.FULL}
                    testID="ramp-provider-none/Home"
                  />
                )}
              </StickyCtaBottom>
            </Screen>
          )
        }

        const bridgeRow = bridgeShown ? (
          <ChooserRow
            key="bridge"
            testID="ramp-provider-bridgeramp"
            icon={<User color={Colors.primary} size={20} />}
            serviceName={t('rampProviders.bridgeramp.name')}
            pill={lastBuy?.ramp === 'direct' ? t('rampProviders.v5.lastUsed') : null}
            body=""
            summary={
              returning
                ? t('rampProviders.v5.direct.lineReturning')
                : t('rampProviders.v5.direct.line')
            }
            disabledPill={t('rampProviders.v5.unavailable')}
            disabledReason={
              bridgeOffHours
                ? t('rampProviders.v5.pesosNotNow')
                : bridgeError
                  ? t('rampProviders.v5.notResponding')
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
        ) : null
        const p2pRow = p2pShown ? (
          <ChooserRow
            key="p2p"
            testID="ramp-provider-tucopramp"
            icon={<Clipboard color={Colors.primary} size={20} />}
            serviceName={t('rampProviders.tucopramp.name')}
            pill={lastBuy?.ramp === 'p2p' ? t('rampProviders.v5.lastUsed') : null}
            body=""
            summary={t('rampProviders.v5.p2p.line')}
            disabledPill={t('rampProviders.v5.unavailable')}
            disabledReason={p2pUnreachable ? t('rampProviders.v5.notResponding') : p2pLevelRefusal}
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
        ) : null
        // With one service unavailable the usable one goes first; otherwise today's order.
        const p2pFirst =
          bridgeShown && p2pShown && bridgeUnreachable && !p2pUnreachable && !p2pLevelRefusal
        const rows = p2pFirst ? [p2pRow, bridgeRow] : [bridgeRow, p2pRow]

        return (
          <Screen edges={['bottom']} padding={0}>
            <View style={styles.content}>
              <Text style={styles.title}>{t('rampProviders.chooser.onramp.title')}</Text>

              {/* The way back into an open purchase (the proof still to send), whatever the
                  level says now: the P2P row can be closed. */}
              {hasActiveP2POnramp ? (
                <RampNoticeRow
                  title={t('rampProviders.resumeOnramp.title')}
                  cta={t('rampProviders.resumeOnramp.cta')}
                  onPress={() =>
                    openAfterPin(
                      () => navigate(Screens.TuCOPRampOnrampFlow),
                      t('rampProviders.tucopramp.name')
                    )
                  }
                  testID="ramp-resume-onramp"
                />
              ) : null}

              {hasActiveP2POfframp ? (
                <RampNoticeRow
                  title={t('rampProviders.resumeOfframp.title')}
                  cta={t('rampProviders.resumeOfframp.cta')}
                  onPress={() =>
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
                <View style={styles.rows}>{rows}</View>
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
            </View>
            <RampWhichOneSheet
              forwardedRef={sheetRef}
              direction="onramp"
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
    padding: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
  stateContent: {
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.Regular16,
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
})
