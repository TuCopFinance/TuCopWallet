import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import {
  BridgeRampAvailability,
  useBridgeRampAvailability,
} from 'src/bridgeramp/useBridgeRampAvailability'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import Touchable from 'src/components/Touchable'
import {
  RAMP_PROVIDERS,
  RampDirection,
  RampProviderDefinition,
} from 'src/fiatExchanges/rampProviders'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { checkActiveOfframpOrder } from 'src/tucopramp/saga'
import { unlockWallet } from 'src/tucopramp/unlock'
import { walletAddressSelector } from 'src/web3/selectors'
import {
  offrampActiveCheckStatusSelector,
  offrampActiveOrderIdSelector,
  offrampStatusSelector,
} from 'src/tucopramp/selectors'
import { OfframpFlowStatus } from 'src/tucopramp/slice'

type Props = NativeStackScreenProps<StackParamList, Screens.SelectRampProvider>

// Local off-ramp statuses that mean a TuCOP Ramp P2P withdrawal is still
// moving (same buckets checkActiveOfframpOrder treats as active).
const ACTIVE_OFFRAMP_STATUSES: OfframpFlowStatus[] = [
  'awaiting-deposit',
  'deposit-confirmed',
  'processing',
]

// True when the user has a TuCOP Ramp P2P withdrawal in flight, either known
// locally or reported by the server through checkActiveOfframpOrder.
function useHasActiveP2POfframp() {
  const dispatch = useDispatch()
  const activeCheckStatus = useSelector(offrampActiveCheckStatusSelector)
  const activeOrderId = useSelector(offrampActiveOrderIdSelector)
  const offrampStatus = useSelector(offrampStatusSelector)

  useEffect(() => {
    dispatch(checkActiveOfframpOrder())
  }, [])

  return (
    (activeCheckStatus === 'done' && !!activeOrderId) ||
    ACTIVE_OFFRAMP_STATUSES.includes(offrampStatus)
  )
}

// Owns the TuCOP Ramp availability check. Remounting it (new `key`) restarts
// the check right away, which is how the error state retries without waiting
// for the next poll.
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

// TuCOP Ramp first, then P2P.
const ORDERED_PROVIDERS = [...RAMP_PROVIDERS].sort(
  (a, b) => Number(b.requiresCopmOracle) - Number(a.requiresCopmOracle)
)

