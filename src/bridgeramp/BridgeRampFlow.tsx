import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { partyCanTransact } from 'src/bridgeramp/api'
import BridgeRampWithdraw, { PartySection } from 'src/bridgeramp/BridgeRampWithdraw'
import { ClientLimitsContext } from 'src/bridgeramp/limits'
import { fetchBridgeRampParty } from 'src/bridgeramp/saga'
import {
  bridgeRampDepositSelector,
  bridgeRampPartySelector,
  bridgeRampSwapSelector,
  bridgeRampWithdrawSelector,
} from 'src/bridgeramp/selectors'
import { useBridgeRampAvailability } from 'src/bridgeramp/useBridgeRampAvailability'
import { DirectWithdrawPrefill } from 'src/fiatExchanges/withdrawDraft'
import { DirectWithdrawPrefillContext } from 'src/fiatExchanges/withdrawPrefill'
import Screen from 'src/components/Screen'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import {
  bridgeSellInProgress,
  bridgeSellStep,
  retirarServiceStep,
} from 'src/fiatExchanges/rampSteps'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import ClientLevelCard from 'src/tucopramp/ClientLevelCard'
import { useClientLimits } from 'src/tucopramp/clientLimits'
import { USDC_RAMP_GATES } from 'src/usdcramp/gates'
import UsdcRampPanel from 'src/usdcramp/UsdcRampPanel'
import useMoneyFlowLeaving from 'src/navigator/useMoneyFlowLeaving'
import { pesosUnavailableText } from 'src/fiatExchanges/pesosUnavailable'

type Props = NativeStackScreenProps<StackParamList, Screens.BridgeRampFlow>

type FundingSource = 'copm' | 'usdc'

// A COPm withdrawal past the amount step owns the shared withdraw state, so the
// source can only change before one is opened or after it ends.
const SOURCE_SWITCHABLE = new Set(['idle', 'start_failed', 'completed', 'failed'])

// Withdraw statuses in which the amount step is on screen.
const WITHDRAW_AMOUNT_STEP = new Set(['idle', 'creating', 'start_failed'])

// TuCOP Ramp entry. The on-ramp (redesign v5 flow C) only checks the party here and then
// moves on to DepositReceiveChoice, or straight to DepositArrived when a payout is already
// waiting for the user's tap. The off-ramp is the withdraw flow below.
function BridgeRampFlow(props: Props) {
  return props.route.params.direction === 'onramp' ? (
    <DepositEntry {...props} />
  ) : (
    <WithdrawFlow prefill={props.route.params.prefill ?? null} />
  )
}

function DepositEntry({ navigation }: Props) {
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  // A deposit waiting for the user's tap, or one that finished and was not seen yet.
  const hasPending = useSelector((state) => {
    const deposit = bridgeRampDepositSelector(state)
    return !!deposit.pending || !!deposit.done
  })
  const canTransact = party.status === 'loaded' && !!party.value && partyCanTransact(party.value)

  useEffect(() => {
    dispatch(fetchBridgeRampParty())
  }, [])

  useEffect(() => {
    if (!canTransact) return
    navigation.replace(hasPending ? Screens.DepositArrived : Screens.DepositReceiveChoice)
  }, [canTransact])

  const { t } = useTranslation()
  // The account steps carry their own badge with the step count.
  const onboarding = party.status === 'loaded' && (party.needsOnboarding || !party.value)

  return (
    <Screen
      edges={['bottom']}
      padding="Regular16"
      keyboardAware
      keepEndInView={onboarding}
      contentContainerStyle={styles.content}
    >
      {!onboarding && <RampStepBadge action="buy" label={t('rampProviders.bridgeramp.name')} />}
      <PartySection />
    </Screen>
  )
}

