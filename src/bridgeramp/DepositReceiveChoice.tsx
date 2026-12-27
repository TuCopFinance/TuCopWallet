import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { DEPOSIT_PROBE_USDC, useDepositRoute } from 'src/bridgeramp/depositRoute'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import Touchable from 'src/components/Touchable'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import { BRIDGE_BUY_STEPS } from 'src/fiatExchanges/rampSteps'
import { pesosUnavailableText } from 'src/fiatExchanges/pesosUnavailable'
import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { getFeatureGate } from 'src/statsig'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useSelector } from 'src/redux/hooks'
import { useTokenInfo } from 'src/tokens/hooks'
import { walletAddressSelector } from 'src/web3/selectors'
import { USDC_RAMP_GATES } from 'src/usdcramp/gates'
import networkConfig from 'src/web3/networkConfig'

export type DepositReceive = 'pesos' | 'dollars'

type Props = NativeStackScreenProps<StackParamList, Screens.DepositReceiveChoice>

// Recargar con Rampa Externa, step 1 of 3: what the deposit turns into. Pesos needs a
// route that prices the conversion now (a test quote that signs nothing); Dolares keeps
// the ramp's USDC. With Pesos as the
// only option the step is skipped and the key screen counts from 1.
export default function DepositReceiveChoice({ navigation }: Props) {
  const { t } = useTranslation()
  const dollarsShown = getFeatureGate(USDC_RAMP_GATES.onramp)
  const [attempt, setAttempt] = useState(0)
  const walletAddress = useSelector(walletAddressSelector)
  const probe = useDepositRoute(walletAddress, DEPOSIT_PROBE_USDC, undefined, attempt)
  const pesosClosed = probe.state === 'unavailable' || probe.state === 'error'
  const checking = probe.state === 'idle' || probe.state === 'loading'
  const onlyPesos = !dollarsShown && probe.state === 'ready'
  const [picked, setPicked] = useState<DepositReceive | null>(null)
  const selected: DepositReceive | null =
    picked === 'pesos' && pesosClosed
      ? dollarsShown
        ? 'dollars'
        : null
      : (picked ?? (pesosClosed ? (dollarsShown ? 'dollars' : null) : 'pesos'))
  const copm = useTokenInfo(networkConfig.copmTokenId)
  const usdc = useTokenInfo(networkConfig.usdcTokenId)

  useEffect(() => {
    if (!onlyPesos) return
    AppAnalytics.track(FiatExchangeEvents.ramp_deposit_receive_choice, { receive: 'pesos' })
    navigation.replace(Screens.DepositKey, { receive: 'pesos', skippedChoice: true })
  }, [onlyPesos])

  if (!dollarsShown && (checking || onlyPesos)) {
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.stateContent}>
          <ActivityIndicator
            size="large"
            color={Colors.primary}
            testID="deposit-receive-checking"
          />
        </View>
      </Screen>
    )
  }

  if (pesosClosed && !dollarsShown) {
    // A quote we could not get is a network problem worth retrying; no route at all
    // gets the same answer for a while.
    const unreachable = probe.state === 'error'
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.stateContent}>
          <StateCard
            variant={unreachable ? 'error' : 'warning'}
            title={
              unreachable
                ? t('bridgeramp.v5.receive.priceErrorTitle')
                : t('rampProviders.v5.none.title')
            }
            subtitle={
              unreachable
                ? t('bridgeramp.v5.receive.priceErrorBody')
                : pesosUnavailableText(t, 'onramp')
            }
            testID="deposit-receive-closed"
          />
        </View>
        <StickyCtaBottom>
          {unreachable ? (
            <Button
              text={t('common.retry')}
              onPress={() => setAttempt((n) => n + 1)}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="deposit-receive-closed/Retry"
            />
          ) : (
            <Button
              text={t('done')}
              onPress={() => navigateHome()}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="deposit-receive-closed/Done"
            />
          )}
        </StickyCtaBottom>
      </Screen>
    )
  }

  const onContinue = () => {
    if (!selected) return
    AppAnalytics.track(FiatExchangeEvents.ramp_deposit_receive_choice, { receive: selected })
    navigation.navigate(Screens.DepositKey, { receive: selected })
  }

  return (
    <Screen edges={['bottom']} padding={0}>
      <View style={styles.content}>
        <RampStepBadge
          action="buy"
          label={t('rampProviders.bridgeramp.name')}
          step={{ step: 1, total: BRIDGE_BUY_STEPS }}
        />
        <Text style={styles.title}>{t('bridgeramp.v5.receive.title')}</Text>
        <Text style={styles.subtitle}>{t('bridgeramp.v5.receive.subtitle')}</Text>
        <View accessibilityRole="radiogroup" style={styles.options}>
          <ReceiveOption
            label={t('assets.pesos')}
            body={
              pesosClosed
                ? t('pesosUnavailable.receiveDollars')
                : t('bridgeramp.v5.receive.pesosBody')
            }
            icon={copm ? <TokenIcon token={copm} size={IconSize.MEDIUM} /> : null}
            selected={selected === 'pesos'}
            disabled={pesosClosed}
            pill={pesosClosed ? t('bridgeramp.v5.receive.closedNow') : null}
            onPress={() => setPicked('pesos')}
            testID="deposit-receive-pesos"
          />
          {dollarsShown ? (
            <ReceiveOption
              label={t('assets.dollars')}
              body={t('bridgeramp.v5.receive.dollarsBody')}
              icon={usdc ? <TokenIcon token={usdc} size={IconSize.MEDIUM} /> : null}
              selected={selected === 'dollars'}
              disabled={false}
              pill={null}
              onPress={() => setPicked('dollars')}
              testID="deposit-receive-dollars"
            />
          ) : null}
        </View>
      </View>
      <StickyCtaBottom>
        <Button
          text={t('continue')}
          onPress={onContinue}
          disabled={!selected}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="deposit-receive-continue"
        />
      </StickyCtaBottom>
    </Screen>
  )
}

