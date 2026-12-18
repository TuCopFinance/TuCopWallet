import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { useBridgeRampAvailability } from 'src/bridgeramp/useBridgeRampAvailability'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import Touchable from 'src/components/Touchable'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { getFeatureGate } from 'src/statsig'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import { USDC_RAMP_GATES } from 'src/usdcramp/gates'
import networkConfig from 'src/web3/networkConfig'

export type DepositReceive = 'pesos' | 'dollars'

type Props = NativeStackScreenProps<StackParamList, Screens.DepositReceiveChoice>

// Recargar con TuCOP Ramp, step 1 of 2 (redesign v5 s3-12 / s3-12b): what the deposit turns
// into. Pesos needs the conversion leg (Mento oracle fresh); Dolares keeps the ramp's USDC.
export default function DepositReceiveChoice({ navigation }: Props) {
  const { t } = useTranslation()
  const dollarsShown = getFeatureGate(USDC_RAMP_GATES.onramp)
  const availability = useBridgeRampAvailability(true)
  const pesosClosed = availability.state === 'unavailable' || availability.state === 'error'
  const [picked, setPicked] = useState<DepositReceive | null>(null)
  const selected: DepositReceive | null =
    picked === 'pesos' && pesosClosed
      ? dollarsShown
        ? 'dollars'
        : null
      : (picked ?? (pesosClosed ? (dollarsShown ? 'dollars' : null) : 'pesos'))
  const copm = useTokenInfo(networkConfig.copmTokenId)
  const usdc = useTokenInfo(networkConfig.usdcTokenId)

  if (pesosClosed && !dollarsShown) {
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.stateContent}>
          <StateCard
            variant="warning"
            title={t('rampProviders.v5.none.title')}
            subtitle={t('bridgeramp.v5.receive.pesosClosed')}
            testID="deposit-receive-closed"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={() => navigateHome()}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="deposit-receive-closed/Done"
          />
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
        <Text style={styles.header}>{t('rampProviders.onramp.title')}</Text>
        <RampStepBadge action="buy" step={{ step: 1, total: 2 }} />
        <Text style={styles.title}>{t('bridgeramp.v5.receive.title')}</Text>
        <Text style={styles.subtitle}>{t('bridgeramp.v5.receive.subtitle')}</Text>
        <View accessibilityRole="radiogroup" style={styles.options}>
          <ReceiveOption
            label={t('assets.pesos')}
            body={
              pesosClosed
                ? t('bridgeramp.v5.receive.pesosClosed')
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
          <View style={styles.optionLabelRow}>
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
  content: { flex: 1, padding: Spacing.Thick24, gap: Spacing.Small12 },
  stateContent: { flex: 1, justifyContent: 'center', padding: Spacing.Thick24 },
  header: { ...typeScale.labelSemiBoldMedium, color: Colors.gray4 },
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
  optionLabelRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Smallest8 },
  optionLabel: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  optionDisabled: { color: Colors.gray4 },
  optionBody: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
  pill: {
    backgroundColor: Colors.gray2,
    borderRadius: Spacing.Small12,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
  },
  pillText: { ...typeScale.labelXSmall, color: Colors.black },
  radio: {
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