// With SHOW_USDCRAMP_OFFRAMP on, the user can sell dollars instead: UsdcRampPanel settles
// their own USDC, no swap. A closed on-chain market only blocks the pesos withdraw when no
// other route priced the swap; the steps below say so then.
function WithdrawFlow({ prefill }: { prefill: DirectWithdrawPrefill | null }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  const usdcEnabled = getFeatureGate(USDC_RAMP_GATES.offramp)
  const withdrawStatus = useSelector((state) => bridgeRampWithdrawSelector(state).status)
  const withdrawCurrency = useSelector((state) => bridgeRampWithdrawSelector(state).currency)
  // A withdrawal already open (the home card, a restart) shows in the panel that opened it.
  const [source, setSource] = useState<FundingSource>(() => {
    if (!SOURCE_SWITCHABLE.has(withdrawStatus)) {
      return withdrawCurrency === 'dollars' ? 'usdc' : 'copm'
    }
    if (!usdcEnabled) return 'copm'
    return prefill?.currency === 'dollars' ? 'usdc' : 'copm'
  })
  const swap = useSelector(bridgeRampSwapSelector)
  const canSwitch = SOURCE_SWITCHABLE.has(withdrawStatus)
  // The swap that funds the payout is the money leaving the wallet; once it
  // is out (or may be), back must not reopen the filled-in steps before this.
  const inReview = withdrawStatus === 'review'
  useMoneyFlowLeaving({
    sending: inReview && (swap.status === 'submitting' || swap.status === 'broadcast'),
    moved:
      withdrawStatus === 'awaiting_payout' ||
      withdrawStatus === 'completed' ||
      // Only a payout update sets 'failed': the funds already left the wallet.
      withdrawStatus === 'failed' ||
      (inReview && swap.status === 'failed' && swap.errorCode === 'receipt_unknown'),
  })
  const clientLimits = useClientLimits('direct')
  // From Retirar the currency, the amount and the limits were settled in steps 1 to 3: this
  // screen only prepares, reviews and follows the withdrawal.
  const fromRetirar = !!prefill
  const showLevel = !fromRetirar && WITHDRAW_AMOUNT_STEP.has(withdrawStatus)
  // With the dollars gate off, a dollars withdrawal under way stays here through its result.
  const usdc = source === 'usdc' && (usdcEnabled || !WITHDRAW_AMOUNT_STEP.has(withdrawStatus))
  const availability = useBridgeRampAvailability(true)
  const oracleStale = availability.state === 'unavailable' || availability.state === 'error'
  // 'error' means the oracle could not be read at all (RPC down, offline),
  // which is not the same as being outside banking hours.
  const staleMessage =
    availability.state === 'error'
      ? getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
        ? t('rampProviders.bridgeramp.unreachable')
        : t('rampProviders.bridgeramp.unreachableNoAlternative')
      : pesosUnavailableText(t, 'offramp', { p2p: true })

  useEffect(() => {
    dispatch(fetchBridgeRampParty())
  }, [])

  // Before the withdrawal starts, an account that cannot transact yet (sign-up, pending
  // verification, loading) is the only thing on screen: no currency tabs, level card or amount.
  // The sign-up steps carry their own badge with the step count.
  const partyReady = party.status === 'loaded' && !!party.value && partyCanTransact(party.value)
  // The panels below fetch the party again on mount; once it was ready, a refetch must not
  // swap them out for the spinner, or each remount would fetch again.
  const partyWasReady = useRef(false)
  partyWasReady.current = partyWasReady.current || partyReady
  if (!partyReady && !partyWasReady.current && WITHDRAW_AMOUNT_STEP.has(withdrawStatus)) {
    const onboarding = party.status === 'loaded' && (party.needsOnboarding || !party.value)
    return (
      <Screen
        edges={['bottom']}
        padding="Regular16"
        keyboardAware
        keepEndInView={onboarding}
        contentContainerStyle={styles.content}
      >
        {!onboarding && (
          <RampStepBadge action="withdraw" label={t('rampProviders.bridgeramp.name')} />
        )}
        <PartySection />
      </Screen>
    )
  }

  return (
    <Screen
      edges={['bottom']}
      padding="Regular16"
      keyboardAware
      contentContainerStyle={styles.content}
    >
      {fromRetirar ? (
        <RampStepBadge
          action="withdraw"
          label={t('rampProviders.bridgeramp.name')}
          step={retirarServiceStep(bridgeSellInProgress(withdrawStatus))}
        />
      ) : (
        <RampStepBadge
          action="sell"
          label={t('rampProviders.bridgeramp.name')}
          step={bridgeSellStep(withdrawStatus)}
        />
      )}

      {usdcEnabled && !fromRetirar && (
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

      {/* Short level card and no explainer, so the amount fits a small phone without scroll. */}
      {showLevel && (
        <ClientLevelCard
          limits={clientLimits}
          services={['withdraw']}
          serviceName={t('rampProviders.bridgeramp.name')}
        />
      )}

      <ClientLimitsContext.Provider value={clientLimits}>
        <DirectWithdrawPrefillContext.Provider value={prefill}>
          {usdc ? (
            <UsdcRampPanel />
          ) : (
            <BridgeRampWithdraw oracleStale={oracleStale} staleMessage={staleMessage} />
          )}
        </DirectWithdrawPrefillContext.Provider>
      </ClientLimitsContext.Provider>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { paddingVertical: Spacing.Thick24 },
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
