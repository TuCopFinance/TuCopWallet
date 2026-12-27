import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  TextInput as RNTextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarthquakeDonationEvents } from 'src/analytics/Events'
import { copBalanceLabel, copLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes } from 'src/components/Button'
import NumberKeypad from 'src/components/NumberKeypad'
import Screen from 'src/components/Screen'
import StepProgress from 'src/components/StepProgress'
import TokenEnterAmount, { formatNumber, useEnterAmount } from 'src/components/TokenEnterAmount'
import Touchable from 'src/components/Touchable'
import CustomHeader from 'src/components/header/CustomHeader'
import {
  matchFor,
  useDonationConfig,
  useDonationPrepare,
} from 'src/donation/earthquake/useDonationPrepare'
import Warning from 'src/icons/status/Warning'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useCOPm } from 'src/tokens/hooks'
import { TokenBalance } from 'src/tokens/slice'

type Props = NativeStackScreenProps<StackParamList, Screens.EarthquakeDonationAmount>

const PRESET_COUNT = 3
const EMPTY_TOKEN = { balance: new BigNumber(0), decimals: 18 } as unknown as TokenBalance

// Donar 2 de 3 (redesign v5 s7-11, s7-19, s7-20): how much, in whole Pesos.
export default function EarthquakeDonationAmountScreen(_props: Props) {
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const config = useDonationConfig()
  const copm = useCOPm()
  const token = copm ?? EMPTY_TOKEN
  const inputRef = useRef<RNTextInput>(null)
  const { amount, amountType, processedAmounts, replaceAmount, handleAmountInputChange } =
    useEnterAmount({ token, inputRef })

  const parsed = processedAmounts.token.bignum
  const tokenAmount = parsed && parsed.gt(0) ? parsed : null
  const balance = copm?.balance ?? new BigNumber(0)
  const overBalance = !!tokenAmount && tokenAmount.gt(balance)
  const { result, loading, feeLabel } = useDonationPrepare(overBalance ? null : tokenAmount)

  const setFromKeypad = (next: string) =>
    handleAmountInputChange(next === '' ? '' : formatNumber(next))
  const setWhole = (value: BigNumber) =>
    replaceAmount(value.integerValue(BigNumber.ROUND_DOWN).toFixed(0))

  const presets = config.presetAmounts.slice(0, PRESET_COUNT)
  const onPreset = (preset: number) => {
    AppAnalytics.track(EarthquakeDonationEvents.earthquake_donation_amount_press, {
      amountUsd: String(preset),
    })
    replaceAmount(String(preset))
  }

  let line: React.ReactNode = null
  if (overBalance) {
    line = (
      <ErrorLine
        text={t('amountStep.notEnough')}
        actionLabel={t('amountStep.useMax')}
        onAction={() => setWhole(balance)}
      />
    )
  } else if (tokenAmount && result?.type === 'need-decrease-spend-amount-for-gas') {
    line = (
      <ErrorLine
        text={t('amountStep.feeShort', {
          amount: copLabel(
            tokenAmount.minus(result.decreasedSpendAmount).integerValue(BigNumber.ROUND_UP)
          ),
        })}
        actionLabel={t('amountStep.useMax')}
        onAction={() => setWhole(result.decreasedSpendAmount)}
      />
    )
  } else if (tokenAmount && result?.type === 'not-enough-balance-for-gas') {
    line = <ErrorLine text={t('earnFlow.amountStep.noFeeBalance')} />
  } else if (tokenAmount && result?.type === 'possible') {
    const matchAmount = `+${copLabel(matchFor(tokenAmount, config.matchPercentage))}`
    const matchText = t('earthquakeDonation.amount.matchLine', { amount: matchAmount })
    const at = matchText.indexOf(matchAmount)
    line = (
      <View style={styles.line} testID="EarthquakeDonationAmount/Line">
        <Text style={styles.lineInfo} testID="EarthquakeDonationAmount/Match">
          {at >= 0 ? (
            <>
              {matchText.slice(0, at)}
              <Text style={styles.match}>{matchAmount}</Text>
              {matchText.slice(at + matchAmount.length)}
            </>
          ) : (
            matchText
          )}
        </Text>
        {!!feeLabel && (
          <Text style={styles.lineInfo}>{t('amountStep.networkFee', { amount: feeLabel })}</Text>
        )}
      </View>
    )
  }

  const canReview = !!tokenAmount && !overBalance && result?.type === 'possible'

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('earthquakeDonation.intro.header')}
      />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, Spacing.Thick24) },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <StepProgress step={2} totalSteps={3} testID="EarthquakeDonationAmount/StepProgress" />
        <Text style={styles.question}>{t('earthquakeDonation.amount.question')}</Text>
        <TokenEnterAmount
          testID="EarthquakeDonationAmount"
          token={copm}
          inputValue={amount}
          inputRef={inputRef}
          tokenAmount={processedAmounts.token.displayAmount}
          localAmount={processedAmounts.local.displayAmount}
          onInputChange={handleAmountInputChange}
          amountType={amountType}
          hasError={overBalance}
          availableLabel={t('earnFlow.amountStep.available', { amount: copBalanceLabel(balance) })}
          showSoftInputOnFocus={false}
          showExchangeAmount={false}
        />
        <View style={styles.lineSlot}>{line}</View>
        <View style={styles.spacer} />
        {presets.length > 0 && (
          <View style={styles.presets}>
            {presets.map((preset) => {
              const selected = !!tokenAmount && tokenAmount.eq(preset)
              return (
                <Pressable
                  key={preset}
                  onPress={() => onPreset(preset)}
                  style={[styles.chip, selected && styles.chipSelected]}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  testID={`EarthquakeDonationAmount/Preset/${preset}`}
                >
                  <Text style={styles.chipText} numberOfLines={1} adjustsFontSizeToFit>
                    {copLabel(preset)}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        )}
        <NumberKeypad
          testID="EarthquakeDonationAmount/Keypad"
          onDigitPress={(digit) => setFromKeypad(amount === '0' ? `${digit}` : `${amount}${digit}`)}
          onBackspacePress={() => setFromKeypad(amount.slice(0, -1))}
          onBackspaceLongPress={() => setFromKeypad('')}
        />
        <Button
          text={t('earnFlow.amountStep.review')}
          onPress={() =>
            tokenAmount &&
            navigate(Screens.EarthquakeDonationReview, { amountWhole: tokenAmount.toFixed(0) })
          }
          size={BtnSizes.FULL}
          disabled={!canReview}
          showLoading={loading}
          testID="EarthquakeDonationAmount/Review"
        />
      </ScrollView>
    </Screen>
  )
}

function ErrorLine({
  text,
  actionLabel,
  onAction,
}: {
  text: string
  actionLabel?: string
  onAction?: () => void
}) {
  return (
    <View style={styles.line} testID="EarthquakeDonationAmount/Line">
      <View style={styles.errorText}>
        <Warning color={Colors.errorDark} size={16} />
        <Text style={styles.lineError} testID="EarthquakeDonationAmount/LineError">
          {text}
        </Text>
      </View>
      {!!actionLabel && !!onAction && (
        <Touchable
          onPress={onAction}
          style={styles.lineAction}
          accessibilityRole="button"
          testID="EarthquakeDonationAmount/UseMax"
        >
          <Text style={styles.lineActionText}>{actionLabel}</Text>
        </Touchable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: Spacing.Thick24,
    paddingTop: Spacing.Regular16,
    flexGrow: 1,
    gap: Spacing.Regular16,
  },
  question: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  lineSlot: { minHeight: 44 },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.Smallest8,
    minHeight: 44,
  },
  lineInfo: { ...typeScale.bodyXSmall, color: Colors.gray4, flexShrink: 1 },
  match: { color: Colors.successDark },
  errorText: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.Tiny4 },
  lineError: { ...typeScale.bodyXSmall, color: Colors.errorDark, flexShrink: 1 },
  lineAction: { minHeight: 44, justifyContent: 'center' },
  lineActionText: { ...typeScale.labelSemiBoldXSmall, color: Colors.primary },
  spacer: { flexGrow: 1 },
  presets: { flexDirection: 'row', gap: Spacing.Smallest8 },
  chip: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: Colors.gray2,
    paddingHorizontal: Spacing.Smallest8,
  },
  chipSelected: { borderColor: Colors.primary, backgroundColor: Colors.primary10 },
  chipText: { ...typeScale.labelSemiBoldSmall, color: Colors.black },
})