// One screen per home entry: Comprar (onramp) or Vender (offramp). Each ramp
// whose gate is on for that direction is one row that opens its flow. Paying
// a third party's Bre-B key stays here as a third row until its final place
// is decided; it lives on TuCOP Ramp, so it shares that ramp's availability.
function SelectRampProvider({ route, navigation }: Props) {
  const { t } = useTranslation()
  const direction: RampDirection = route.params?.direction ?? 'offramp'
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0)
  const hasActiveP2POfframp = useHasActiveP2POfframp()
  const walletAddress = useSelector(walletAddressSelector)
  const unlocking = useRef(false)

  const shownProviders = ORDERED_PROVIDERS.filter((provider) =>
    getFeatureGate(provider.gate[direction])
  )
  const bridgeShown = shownProviders.some((provider) => provider.requiresCopmOracle)
  const payShown = getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)
  const anyShown = shownProviders.length > 0 || payShown

  useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: t(`rampProviders.chooser.${direction}.header`) ?? '' })
  }, [navigation, direction])

  useEffect(() => {
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_open, { direction })
  }, [direction])

  // Every flow opened from here signs on mount, so the PIN is asked first: a
  // cancelled PIN keeps the user on this screen with nothing signed.
  const openAfterPin = (open: () => void) => {
    if (unlocking.current) return
    unlocking.current = true
    unlockWallet(walletAddress)
      .then((unlocked) => {
        if (unlocked) open()
      })
      .finally(() => {
        unlocking.current = false
      })
  }

  const openRamp = (provider: RampProviderDefinition) => {
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_select, {
      ramp: provider.analyticsId,
      direction,
    })
    openAfterPin(() => {
      if (provider.id === 'bridgeramp') {
        navigate(Screens.BridgeRampFlow, { direction })
      } else if (direction === 'offramp') {
        navigate(Screens.TuCOPRampOfframpFlow)
      } else {
        navigate(Screens.TuCOPRampOnrampFlow)
      }
    })
  }

  return (
    <Screen edges={['bottom']} padding={0}>
      <View style={styles.content}>
        <Text style={styles.title}>{t(`rampProviders.chooser.${direction}.title`)}</Text>

        {hasActiveP2POfframp && (
          <InLineNotification
            variant={NotificationVariant.Info}
            title={t('rampProviders.resumeOfframp.title')}
            description={t('rampProviders.resumeOfframp.description')}
            ctaLabel={t('rampProviders.resumeOfframp.cta')}
            onPressCta={() => openAfterPin(() => navigate(Screens.TuCOPRampOfframpFlow))}
            style={styles.resumeBanner}
            testID="ramp-resume-offramp"
          />
        )}

        <BridgeAvailability key={availabilityAttempt} enabled={bridgeShown || payShown}>
          {(availability) => {
            const checking = availability.state === 'checking'
            const failed = availability.state === 'error'
            const bridgeBlocked = availability.state === 'unavailable' || failed
            const bridgeNote = failed
              ? t('rampProviders.unreachableShort')
              : bridgeBlocked
                ? t('rampProviders.unavailableHours')
                : null
            const retry = failed ? (
              <Text
                style={styles.retryLink}
                onPress={() => setAvailabilityAttempt((attempt) => attempt + 1)}
                accessibilityRole="button"
                testID="ramp-provider-bridgeramp-retry"
              >
                {t('rampProviders.retry')}
              </Text>
            ) : null
            return (
              <>
                {shownProviders.map((provider) => {
                  const isBridge = provider.requiresCopmOracle
                  return (
                    <ChooserRow
                      key={provider.id}
                      testID={`ramp-provider-${provider.id}`}
                      title={t(`${provider.i18nKey}.name`)}
                      line={t(`${provider.i18nKey}.line`)}
                      note={isBridge ? bridgeNote : null}
                      checking={isBridge && checking}
                      disabled={isBridge && bridgeBlocked}
                      onPress={() => openRamp(provider)}
                      footer={isBridge ? retry : null}
                    />
                  )
                })}
                {payShown && (
                  <ChooserRow
                    testID="ramp-provider-pay"
                    title={t('rampProviders.pay.title')}
                    line={t('rampProviders.pay.line')}
                    note={bridgeNote}
                    checking={checking}
                    disabled={bridgeBlocked}
                    onPress={() => openAfterPin(() => navigate(Screens.BridgeRampPay))}
                    footer={bridgeShown ? null : retry}
                  />
                )}
              </>
            )
          }}
        </BridgeAvailability>

        {!anyShown && (
          <Text style={styles.empty} testID="ramp-provider-none">
            {t('rampProviders.noneAvailable')}
          </Text>
        )}

        {anyShown && (
          <Touchable
            onPress={() => navigate(Screens.TuCOPRampOrdersScreen)}
            accessibilityRole="button"
            testID="ramp-orders"
            style={styles.ordersLinkTouchable}
          >
            <Text style={styles.ordersLink}>{t('rampOrders.entry')}</Text>
          </Touchable>
        )}
      </View>
    </Screen>
  )
}

function ChooserRow({
  testID,
  title,
  line,
  note,
  checking,
  disabled,
  onPress,
  footer,
}: {
  testID: string
  title: string
  line: string
  note: string | null
  checking: boolean
  disabled: boolean
  onPress: () => void
  footer: React.ReactNode
}) {
  const inactive = checking || disabled
  return (
    <View style={styles.rowContainer}>
      <Touchable
        onPress={onPress}
        disabled={inactive}
        accessibilityRole="button"
        accessibilityState={{ disabled: inactive, busy: checking }}
        testID={testID}
        borderRadius={Spacing.Small12}
      >
        <View style={[styles.row, disabled && styles.rowDisabled]}>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>{title}</Text>
            <Text style={styles.rowLine}>{line}</Text>
            {!!note && (
              <Text style={styles.rowLine} testID={`${testID}-note`}>
                {note}
              </Text>
            )}
          </View>
          {checking ? (
            <ActivityIndicator size="small" testID={`${testID}-checking`} />
          ) : disabled ? null : (
            <ForwardChevron height={12} color={Colors.gray3} />
          )}
        </View>
      </Touchable>
      {footer}
    </View>
  )
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
    padding: Spacing.Thick24,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
    marginBottom: Spacing.Thick24,
  },
  resumeBanner: {
    marginBottom: Spacing.Regular16,
  },
  empty: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  rowContainer: {
    marginBottom: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    padding: Spacing.Regular16,
    borderRadius: Spacing.Small12,
    borderWidth: 1,
    borderColor: Colors.gray2,
    backgroundColor: Colors.white,
    gap: Spacing.Small12,
  },
  rowDisabled: {
    opacity: 0.5,
  },
  rowText: {
    flex: 1,
    gap: Spacing.Tiny4,
  },
  rowTitle: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  rowLine: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  retryLink: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
    alignSelf: 'flex-start',
    paddingVertical: Spacing.Smallest8,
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

export default SelectRampProvider
