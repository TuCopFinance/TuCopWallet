import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import {
  BridgeRampAvailability,
  useBridgeRampAvailability,
} from 'src/bridgeramp/useBridgeRampAvailability'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import {
  RAMP_PROVIDERS,
  RampDirection,
  RampProviderDefinition,
} from 'src/fiatExchanges/rampProviders'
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
import {
  offrampActiveCheckStatusSelector,
  offrampActiveOrderIdSelector,
  offrampStatusSelector,
} from 'src/tucopramp/selectors'
import { OfframpFlowStatus } from 'src/tucopramp/slice'

type Props = NativeStackScreenProps<StackParamList, Screens.SelectRampProvider>

type RampAction = 'buy' | 'sell' | 'pay'

const ACTION_DIRECTION: Record<Exclude<RampAction, 'pay'>, RampDirection> = {
  buy: 'onramp',
  sell: 'offramp',
}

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

function actionsFor(provider: RampProviderDefinition): Record<RampAction, boolean> {
  return {
    buy: getFeatureGate(provider.gate.onramp),
    sell: getFeatureGate(provider.gate.offramp),
    // Paying a third party's Bre-B key only exists on TuCOP Ramp, behind the
    // same gate as the pay screen.
    pay: provider.requiresCopmOracle && getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP),
  }
}

// One screen for both home entries (withdraw and deposit): the two ramps,
// each with its own Comprar / Vender (and Pagar on TuCOP Ramp) buttons. The
// route direction is only kept for analytics.
function SelectRampProvider({ route }: Props) {
  const { t } = useTranslation()
  const direction: RampDirection = route.params?.direction ?? 'offramp'
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0)

  const providers = [...RAMP_PROVIDERS]
    .sort((a, b) => Number(b.requiresCopmOracle) - Number(a.requiresCopmOracle))
    .map((provider) => ({
      provider,
      actions: actionsFor(provider),
    }))
  const isEnabled = (actions: Record<RampAction, boolean>) =>
    actions.buy || actions.sell || actions.pay
  const bridgeEnabled = providers.some(
    ({ provider, actions }) => provider.requiresCopmOracle && isEnabled(actions)
  )
  const p2pShown = providers.some(
    ({ provider, actions }) => !provider.requiresCopmOracle && isEnabled(actions)
  )
  const anyEnabled = providers.some(({ actions }) => isEnabled(actions))
  const hasActiveP2POfframp = useHasActiveP2POfframp()

  useEffect(() => {
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_open, { direction })
  }, [direction])

  return (
    <Screen edges={['bottom']} padding={0}>
      <View style={styles.content}>
        <Text style={styles.title}>{t('rampProviders.title')}</Text>

        {hasActiveP2POfframp && (
          <InLineNotification
            variant={NotificationVariant.Info}
            title={t('rampProviders.resumeOfframp.title')}
            description={t('rampProviders.resumeOfframp.description')}
            ctaLabel={t('rampProviders.resumeOfframp.cta')}
            onPressCta={() => navigate(Screens.TuCOPRampOfframpFlow)}
            style={styles.resumeBanner}
            testID="ramp-resume-offramp"
          />
        )}

        <BridgeAvailability key={availabilityAttempt} enabled={bridgeEnabled}>
          {(availability) => (
            <>
              {providers.map(({ provider, actions }) => (
                <RampCard
                  key={provider.id}
                  provider={provider}
                  actions={actions}
                  availability={
                    provider.requiresCopmOracle && isEnabled(actions) ? availability : null
                  }
                  p2pShown={p2pShown}
                  onRetryAvailability={() => setAvailabilityAttempt((attempt) => attempt + 1)}
                />
              ))}
            </>
          )}
        </BridgeAvailability>

        {!anyEnabled && (
          <Text style={styles.empty} testID="ramp-provider-none">
            {t('rampProviders.noneAvailable')}
          </Text>
        )}

        {anyEnabled && (
          <Text
            style={styles.ordersLink}
            onPress={() => navigate(Screens.TuCOPRampOrdersScreen)}
            accessibilityRole="button"
            testID="ramp-orders"
          >
            {t('rampOrders.entry')}
          </Text>
        )}
      </View>
    </Screen>
  )
}

