import BigNumber from 'bignumber.js'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native'
import { copBalanceLabel, copLabel, usdBalanceLabel, usdLabel } from 'src/bridgeramp/display'
import { applyClientLimits, useUsdcTierRange } from 'src/bridgeramp/limits'
import { getNumberFormatSettings, normalizeTypedDecimal } from 'src/utils/numberFormat'
import { COPM_DECIMALS } from 'src/bridgeramp/mentoRouter'
import { useBridgeRampAvailability } from 'src/bridgeramp/useBridgeRampAvailability'
import { usePrimaryWithdrawRoute, useWithdrawRouteTokens } from 'src/bridgeramp/withdrawRoute'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import MaxAmountButton from 'src/components/MaxAmountButton'
import NumberKeypad, { SMALL_SCREEN_HEIGHT } from 'src/components/NumberKeypad'
import Screen from 'src/components/Screen'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import Touchable from 'src/components/Touchable'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import {
  DirectRangeInput,
  WithdrawAmountRange,
  WithdrawCurrency,
  WithdrawDraft,
  withdrawAmountRange,
  withdrawLimitIssue,
} from 'src/fiatExchanges/withdrawDraft'
import Activity from 'src/icons/features/Activity'
import DownArrowIcon from 'src/icons/navigation/DownArrowIcon'
import { useNavigation } from '@react-navigation/native'
import { usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import EnterAmountOptions from 'src/send/EnterAmountOptions'
import { usePrepareSendTransactions } from 'src/send/usePrepareSendTransactions'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { useClientLimitsState } from 'src/tucopramp/clientLimits'
import { parseInputAmount } from 'src/utils/parsing'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

// Same debounce as Enviar: the fee estimate follows the typing without a request per key.
const PREPARE_DEBOUNCE_MS = 250
// Whether Rampa Externa can price Pesos now does not depend on the amount, so step 1 asks
// with a fixed one (only while the on-chain market is closed).
const HOURS_PROBE_COPM = BigInt(new BigNumber(100_000).shiftedBy(COPM_DECIMALS).toFixed(0))

function cleanInput(text: string, currency: WithdrawCurrency, decimalSeparator: string) {
  // Pesos are whole: anything after the decimal comma is dropped.
  if (currency === 'pesos') return text.split(',')[0].replace(/[^0-9]/g, '')
  const allowed = text.replace(new RegExp(`[^0-9${decimalSeparator === ',' ? ',' : '.'}]`, 'g'), '')
  const [whole, ...rest] = allowed.split(decimalSeparator)
  return rest.length ? `${whole}${decimalSeparator}${rest.join('').slice(0, 2)}` : whole
}

// What the field shows: symbol and grouping, as on the other amount screens. cleanInput strips
// both again, so the typed value stays plain.
function displayInput(
  input: string,
  currency: WithdrawCurrency,
  decimalSeparator: string,
  groupingSeparator: string
) {
  if (!input) return ''
  const [whole, ...rest] = input.split(decimalSeparator)
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, groupingSeparator)
  const symbol = currency === 'pesos' ? 'COP$' : 'US$'
  return rest.length ? `${symbol}${grouped}${decimalSeparator}${rest[0]}` : `${symbol}${grouped}`
}

function amountLabel(currency: WithdrawCurrency, amount: BigNumber.Value) {
  return currency === 'pesos' ? copLabel(amount) : usdLabel(amount)
}

function balanceLabel(currency: WithdrawCurrency, amount: BigNumber.Value) {
  return currency === 'pesos' ? copBalanceLabel(amount) : usdBalanceLabel(amount)
}

function toInput(value: BigNumber, currency: WithdrawCurrency, decimalSeparator: string) {
  const rounded =
    currency === 'pesos'
      ? value.integerValue(BigNumber.ROUND_FLOOR).toFixed(0)
      : value.decimalPlaces(2, BigNumber.ROUND_FLOOR).toFixed()
  return rounded.replace('.', decimalSeparator)
}

