import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import BridgeRampDeposit from 'src/bridgeramp/BridgeRampDeposit'
import BridgeRampWithdraw from 'src/bridgeramp/BridgeRampWithdraw'
import { useBridgeRampAvailability } from 'src/bridgeramp/useBridgeRampAvailability'
import Screen from 'src/components/Screen'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import { bridgeRampDepositSelector, bridgeRampWithdrawSelector } from 'src/bridgeramp/selectors'
import RampStepBadge, { RampTitle } from 'src/fiatExchanges/RampStepBadge'
import { bridgeBuyStep, bridgeSellStep } from 'src/fiatExchanges/rampSteps'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import ClientLevelCard from 'src/tucopramp/ClientLevelCard'
import { useClientLimits } from 'src/tucopramp/clientLimits'
import { ClientLimitsContext } from 'src/bridgeramp/limits'
import { USDC_RAMP_GATES } from 'src/usdcramp/gates'
import UsdcRampPanel from 'src/usdcramp/UsdcRampPanel'

type Props = NativeStackScreenProps<StackParamList, Screens.BridgeRampFlow>

type FundingSource = 'copm' | 'usdc'

// A COPm withdrawal past the amount step owns the shared withdraw state, so the
// source can only change before one is opened or after it ends.
const SOURCE_SWITCHABLE = new Set(['idle', 'start_failed', 'completed', 'failed'])

// Withdraw statuses in which the amount step is on screen.
const WITHDRAW_AMOUNT_STEP = new Set(['idle', 'creating', 'start_failed'])

// TuCOP Ramp (powered by Bridge) entry screen: the off-ramp (BridgeRampWithdraw) or the on-ramp
// (BridgeRampDeposit) under a shared header. With SHOW_USDCRAMP_* on, the user
// can pick dollars instead: UsdcRampPanel settles their own USDC, no swap. Gated by SHOW_BRIDGERAMP_*; the
// provider card only reaches this screen while the COPm oracle is fresh, and
// the notice below covers it going stale in-flow.
function BridgeRampFlow({ route }: Props) {
  const { t } = useTranslation()
  const direction = route.params.direction
  const usdcEnabled = getFeatureGate(USDC_RAMP_GATES[direction])
  const [source, setSource] = useState<FundingSource>('copm')
  const withdrawStatus = useSelector((state) => bridgeRampWithdrawSelector(state).status)
  const canSwitch = direction === 'onramp' || SOURCE_SWITCHABLE.has(withdrawStatus)
  const depositConverting = useSelector((state) => !!bridgeRampDepositSelector(state).pending)
  const depositStatus = useSelector((state) => bridgeRampDepositSelector(state).status)
  const clientLimits = useClientLimits('direct')
  const showLevel =
    direction === 'offramp' ? WITHDRAW_AMOUNT_STEP.has(withdrawStatus) : !depositConverting
  const usdc = usdcEnabled && source === 'usdc'
  const availability = useBridgeRampAvailability(true)
  const oracleStale = availability.state === 'unavailable' || availability.state === 'error'
  // 'error' means the oracle could not be read at all (RPC down, offline),
  // which is not the same as being outside banking hours.
  const staleMessage =
    availability.state === 'error'
      ? t('rampProviders.bridgeramp.unreachable')
      : t('rampProviders.bridgeramp.outsideHours')

  return (
    <Screen
      edges={['bottom']}
      padding="Thick24"
      keyboardAware
      contentContainerStyle={styles.content}
    >
      <RampTitle action={direction === 'offramp' ? 'sell' : 'buy'} style={styles.title} />
      <RampStepBadge
        action={direction === 'offramp' ? 'sell' : 'buy'}
        step={
          usdc
            ? null
            : direction === 'offramp'
              ? bridgeSellStep(withdrawStatus)
              : bridgeBuyStep(depositStatus)
        }
      />

      {usdcEnabled && (
        <View
          style={styles.sourceRow}
          accessibilityRole="radiogroup"
          accessibilityLabel={t('usdcRamp.source.label')}
        >
          {(['copm', 'usdc'] as const).map((option) => {
            const selected = source === option
            return (
              <TouchableOpacity
                key={option}
                style={[styles.sourceOption, selected && styles.sourceOptionSelected]}
                onPress={() => setSource(option)}
                disabled={!canSwitch}
                accessibilityRole="radio"
                accessibilityState={{ selected, disabled: !canSwitch }}
                testID={`bridgeramp-source-${option}`}
              >
                <Text style={[styles.sourceText, selected && styles.sourceTextSelected]}>
                  {t(`usdcRamp.source.${option}`)}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>
      )}

      <Text style={styles.body}>
        {t(usdc ? `usdcRamp.${direction}.explainer` : `bridgeramp.${direction}.explainer`)}
      </Text>

      {showLevel && (
        <ClientLevelCard
          limits={clientLimits}
          services={[direction === 'offramp' ? 'withdraw' : 'deposit']}
        />
      )}

      <ClientLimitsContext.Provider value={clientLimits}>
        {usdc ? (
          <UsdcRampPanel direction={direction} />
        ) : (
          <>
            {oracleStale && (
              <InLineNotification
                variant={NotificationVariant.Warning}
                description={staleMessage}
                style={styles.notice}
                testID="bridgeramp-oracle-stale"
              />
            )}

            {direction === 'offramp' ? (
              <BridgeRampWithdraw oracleStale={oracleStale} />
            ) : (
              <BridgeRampDeposit />
            )}
          </>
        )}
      </ClientLimitsContext.Provider>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { paddingVertical: Spacing.Thick24 },
  title: { ...typeScale.titleMedium, color: Colors.black, marginBottom: Spacing.Small12 },
  body: { ...typeScale.bodyMedium, color: Colors.gray4, marginBottom: Spacing.Thick24 },
  notice: { marginBottom: Spacing.Regular16 },
  sourceRow: {
    flexDirection: 'row',
    backgroundColor: Colors.gray1,
    borderRadius: Spacing.Thick24,
    padding: Spacing.Tiny4,
    gap: Spacing.Tiny4,
    marginBottom: Spacing.Regular16,
  },
  sourceOption: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.Smallest8,
    borderRadius: Spacing.Regular16,
  },
  sourceOptionSelected: { backgroundColor: Colors.white },
  sourceText: { ...typeScale.labelSemiBoldSmall, color: Colors.gray4 },
  sourceTextSelected: { color: Colors.primary },
})

export default BridgeRampFlow