function ReceiveOption({
  label,
  body,
  icon,
  selected,
  disabled,
  pill,
  onPress,
  testID,
}: {
  label: string
  body: string
  icon: React.ReactNode
  selected: boolean
  disabled: boolean
  pill: string | null
  onPress: () => void
  testID: string
}) {
  return (
    <Touchable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={[label, pill, body].filter(Boolean).join('. ')}
      style={[styles.option, selected && styles.optionSelected]}
      testID={testID}
    >
      <View style={styles.optionRow}>
        {icon}
        <View style={styles.optionTexts}>
          <View style={styles.optionLabelRow} testID={`${testID}-labelRow`}>
            <Text style={[styles.optionLabel, disabled && styles.optionDisabled]}>{label}</Text>
            {pill ? (
              <View style={styles.pill}>
                <Text style={styles.pillText}>{pill}</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.optionBody}>{body}</Text>
        </View>
        <View style={[styles.radio, selected && styles.radioSelected]}>
          {selected ? <View style={styles.radioDot} /> : null}
        </View>
      </View>
    </Touchable>
  )
}

const RADIO = 22

const styles = StyleSheet.create({
  content: { flex: 1, padding: Spacing.Regular16, gap: Spacing.Small12 },
  stateContent: { flex: 1, justifyContent: 'center', padding: Spacing.Regular16 },
  title: { ...typeScale.titleMedium, color: Colors.black },
  subtitle: { ...typeScale.bodyMedium, color: Colors.gray4 },
  options: { gap: Spacing.Small12, marginTop: Spacing.Small12 },
  option: {
    minHeight: 64,
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: Spacing.Small12,
    padding: Spacing.Regular16,
    justifyContent: 'center',
  },
  optionSelected: { borderColor: Colors.primary },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Small12 },
  optionTexts: { flex: 1 },
  // Wraps so a long pill drops under the label instead of reaching the radio at 320.
  optionLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: Spacing.Smallest8,
    rowGap: Spacing.Tiny4,
  },
  optionLabel: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  optionDisabled: { color: Colors.gray4 },
  optionBody: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
  pill: {
    flexShrink: 1,
    maxWidth: '100%',
    backgroundColor: Colors.gray2,
    borderRadius: Spacing.Small12,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
  },
  pillText: { ...typeScale.labelXSmall, color: Colors.black },
  radio: {
    flexShrink: 0,
    width: RADIO,
    height: RADIO,
    borderRadius: RADIO / 2,
    borderWidth: 2,
    borderColor: Colors.gray4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioSelected: { borderColor: Colors.primary },
  radioDot: {
    width: RADIO / 2,
    height: RADIO / 2,
    borderRadius: RADIO / 4,
    backgroundColor: Colors.primary,
  },
})