// Retirar v5, step 1 of 4 (s3-26 / s3-26b / s3-26c / s3-26f / s3-26g). The wallet was
// unlocked on entry; the client limits read here are signed.
export default function WithdrawEnterAmount({
  notice,
  useDollarsAt,
  onUsedDollars,
}: { notice?: React.ReactNode; useDollarsAt?: number; onUsedDollars?: () => void } = {}) {
  const { t } = useTranslation()
  const { decimalSeparator, groupingSeparator } = getNumberFormatSettings()
  // Under 740 pt the chips go and the range or error line moves into the fixed footer, so the
  // amount and its reason stay above the keypad.
  const small = useWindowDimensions().height < SMALL_SCREEN_HEIGHT
  const scrollRef = useRef<ScrollView>(null)
  const keepAmountInView = () => {
    if (small) scrollRef.current?.scrollToEnd({ animated: false })
  }
  const walletAddress = useSelector(walletAddressSelector)
  const copm = useTokenInfo(networkConfig.copmTokenId)
  const usdc = useTokenInfo(networkConfig.usdcTokenId)
  const dollarsShown = getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)
  const p2pShown = getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
  const bridgeShown = getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)

  const [currency, setCurrency] = useState<WithdrawCurrency>('pesos')
  const [input, setInput] = useState('')
  const [chip, setChip] = useState<number | null>(null)
  const currencySheetRef = useRef<BottomSheetModalRefType>(null)

  const p2pLimits = useClientLimitsState('p2p', p2pShown)
  const directLimits = useClientLimitsState('direct', bridgeShown)
  const tierRange = useUsdcTierRange('withdraw')

  // Rampa Externa swaps Pesos first: outside the on-chain market's hours only the primary
  // route can price them. Said here, before the amount, instead of on step 3.
  const checkHours = bridgeShown && currency === 'pesos'
  const availability = useBridgeRampAvailability(checkHours)
  const oracleClosed = availability.state === 'unavailable'
  const routeTokens = useWithdrawRouteTokens()
  const primaryRoute = usePrimaryWithdrawRoute(
    walletAddress,
    HOURS_PROBE_COPM,
    routeTokens,
    checkHours && oracleClosed
  )
  const directClosed = checkHours && oracleClosed && primaryRoute === false
  const copPerUsd =
    copm?.priceUsd && copm.priceUsd.gt(0) ? new BigNumber(1).dividedBy(copm.priceUsd) : null
  const directRange: DirectRangeInput | null =
    bridgeShown && !directClosed
      ? {
          usd: applyClientLimits(tierRange, directLimits.limits, 'withdraw'),
          copPerUsd,
        }
      : null
  const range = withdrawAmountRange(currency, p2pLimits.limits, directLimits.limits, directRange)

  const navigation = useNavigation()
  useEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <Touchable
          onPress={() => navigate(Screens.TuCOPRampOrdersScreen)}
          borderless
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel={t('rampOrders.entry')}
          testID="WithdrawEnterAmount/Orders"
        >
          <Activity />
        </Touchable>
      ),
    })
  }, [navigation])

  const token: TokenBalance | undefined = currency === 'pesos' ? copm : usdc
  const balance = token?.balance ?? new BigNumber(0)
  const feeCurrencies = useSelector((state) =>
    token ? feeCurrenciesSelector(state, token.networkId) : []
  )

  const amount = useMemo(() => {
    if (!input) return null
    const parsed = parseInputAmount(input, decimalSeparator)
    return parsed.isFinite() ? parsed : null
  }, [input, decimalSeparator])

  const { prepareTransactionsResult, refreshPreparedTransactions, clearPreparedTransactions } =
    usePrepareSendTransactions()

  // The fee is estimated as a transfer to the wallet itself: the real deposit address is only
  // known at review. Nothing prepared here is ever sent.
  useEffect(() => {
    clearPreparedTransactions()
    if (!amount || amount.lte(0) || amount.gt(balance) || !token || !walletAddress) return
    const timer = setTimeout(() => {
      refreshPreparedTransactions({
        amount,
        token,
        recipientAddress: walletAddress,
        walletAddress,
        feeCurrencies,
      }).catch(() => undefined)
    }, PREPARE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount?.toString(), token?.tokenId, balance.toString()])

  const overBalance = !!amount && amount.gt(balance)
  const gasIssue =
    !overBalance && prepareTransactionsResult && prepareTransactionsResult.type !== 'possible'
      ? prepareTransactionsResult
      : null
  const limitIssue =
    amount && !overBalance && !gasIssue
      ? withdrawLimitIssue(amount, currency, p2pLimits.limits, directLimits.limits, directRange)
      : null

  const canContinue =
    !!amount &&
    amount.gt(0) &&
    !overBalance &&
    !gasIssue &&
    !limitIssue &&
    prepareTransactionsResult?.type === 'possible'

  const setAmountFrom = (value: BigNumber) => {
    setChip(null)
    setInput(toInput(value, currency, decimalSeparator))
  }

  const onChip = (fraction: number) => {
    setChip(fraction)
    setInput(toInput(balance.multipliedBy(fraction), currency, decimalSeparator))
  }

  // "Máx" leaves room for the network fee, like "Usar máximo".
  useEffect(() => {
    if (chip === 1 && prepareTransactionsResult?.type === 'need-decrease-spend-amount-for-gas') {
      setInput(toInput(prepareTransactionsResult.decreasedSpendAmount, currency, decimalSeparator))
    }
  }, [prepareTransactionsResult])

  const chooseCurrency = (next: WithdrawCurrency) => {
    currencySheetRef.current?.close()
    if (next === currency) return
    setCurrency(next)
    setInput('')
    setChip(null)
  }

  // Step 3 sends the user back here in Dolares when Pesos cannot go out (a new value each time).
  useEffect(() => {
    if (!useDollarsAt) return
    if (dollarsShown) chooseCurrency('dollars')
    onUsedDollars?.()
  }, [useDollarsAt])

  const onContinue = () => {
    if (!canContinue || !amount) return
    const draft: WithdrawDraft = { currency, amount: amount.toFixed() }
    navigate(Screens.WithdrawDestination, { draft })
  }

  let errorLine: React.ReactNode = null
  if (overBalance) {
    errorLine = (
      <ErrorLine
        text={t(
          currency === 'pesos'
            ? 'rampWithdraw.amount.notEnough'
            : 'rampWithdraw.amount.notEnoughDollars',
          { balance: balanceLabel(currency, balance) }
        )}
        actions={[
          {
            label: t('rampCommon.useMax'),
            onPress: () => onChip(1),
            testID: 'WithdrawEnterAmount/UseMax',
          },
        ]}
      />
    )
  } else if (gasIssue?.type === 'need-decrease-spend-amount-for-gas') {
    const reduced = gasIssue.decreasedSpendAmount
    errorLine = (
      <ErrorLine
        text={t('tucopramp.balanceErrors.needDecreaseForGas')}
        actions={[
          {
            label: t('rampCommon.useMax'),
            onPress: () => setAmountFrom(reduced),
            testID: 'WithdrawEnterAmount/UseMax',
          },
        ]}
      />
    )
  } else if (gasIssue?.type === 'not-enough-balance-for-gas') {
    errorLine = <ErrorLine text={t('tucopramp.balanceErrors.notEnoughForGas')} actions={[]} />
  }

  const dollarsEmpty = !usdc || usdc.balance.lte(0)

  // The range is secondary: it shows only once the amount is outside it. The network fee
  // is shown on the review, with the rest of the costs.
  const rangeLine =
    limitIssue && range ? (
      <View style={styles.feeRow}>
        <Text
          style={[styles.feeText, styles.rangeOut]}
          accessibilityLiveRegion="polite"
          testID="WithdrawEnterAmount/Range"
        >
          {rangeHint(t, range, currency)}
        </Text>
      </View>
    ) : null

  const typeKey = (next: string) => {
    setChip(null)
    setInput(cleanInput(next, currency, decimalSeparator))
  }

  return (
    <Screen edges={['bottom']} padding={0}>
      <ScrollView
        ref={scrollRef}
        onLayout={keepAmountInView}
        onContentSizeChange={keepAmountInView}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <RampStepBadge action="withdraw" step={{ step: 1, total: 4 }} />
        <Text style={styles.title}>{t('rampWithdraw.amount.title')}</Text>
        {notice}

        <Touchable
          onPress={dollarsShown ? () => currencySheetRef.current?.snapToIndex(0) : undefined}
          disabled={!dollarsShown}
          accessibilityRole={dollarsShown ? 'button' : undefined}
          style={styles.tokenField}
          testID="WithdrawEnterAmount/Currency"
        >
          <>
            {token ? <TokenIcon token={token} size={IconSize.SMALL} /> : null}
            <View style={styles.tokenText}>
              {/* Max sits on the name row so the balance line keeps the full width. */}
              <View style={styles.tokenNameRow}>
                <Text style={styles.tokenName}>
                  {t(currency === 'pesos' ? 'assets.pesos' : 'assets.dollars')}
                </Text>
                {small ? (
                  <MaxAmountButton onPress={() => onChip(1)} testID="WithdrawEnterAmount/Max" />
                ) : null}
              </View>
              <Text style={styles.available} testID="WithdrawEnterAmount/Available">
                {t('rampWithdraw.amount.available', { amount: balanceLabel(currency, balance) })}
              </Text>
            </View>
            {dollarsShown ? <DownArrowIcon color={Colors.gray4} /> : null}
          </>
        </Touchable>
        {directClosed ? (
          <View style={styles.closedRow} testID="WithdrawEnterAmount/DirectClosed">
            <Text style={styles.closedLine}>
              {/* With P2P TuCOP on, Pesos still go out through it: name only what is closed. */}
              {p2pShown ? t('rampWithdraw.amount.externalNoPesos') : t('pesosUnavailable.plain')}
            </Text>
            {dollarsShown && !dollarsEmpty ? (
              <Touchable
                onPress={() => chooseCurrency('dollars')}
                accessibilityRole="button"
                hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
                style={styles.closedLinkTouch}
                testID="WithdrawEnterAmount/UseDollars"
              >
                <Text style={styles.closedLink}>{t('rampWithdraw.amount.useDollars')}</Text>
              </Touchable>
            ) : null}
          </View>
        ) : null}

        <TextInput
          value={displayInput(input, currency, decimalSeparator, groupingSeparator)}
          onChangeText={(text) => {
            setChip(null)
            const typed = normalizeTypedDecimal(
              text,
              displayInput(input, currency, decimalSeparator, groupingSeparator),
              currency === 'dollars'
            )
            setInput(cleanInput(typed, currency, decimalSeparator))
          }}
          placeholder={currency === 'pesos' ? 'COP$0' : 'US$0'}
          placeholderTextColor={Colors.gray3}
          keyboardType={currency === 'pesos' ? 'number-pad' : 'decimal-pad'}
          // The in-app keypad below types the amount, as in the other amount steps.
          showSoftInputOnFocus={false}
          style={styles.amount}
          accessibilityLabel={t('rampWithdraw.amount.title')}
          testID="WithdrawEnterAmount/Input"
        />

        {!small && rangeLine}
        {!small && errorLine}
      </ScrollView>

      <View style={styles.footer} testID="WithdrawEnterAmount/Footer">
        {small ? (errorLine ?? rangeLine) : null}
        {!small && (
          <EnterAmountOptions
            inline
            onPressAmount={onChip}
            selectedAmount={chip}
            testID="WithdrawEnterAmount/AmountOptions"
            flow="withdraw"
          />
        )}
        <NumberKeypad
          testID="WithdrawEnterAmount/Keypad"
          onDigitPress={(digit) => typeKey(`${input === '0' ? '' : input}${digit}`)}
          onBackspacePress={() => typeKey(input.slice(0, -1))}
          onBackspaceLongPress={() => typeKey('')}
          decimalSeparator={currency === 'pesos' ? undefined : decimalSeparator}
          onDecimalPress={
            currency === 'pesos'
              ? undefined
              : () => {
                  if (!input.includes(decimalSeparator))
                    typeKey(`${input || '0'}${decimalSeparator}`)
                }
          }
        />
      </View>

      <StickyCtaBottom>
        <Button
          text={t('continue')}
          onPress={onContinue}
          disabled={!canContinue}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="WithdrawEnterAmount/Continue"
        />
      </StickyCtaBottom>

      {dollarsShown ? (
        <BottomSheet
          forwardedRef={currencySheetRef}
          title={t('rampWithdraw.currencySheet.title')}
          testId="WithdrawEnterAmount/CurrencySheet"
        >
          <View style={styles.sheet}>
            <CurrencyRow
              token={copm}
              name={t('assets.pesos')}
              value={copBalanceLabel(copm?.balance ?? 0)}
              onPress={() => chooseCurrency('pesos')}
              testID="WithdrawEnterAmount/CurrencySheet/pesos"
            />
            <CurrencyRow
              token={usdc}
              name={t('assets.dollars')}
              value={usdBalanceLabel(usdc?.balance ?? 0)}
              sub={
                dollarsEmpty
                  ? t('rampWithdraw.currencySheet.noDollars')
                  : usdToLocalRate && usdc
                    ? `≈ ${copLabel(
                        usdc.balance
                          .multipliedBy(usdc.priceUsd ?? 1)
                          .multipliedBy(usdToLocalRate)
                          .integerValue(BigNumber.ROUND_FLOOR)
                      )}`
                    : null
              }
              disabled={dollarsEmpty}
              onPress={() => chooseCurrency('dollars')}
              testID="WithdrawEnterAmount/CurrencySheet/dollars"
            />
          </View>
        </BottomSheet>
      ) : null}
    </Screen>
  )
}

