import BigNumber from 'bignumber.js'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { getNumberFormatSettings } from 'react-native-localize'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import Touchable from 'src/components/Touchable'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import RampWhichOneSheet from 'src/fiatExchanges/RampWhichOneSheet'
import {
  WithdrawCurrency,
  WithdrawDraft,
  withdrawLimitIssue,
} from 'src/fiatExchanges/withdrawDraft'
import DownArrowIcon from 'src/icons/navigation/DownArrowIcon'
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
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

// Same debounce as Enviar: the fee estimate follows the typing without a request per key.
const PREPARE_DEBOUNCE_MS = 250

function cleanInput(text: string, currency: WithdrawCurrency, decimalSeparator: string) {
  if (currency === 'pesos') return text.replace(/[^0-9]/g, '')
  const allowed = text.replace(new RegExp(`[^0-9${decimalSeparator === ',' ? ',' : '.'}]`, 'g'), '')
  const [whole, ...rest] = allowed.split(decimalSeparator)
  return rest.length ? `${whole}${decimalSeparator}${rest.join('').slice(0, 2)}` : whole
}

function amountLabel(currency: WithdrawCurrency, amount: BigNumber.Value) {
  return currency === 'pesos' ? copLabel(amount) : usdLabel(amount)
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
export default function WithdrawEnterAmount({ notice }: { notice?: React.ReactNode } = {}) {
  const { t } = useTranslation()
  const { decimalSeparator } = getNumberFormatSettings()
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
  const limitsSheetRef = useRef<BottomSheetModalRefType>(null)

  const p2pLimits = useClientLimitsState('p2p', p2pShown)
  const directLimits = useClientLimitsState('direct', bridgeShown)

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

  const { feeCurrency, maxFeeAmount } = getFeeCurrencyAndAmounts(prepareTransactionsResult)
  const feeText = useMemo(() => {
    if (!feeCurrency || !maxFeeAmount) return null
    if (feeCurrency.tokenId === networkConfig.copmTokenId) {
      return currency === 'pesos' ? copLabel(maxFeeAmount.integerValue(BigNumber.ROUND_CEIL)) : null
    }
    const usd = maxFeeAmount.multipliedBy(feeCurrency.priceUsd ?? 0)
    if (usd.lte(0)) return null
    if (currency === 'dollars') return usdLabel(usd)
    return usdToLocalRate
      ? copLabel(usd.multipliedBy(usdToLocalRate).integerValue(BigNumber.ROUND_CEIL))
      : null
  }, [feeCurrency?.tokenId, maxFeeAmount?.toString(), currency, usdToLocalRate])

  const overBalance = !!amount && amount.gt(balance)
  const gasIssue =
    !overBalance && prepareTransactionsResult && prepareTransactionsResult.type !== 'possible'
      ? prepareTransactionsResult
      : null
  const limitIssue =
    amount && !overBalance && !gasIssue
      ? withdrawLimitIssue(amount, currency, p2pLimits.limits, directLimits.limits)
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
          { balance: amountLabel(currency, balance) }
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
  } else if (limitIssue) {
    const value = limitIssue.value
    errorLine = (
      <ErrorLine
        text={t(limitIssue.kind === 'min' ? 'rampCommon.minIs' : 'rampCommon.maxIs', {
          amount: amountLabel(currency, value),
        })}
        actions={[
          {
            label: t(limitIssue.kind === 'min' ? 'rampCommon.useMin' : 'rampCommon.useMax'),
            onPress: () => setAmountFrom(value),
            testID: 'WithdrawEnterAmount/UseLimit',
          },
          {
            label: t('rampCommon.viewLimits'),
            onPress: () => limitsSheetRef.current?.snapToIndex(0),
            testID: 'WithdrawEnterAmount/ViewLimits',
          },
        ]}
      />
    )
  }

  const dollarsEmpty = !usdc || usdc.balance.lte(0)

  return (
    <Screen edges={['bottom']} padding={0}>
      <View style={styles.content}>
        <RampStepBadge action="sell" step={{ step: 1, total: 4 }} />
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
              <Text style={styles.tokenName}>
                {t(currency === 'pesos' ? 'assets.pesos' : 'assets.dollars')}
              </Text>
              <Text style={styles.available} testID="WithdrawEnterAmount/Available">
                {t('rampWithdraw.amount.available', { amount: amountLabel(currency, balance) })}
              </Text>
            </View>
            {dollarsShown ? <DownArrowIcon color={Colors.gray4} /> : null}
          </>
        </Touchable>

        <TextInput
          value={input}
          onChangeText={(text) => {
            setChip(null)
            setInput(cleanInput(text, currency, decimalSeparator))
          }}
          placeholder={currency === 'pesos' ? 'COP$0' : 'US$0'}
          placeholderTextColor={Colors.gray3}
          keyboardType={currency === 'pesos' ? 'number-pad' : 'decimal-pad'}
          autoFocus
          style={styles.amount}
          accessibilityLabel={t('rampWithdraw.amount.title')}
          testID="WithdrawEnterAmount/Input"
        />

        <View style={styles.feeRow}>
          <Text style={styles.feeText}>
            {t(
              currency === 'pesos'
                ? 'rampWithdraw.amount.fromPesos'
                : 'rampWithdraw.amount.fromDollars'
            )}
          </Text>
          {feeText ? (
            <Text style={styles.feeText} testID="WithdrawEnterAmount/Fee">
              {t('rampCommon.networkFeeApprox', { amount: feeText })}
            </Text>
          ) : null}
        </View>

        {errorLine}

        <TextButton
          onPress={() => navigate(Screens.TuCOPRampOrdersScreen)}
          style={styles.ordersLink}
          containerStyle={styles.ordersLinkContainer}
          testID="WithdrawEnterAmount/Orders"
        >
          {t('rampOrders.entry')}
        </TextButton>
      </View>

      <EnterAmountOptions
        onPressAmount={onChip}
        selectedAmount={chip}
        testID="WithdrawEnterAmount/AmountOptions"
        flow="withdraw"
      />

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
              value={copLabel(copm?.balance ?? 0)}
              onPress={() => chooseCurrency('pesos')}
              testID="WithdrawEnterAmount/CurrencySheet/pesos"
            />
            <CurrencyRow
              token={usdc}
              name={t('assets.dollars')}
              value={usdLabel(usdc?.balance ?? 0)}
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

      <RampWhichOneSheet
        forwardedRef={limitsSheetRef}
        direction="offramp"
        p2pLimits={p2pLimits}
        directLimits={directLimits}
        p2pShown={p2pShown}
        directShown={bridgeShown}
        onViewLevel={() => {
          limitsSheetRef.current?.dismiss()
          navigate(Screens.RampLevelScreen)
        }}
      />
    </Screen>
  )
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
  content: {
    flex: 1,
    paddingHorizontal: Spacing.Thick24,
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
  ordersLink: { ...typeScale.labelSemiBoldSmall, color: Colors.primary },
  ordersLinkContainer: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
})