function RampCard({
  provider,
  actions,
  availability,
  p2pShown,
  onRetryAvailability,
}: {
  provider: RampProviderDefinition
  actions: Record<RampAction, boolean>
  availability: BridgeRampAvailability | null
  p2pShown: boolean
  onRetryAvailability: () => void
}) {
  const { t } = useTranslation()
  const enabled = actions.buy || actions.sell || actions.pay
  const checking = availability?.state === 'checking'
  const failed = availability?.state === 'error'
  const blocked = !enabled || availability?.state === 'unavailable' || failed

  const onAction = (action: RampAction) => {
    if (checking || blocked) return
    if (action === 'pay') {
      navigate(Screens.BridgeRampPay)
      return
    }
    const direction = ACTION_DIRECTION[action]
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_select, {
      ramp: provider.analyticsId,
      direction,
    })
    if (provider.id === 'bridgeramp') {
      navigate(Screens.BridgeRampFlow, { direction })
    } else if (direction === 'offramp') {
      navigate(Screens.TuCOPRampOfframpFlow)
    } else {
      navigate(Screens.TuCOPRampOnrampFlow)
    }
  }

  const shownActions = (['buy', 'sell', 'pay'] as RampAction[]).filter((action) => actions[action])

  return (
    <View
      style={[styles.providerCard, blocked && styles.providerCardBlocked]}
      testID={`ramp-provider-${provider.id}`}
    >
      <View style={styles.providerRow}>
        <View style={[styles.providerLogo, styles.providerLogoTucop]}>
          <Text style={styles.providerLogoText} numberOfLines={1}>
            {t(`${provider.i18nKey}.logo`)}
          </Text>
        </View>
        <View style={styles.providerInfo}>
          <Text style={styles.providerName}>{t(`${provider.i18nKey}.name`)}</Text>
          <Text style={styles.providerSubtitle}>{t(`${provider.i18nKey}.assets`)}</Text>
        </View>
        {checking && (
          <ActivityIndicator size="small" testID={`ramp-provider-${provider.id}-checking`} />
        )}
      </View>
      <View style={styles.badgeRow}>
        <Text style={styles.badge}>{t(`${provider.i18nKey}.timing`)}</Text>
        <Text style={styles.badge}>{t(`${provider.i18nKey}.cost`)}</Text>
      </View>
      {(['buy', 'sell', 'firstTime'] as const).map((row) => (
        <View key={row} style={styles.detailRow}>
          <Text style={styles.detailLabel}>{t(`rampProviders.rows.${row}`)}</Text>
          <Text style={styles.detailText}>{t(`${provider.i18nKey}.rows.${row}`)}</Text>
        </View>
      ))}
      {!enabled && (
        <Text style={styles.blockedNote} testID={`ramp-provider-${provider.id}-coming-soon`}>
          {t('rampProviders.comingSoon')}
        </Text>
      )}
      {enabled && blocked && (
        <Text style={styles.blockedNote} testID={`ramp-provider-${provider.id}-blocked`}>
          {failed
            ? t(
                p2pShown
                  ? 'rampProviders.bridgeramp.unreachable'
                  : 'rampProviders.bridgeramp.unreachableNoAlternative'
              )
            : t(
                p2pShown
                  ? 'rampProviders.bridgeramp.outsideHours'
                  : 'rampProviders.bridgeramp.outsideHoursNoAlternative'
              )}
        </Text>
      )}
      {failed && (
        <Text
          style={styles.retryLink}
          onPress={onRetryAvailability}
          accessibilityRole="button"
          testID={`ramp-provider-${provider.id}-retry`}
        >
          {t('rampProviders.retry')}
        </Text>
      )}
      <View style={styles.actionRow}>
        {shownActions.map((action) => {
          const disabled = checking || blocked
          return (
            <TouchableOpacity
              key={action}
              style={[styles.actionButton, disabled && styles.actionButtonDisabled]}
              onPress={() => onAction(action)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityState={{ disabled }}
              testID={`ramp-provider-${provider.id}-${action}`}
            >
              <Text style={styles.actionLabel}>{t(`rampProviders.actions.${action}`)}</Text>
            </TouchableOpacity>
          )
        })}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
    padding: Spacing.Thick24,
  },
  title: {
    ...typeScale.titleMedium,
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
  providerCard: {
    padding: Spacing.Regular16,
    borderRadius: Spacing.Small12,
    borderWidth: 1,
    borderColor: Colors.gray2,
    backgroundColor: Colors.white,
    marginBottom: Spacing.Regular16,
    gap: Spacing.Small12,
  },
  providerCardBlocked: {
    opacity: 0.6,
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  providerLogo: {
    width: 40,
    height: 40,
    borderRadius: Spacing.Smallest8,
  },
  providerLogoTucop: {
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  providerLogoText: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.white,
  },
  providerInfo: {
    flex: 1,
    marginLeft: Spacing.Small12,
  },
  providerName: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  providerSubtitle: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: 2,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.Smallest8,
  },
  badge: {
    ...typeScale.labelSmall,
    color: Colors.black,
    backgroundColor: Colors.gray1,
    borderRadius: Spacing.Smallest8,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
  },
  detailRow: {
    flexDirection: 'row',
    gap: Spacing.Smallest8,
  },
  detailLabel: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
    width: 84,
  },
  detailText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    flex: 1,
  },
  blockedNote: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  retryLink: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
    alignSelf: 'flex-start',
  },
  actionRow: {
    flexDirection: 'row',
    gap: Spacing.Smallest8,
  },
  actionButton: {
    flex: 1,
    height: 40,
    borderRadius: 100,
    borderWidth: 1,
    borderColor: Colors.gray2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButtonDisabled: {
    opacity: 0.5,
  },
  actionLabel: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  ordersLink: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.primary,
    marginTop: Spacing.Smallest8,
    alignSelf: 'center',
  },
})

export default SelectRampProvider