function rangeHint(
  t: (key: string, options?: Record<string, string>) => string,
  range: WithdrawAmountRange,
  currency: WithdrawCurrency
): string {
  if (range.min && range.max) {
    return t('rampWithdraw.amount.range', {
      min: amountLabel(currency, range.min),
      max: amountLabel(currency, range.max),
    })
  }
  if (range.min) return t('rampCommon.minIs', { amount: amountLabel(currency, range.min) })
  return t('rampCommon.maxIs', { amount: amountLabel(currency, range.max!) })
}

function ErrorLine({
  text,
  actions,
}: {
  text: string
  actions: { label: string; onPress: () => void; testID: string }[]
}) {
  return (
    <View style={styles.errorBlock}>
      <Text
        style={styles.errorText}
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        testID="WithdrawEnterAmount/Error"
      >
        {text}
      </Text>
      {actions.length ? (
        <View style={styles.errorActions}>
          {actions.map((action) => (
            <TextButton
              key={action.testID}
              onPress={action.onPress}
              containerStyle={styles.errorAction}
              testID={action.testID}
            >
              {action.label}
            </TextButton>
          ))}
        </View>
      ) : null}
    </View>
  )
}

function CurrencyRow({
  token,
  name,
  value,
  sub,
  disabled,
  onPress,
  testID,
}: {
  token: TokenBalance | undefined
  name: string
  value: string
  sub?: string | null
  disabled?: boolean
  onPress: () => void
  testID: string
}) {
  return (
    <Touchable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={styles.currencyRow}
      testID={testID}
    >
      <>
        {token ? <TokenIcon token={token} size={IconSize.MEDIUM} /> : null}
        <View style={styles.tokenText}>
          <Text style={[styles.tokenName, disabled && styles.disabledText]}>{name}</Text>
          {sub ? <Text style={styles.available}>{sub}</Text> : null}
        </View>
        <Text style={[styles.currencyValue, disabled && styles.disabledText]}>{value}</Text>
      </>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  footer: {
    paddingHorizontal: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
    marginBottom: Spacing.Regular16,
  },
  tokenField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 56,
    paddingHorizontal: Spacing.Regular16,
    borderRadius: Spacing.Small12,
    borderWidth: 1,
    borderColor: Colors.gray2,
  },
  tokenText: { flex: 1 },
  tokenName: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  available: { ...typeScale.bodySmall, color: Colors.gray4 },
  tokenNameRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Smallest8 },
  amount: {
    ...typeScale.titleLarge,
    color: Colors.black,
    marginTop: Spacing.Thick24,
    paddingVertical: Spacing.Smallest8,
  },
  feeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.Small12,
    marginTop: Spacing.Smallest8,
  },
  feeText: { ...typeScale.bodySmall, color: Colors.gray4 },
  rangeOut: { color: Colors.errorDark },
  closedRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: Spacing.Smallest8,
    marginTop: Spacing.Smallest8,
  },
  closedLine: { ...typeScale.bodyXSmall, color: Colors.gray4, flexShrink: 1 },
  closedLinkTouch: { paddingVertical: Spacing.Tiny4 },
  closedLink: { ...typeScale.labelSemiBoldXSmall, color: Colors.accent },
  errorBlock: { marginTop: Spacing.Regular16, gap: Spacing.Smallest8 },
  errorText: { ...typeScale.bodySmall, color: Colors.errorDark },
  errorActions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.Regular16 },
  errorAction: { minHeight: 44, justifyContent: 'center' },
  sheet: { gap: Spacing.Smallest8, paddingBottom: Spacing.Regular16 },
  currencyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 64,
  },
  currencyValue: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  disabledText: { color: Colors.gray4 },
})
