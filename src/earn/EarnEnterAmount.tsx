import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  TextInput as RNTextInput,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents, SendEvents } from 'src/analytics/Events'
import { copBalanceLabel, copLabel, usdBalanceLabel, usdLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes } from 'src/components/Button'
import NumberKeypad, { SMALL_SCREEN_HEIGHT } from 'src/components/NumberKeypad'
import Screen from 'src/components/Screen'
import StepProgress from 'src/components/StepProgress'
import TokenBottomSheet, { TokenPickerOrigin } from 'src/components/TokenBottomSheet'
import TokenEnterAmount, { formatNumber, useEnterAmount } from 'src/components/TokenEnterAmount'
import Touchable from 'src/components/Touchable'
import CustomHeader from 'src/components/header/CustomHeader'
import { usePrepareEnterAmountTransactionsCallback } from 'src/earn/hooks'
import {
  FLEXIBLE_CATEGORY,
  estimateEarnings,
  formatRate,
  isPesosTermPool,
  termDays,
  termLabel,
  termRateEa,
  usdToCop,
} from 'src/earn/investments'
import {
  neeruCatalogueCategoryByIdSelector,
  neeruCategoryMinAmountSelector,
} from 'src/earn/neeru/configSelectors'
import { categoryIdFromPositionId } from 'src/earn/neeru/constants'
import {
  extractNeeruErrorCode,
  extractNeeruMinAmount,
  mapNeeruErrorToI18nKey,
} from 'src/earn/neeru/errorMapping'
import { EarnTabType } from 'src/earn/types'
import { getSwapToAmountInDecimals, getTotalYieldRate } from 'src/earn/utils'
import Warning from 'src/icons/status/Warning'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { hooksApiUrlSelector, positionsWithBalanceSelector } from 'src/positions/selectors'
import { EarnPosition } from 'src/positions/types'
import { useSelector } from 'src/redux/hooks'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import EnterAmountOptions from 'src/send/EnterAmountOptions'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useCOPm, useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector, swappableFromTokensByNetworkIdSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { getTokenDisplayName } from 'src/tokens/utils'
import Logger from 'src/utils/Logger'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import { walletAddressSelector } from 'src/web3/selectors'
import { isAddress } from 'viem'

type Props = NativeStackScreenProps<StackParamList, Screens.EarnEnterAmount>

const TAG = 'EarnEnterAmount'

const FETCH_UPDATED_TRANSACTIONS_DEBOUNCE_TIME = 250
const DEFAULT_STEP = { current: 2, total: 3 }
const FLEXIBLE_EARN_DAYS = 30
const DOLLAR_EARN_DAYS = 365

// Backend errors where this term can't take the deposit at all, so the line
// offers the other terms instead of a retry.
const TERM_UNAVAILABLE_CODES = new Set([
  'GLOBAL_CAP_EXCEEDED',
  'CATEGORY_CAP_EXCEEDED',
  'DEPOSITS_PAUSED',
  'RATE_NOT_SET',
  'NEERU_NOT_CONFIGURED',
])

function useTokens({ pool }: { pool: EarnPosition }) {
  const depositToken = useTokenInfo(pool.dataProps.depositTokenId)
  const withdrawToken = useTokenInfo(pool.dataProps.withdrawTokenId)
  const swappableTokens = useSelector((state) =>
    swappableFromTokensByNetworkIdSelector(state, [pool.networkId])
  )

  const eligibleSwappableTokens = useMemo(
    () =>
      swappableTokens.filter(
        ({ tokenId, balance }) =>
          tokenId !== pool.dataProps.depositTokenId &&
          tokenId !== pool.dataProps.withdrawTokenId &&
          balance.gt(0)
      ),
    [swappableTokens, pool.dataProps.depositTokenId, pool.dataProps.withdrawTokenId]
  )

  if (!depositToken) {
    // should never happen
    throw new Error(`Token info not found for token ID ${pool.dataProps.depositTokenId}`)
  }

  if (!withdrawToken) {
    // should never happen
    throw new Error(`Token info not found for token ID ${pool.dataProps.withdrawTokenId}`)
  }

  return {
    depositToken,
    withdrawToken,
    eligibleSwappableTokens,
  }
}

interface LineAction {
  label: string
  onPress(): void
  testID: string
}

type AmountLine =
  | { kind: 'info'; left?: string; earned?: string; right?: string; note?: string }
  | { kind: 'error'; text: string; action?: LineAction }

function EarnEnterAmount({ route }: Props) {
  // Small phones: the amount and the button stay on screen above the keypad.
  const small = useWindowDimensions().height < SMALL_SCREEN_HEIGHT
  const scrollRef = useRef<ScrollView>(null)
  const amountY = useRef(0)
  const { t } = useTranslation()

  const { pool, mode = 'deposit', step = DEFAULT_STEP, returnTo } = route.params
  const isWithdrawal = mode === 'withdraw'
  const { depositToken, withdrawToken, eligibleSwappableTokens } = useTokens({ pool })

  const availableInputTokens = useMemo(() => {
    switch (mode) {
      case 'deposit':
      case 'withdraw':
        return [depositToken]
      case 'swap-deposit':
        return eligibleSwappableTokens
      default:
        throw new Error(`Invalid mode: ${mode}`)
    }
  }, [mode, depositToken, eligibleSwappableTokens])

  const [inputToken, setInputToken] = useState<TokenBalance>(() => availableInputTokens[0])
  const [selectedPercentage, setSelectedPercentage] = useState<number | null>(null)
  const [feeAdjusted, setFeeAdjusted] = useState(false)

  const tokenBottomSheetRef = useRef<BottomSheetModalRefType>(null)
  const inputRef = useRef<RNTextInput>(null)

  const hooksApiUrl = useSelector(hooksApiUrlSelector)
  const walletAddress = useSelector(walletAddressSelector)
  const copm = useCOPm()

  const categoryId = isPesosTermPool(pool) ? categoryIdFromPositionId(pool.positionId) : null
  const catalogueCategory = useSelector((state) =>
    categoryId !== null ? neeruCatalogueCategoryByIdSelector(state, categoryId) : null
  )

  const isPesos = getTokenDisplayName(inputToken.symbol) === 'Pesos'
  // Only a direct Pesos deposit is compared here; a deposit that first changes
  // dollars to Pesos is checked by the backend on the Pesos it gets.
  const minDepositText = useSelector((state) =>
    categoryId !== null && mode === 'deposit'
      ? neeruCategoryMinAmountSelector(state, categoryId)
      : null
  )
  const minDeposit = useMemo(
    () => (minDepositText && isPesos ? new BigNumber(minDepositText) : null),
    [minDepositText, isPesos]
  )

  // Withdrawals are entered in the deposit token, the pool balance is in shares.
  const balanceInInputToken = useMemo(
    () =>
      isWithdrawal ? withdrawToken.balance.multipliedBy(pool.pricePerShare[0]) : inputToken.balance,
    [isWithdrawal, withdrawToken, inputToken, pool]
  )
  const amountToken = useMemo(
    () => ({ ...inputToken, balance: balanceInInputToken }),
    [inputToken, balanceInInputToken]
  )

  const {
    amount,
    amountType,
    processedAmounts,
    replaceAmount,
    handleAmountInputChange,
    handleSelectPercentageAmount,
  } = useEnterAmount({ token: amountToken, inputRef })

  const tokenAmount = processedAmounts.token.bignum

  const transactionToken = isWithdrawal ? withdrawToken : inputToken
  const transactionTokenAmount = useMemo(
    () =>
      isWithdrawal && tokenAmount ? tokenAmount.dividedBy(pool.pricePerShare[0]) : tokenAmount,
    [isWithdrawal, tokenAmount, pool]
  )

  const feeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, transactionToken.networkId)
  )

  const {
    prepareTransactionsResult: { prepareTransactionsResult, swapTransaction } = {},
    refreshPreparedTransactions,
    clearPreparedTransactions,
    prepareTransactionError,
    isPreparingTransactions,
  } = usePrepareEnterAmountTransactionsCallback(mode)

  const isOverBalance = !!tokenAmount && tokenAmount.gt(balanceInInputToken)
  const isBelowMin =
    !!minDeposit && !!tokenAmount && tokenAmount.gt(0) && tokenAmount.lt(minDeposit)

  useEffect(() => {
    clearPreparedTransactions()

    if (
      !tokenAmount ||
      !transactionTokenAmount ||
      tokenAmount.lte(0) ||
      isOverBalance ||
      isBelowMin
    ) {
      return
    }
    if (!walletAddress || !isAddress(walletAddress)) {
      Logger.error(TAG, 'Wallet address not set. Cannot refresh prepared transactions.')
      return
    }
    const debouncedRefreshTransactions = setTimeout(() => {
      return refreshPreparedTransactions({
        amount: transactionTokenAmount.toString(),
        token: transactionToken,
        walletAddress,
        feeCurrencies,
        pool,
        hooksApiUrl,
        shortcutId: mode,
        useMax: selectedPercentage === 1,
      })
    }, FETCH_UPDATED_TRANSACTIONS_DEBOUNCE_TIME)
    return () => clearTimeout(debouncedRefreshTransactions)
  }, [tokenAmount?.toString(), mode, transactionToken, feeCurrencies])

  const transactionIsPossible =
    !isOverBalance &&
    !isBelowMin &&
    !prepareTransactionError &&
    prepareTransactionsResult?.type === 'possible' &&
    prepareTransactionsResult.transactions.length > 0

  const allPositionsWithBalance = useSelector(positionsWithBalanceSelector)
  const rewardsUsd = useMemo(
    () =>
      allPositionsWithBalance
        .filter((position) => pool.dataProps.rewardsPositionIds?.includes(position.positionId))
        .reduce((sum, position) => {
          const token = position.tokens[0]
          if (!token) return sum
          return sum.plus(new BigNumber(token.balance).times(token.priceUsd ?? 0))
        }, new BigNumber(0)),
    [allPositionsWithBalance, pool.dataProps.rewardsPositionIds]
  )

  // Amounts in the input token, shown in the unit the user thinks in.
  const moneyLabel = (value: BigNumber) =>
    isPesos ? copLabel(value) : usdLabel(value.times(inputToken.priceUsd ?? 0))
  const moneyBalanceLabel = (value: BigNumber) =>
    isPesos ? copBalanceLabel(value) : usdBalanceLabel(value.times(inputToken.priceUsd ?? 0))

  const termName =
    categoryId !== null ? termLabel(t, categoryId, pool, catalogueCategory?.secs) : ''
  const termRate = categoryId !== null ? termRateEa(catalogueCategory, pool) : null

  const feeLabel = useMemo(() => {
    const { maxFeeAmount, feeCurrency } = getFeeCurrencyAndAmounts(prepareTransactionsResult)
    if (!maxFeeAmount || !feeCurrency) return undefined
    const feeUsd = maxFeeAmount.times(feeCurrency.priceUsd ?? 0)
    if (!feeUsd.gt(0)) return undefined
    const feeCop = usdToCop(feeUsd, copm)
    return t('amountStep.networkFee', {
      amount: feeCop
        ? copLabel(feeCop.integerValue(BigNumber.ROUND_UP))
        : usdLabel(BigNumber.max(feeUsd, 0.01)),
    })
  }, [prepareTransactionsResult, copm])

  // Max on a deposit is one tap: when the fee has to come out of the
  // balance, lower the amount right away instead of asking for a second tap.
  useEffect(() => {
    if (isWithdrawal || selectedPercentage !== 1) return
    if (prepareTransactionsResult?.type !== 'need-decrease-spend-amount-for-gas') return
    setSelectedPercentage(null)
    replaceAmount(
      prepareTransactionsResult.decreasedSpendAmount
        .decimalPlaces(isPesos ? 0 : inputToken.decimals, BigNumber.ROUND_DOWN)
        .toString()
    )
    setFeeAdjusted(true)
  }, [prepareTransactionsResult, selectedPercentage])

  const onSelectPercentageAmount = (percentage: number) => {
    // Pesos are whole pesos on screen, max included. A deposit spends the
    // amount given (useMax does not change it), so the centavos stay put.
    if (isPesos && !isWithdrawal) {
      replaceAmount(
        balanceInInputToken.times(percentage).decimalPlaces(0, BigNumber.ROUND_DOWN).toString()
      )
    } else {
      handleSelectPercentageAmount(percentage)
    }
    setSelectedPercentage(percentage)
    setFeeAdjusted(false)

    AppAnalytics.track(SendEvents.send_percentage_selected, {
      tokenId: inputToken.tokenId,
      tokenAddress: inputToken.address,
      networkId: inputToken.networkId,
      percentage: percentage * 100,
      flow: 'earn',
    })
  }

  const setAmountFromKeypad = (next: string) => {
    setSelectedPercentage(null)
    setFeeAdjusted(false)
    handleAmountInputChange(next === '' ? '' : formatNumber(next))
  }

  const onInputChange = (value: string) => {
    setSelectedPercentage(null)
    handleAmountInputChange(value)
  }

  const onSelectToken = (token: TokenBalance) => {
    setInputToken(token)
    replaceAmount('')
    setSelectedPercentage(null)
    setFeeAdjusted(false)
    tokenBottomSheetRef.current?.close()
    // NOTE: analytics is already fired by the bottom sheet, don't need one here
  }

  const onOpenTokenPicker = () => {
    tokenBottomSheetRef.current?.snapToIndex(0)
    AppAnalytics.track(SendEvents.token_dropdown_opened, {
      currentTokenId: inputToken.tokenId,
      currentTokenAddress: inputToken.address,
      currentNetworkId: inputToken.networkId,
    })
  }

  const useMaxAction: LineAction = {
    label: t('amountStep.useMax'),
    onPress: () => onSelectPercentageAmount(1),
    testID: 'EarnEnterAmount/UseMax',
  }

  const idleLine = (): AmountLine => {
    if (isWithdrawal) return { kind: 'info' }
    if (mode === 'swap-deposit' && categoryId !== null) {
      return { kind: 'info', left: t('earnFlow.amountStep.swapLine', { term: termName }) }
    }
    if (categoryId !== null) {
      return {
        kind: 'info',
        left: t('earnFlow.amountStep.termRate', {
          term: termName,
          rate: termRate !== null ? `${formatRate(termRate)}%` : '--',
        }),
        right: minDeposit
          ? t('earnFlow.amountStep.minLine', {
              amount: copLabel(minDeposit.integerValue(BigNumber.ROUND_UP)),
            })
          : undefined,
      }
    }
    const dollarRate = getTotalYieldRate(pool).toNumber()
    return {
      kind: 'info',
      left: t('earnFlow.amountStep.termRate', {
        term: t('earnFlow.review.dollarsFlexible'),
        rate: Number.isFinite(dollarRate) && dollarRate > 0 ? `${formatRate(dollarRate)}%` : '--',
      }),
    }
  }

  const possibleLine = (amountIn: BigNumber): AmountLine => {
    if (isWithdrawal) {
      const showEarnings = !!pool.dataProps.withdrawalIncludesClaim && rewardsUsd.gt(0)
      return {
        kind: 'info',
        left: showEarnings
          ? t('earnFlow.amountStep.withEarnings', { amount: `+${usdLabel(rewardsUsd)}` })
          : undefined,
        right: feeLabel,
      }
    }
    if (mode === 'swap-deposit' && categoryId !== null) {
      return {
        kind: 'info',
        left: t('earnFlow.amountStep.swapLine', { term: termName }),
        right: feeLabel,
      }
    }
    if (categoryId !== null) {
      const isFlexible = categoryId === FLEXIBLE_CATEGORY
      const days = isFlexible ? FLEXIBLE_EARN_DAYS : termDays(catalogueCategory?.secs)
      const estimate = days !== null ? estimateEarnings(amountIn, termRate, days) : null
      if (!estimate) {
        const idle = idleLine()
        return { kind: 'info', left: idle.kind === 'info' ? idle.left : undefined, right: feeLabel }
      }
      const earned = `+${copLabel(estimate)}`
      return {
        kind: 'info',
        left: isFlexible
          ? t('earnFlow.amountStep.earnFlex', { amount: earned })
          : t('earnFlow.amountStep.earnTerm', { amount: earned }),
        earned,
        right: feeLabel,
      }
    }
    const estimateUsd = estimateEarnings(
      amountIn.times(inputToken.priceUsd ?? 0),
      getTotalYieldRate(pool).toNumber(),
      DOLLAR_EARN_DAYS
    )
    const earned = estimateUsd ? `+${usdLabel(estimateUsd)}` : undefined
    return {
      kind: 'info',
      left: earned ? t('earnFlow.amountStep.earnYear', { amount: earned }) : undefined,
      earned,
      right: feeLabel,
    }
  }

  const amountLine = (): AmountLine => {
    if (!tokenAmount || tokenAmount.lte(0)) return idleLine()
    if (isOverBalance) {
      return { kind: 'error', text: t('amountStep.notEnough'), action: useMaxAction }
    }
    if (isBelowMin && minDeposit) {
      return {
        kind: 'error',
        text: t('earnFlow.amountStep.belowMin', {
          amount: copLabel(minDeposit.integerValue(BigNumber.ROUND_UP)),
        }),
      }
    }
    if (prepareTransactionError) {
      if (isWithdrawal) return { kind: 'error', text: t('neeruVaults.errors.closeFailed') }
      const code = categoryId !== null ? extractNeeruErrorCode(prepareTransactionError) : null
      const backendMin =
        code === 'AMOUNT_BELOW_MIN'
          ? (extractNeeruMinAmount(prepareTransactionError) ?? minDeposit)
          : null
      if (backendMin) {
        return {
          kind: 'error',
          text: t('earnFlow.amountStep.belowMin', {
            amount: copLabel(backendMin.integerValue(BigNumber.ROUND_UP)),
          }),
        }
      }
      return {
        kind: 'error',
        text: t(mapNeeruErrorToI18nKey(code)),
        action:
          code && TERM_UNAVAILABLE_CODES.has(code)
            ? {
                label: t('earnFlow.amountStep.seeOtherTerms'),
                onPress: () => navigate(Screens.EarnHome, { activeEarnTab: EarnTabType.AllPools }),
                testID: 'EarnEnterAmount/SeeOtherTerms',
              }
            : undefined,
      }
    }
    if (prepareTransactionsResult?.type === 'need-decrease-spend-amount-for-gas') {
      const decreased = isWithdrawal
        ? prepareTransactionsResult.decreasedSpendAmount.times(pool.pricePerShare[0])
        : prepareTransactionsResult.decreasedSpendAmount
      const missing = BigNumber.max(tokenAmount.minus(decreased), 0)
      return {
        kind: 'error',
        text: t('amountStep.feeShort', {
          amount: isPesos
            ? copLabel(missing.integerValue(BigNumber.ROUND_UP))
            : moneyLabel(missing),
        }),
        action: {
          label: t('amountStep.useMax'),
          onPress: () => {
            setSelectedPercentage(null)
            replaceAmount(
              decreased
                .decimalPlaces(isPesos ? 0 : inputToken.decimals, BigNumber.ROUND_DOWN)
                .toString()
            )
          },
          testID: 'EarnEnterAmount/UseMax',
        },
      }
    }
    if (prepareTransactionsResult?.type === 'not-enough-balance-for-gas') {
      return { kind: 'error', text: t('earnFlow.amountStep.noFeeBalance') }
    }
    if (prepareTransactionsResult?.type === 'possible') {
      const possible = possibleLine(tokenAmount)
      return feeAdjusted && possible.kind === 'info'
        ? { ...possible, note: t('amountStep.feeAdjusted') }
        : possible
    }
    return idleLine()
  }

  const line = amountLine()

  const onPressContinue = () => {
    if (!tokenAmount) {
      // Guard fired despite the button being enabled -> state race. Sentry
      // gets it instead of a silent support ticket.
      captureBusinessError(new Error('earn_enter_amount_continue_silent_return'), {
        feature: 'earn',
        provider: 'earn-vault',
        action: 'enter_amount_continue_button',
        errorCode: 'silent_return_guard',
        extra: {
          hasTokenAmount: !!tokenAmount,
          hasTransactionToken: !!transactionToken,
          mode,
          poolAppId: pool?.appId,
        },
      })
      return
    }
    AppAnalytics.track(EarnEvents.earn_enter_amount_continue_press, {
      // TokenAmount is always deposit token
      amountInUsd: tokenAmount.multipliedBy(inputToken.priceUsd ?? 0).toFixed(2),
      amountEnteredIn: amountType,
      depositTokenId: pool.dataProps.depositTokenId,
      networkId: inputToken.networkId,
      providerId: pool.appId,
      poolId: pool.positionId,
      fromTokenId: inputToken.tokenId,
      fromTokenAmount: tokenAmount.toString(),
      mode,
      depositTokenAmount: isWithdrawal
        ? undefined
        : swapTransaction
          ? getSwapToAmountInDecimals({ swapTransaction, fromAmount: tokenAmount }).toString()
          : tokenAmount.toString(),
    })

    navigate(Screens.EarnConfirmationScreen, {
      pool,
      mode,
      inputAmount: tokenAmount.toString(),
      useMax: selectedPercentage === 1,
      step: { current: Math.min(step.current + 1, step.total), total: step.total },
      ...(!isWithdrawal && { inputTokenId: inputToken.tokenId, returnTo }),
    })
  }

  const availableLabel = isWithdrawal
    ? t('earnFlow.amountStep.invested', { amount: moneyBalanceLabel(balanceInInputToken) })
    : t('earnFlow.amountStep.available', { amount: moneyBalanceLabel(balanceInInputToken) })

  const allowDecimal = !isPesos

  // Small phones: the line sits in the footer, so the end of the scroll is the amount
  // itself and the typed digits are never cut.
  const keepAmountInView = () =>
    small || line.kind === 'error'
      ? scrollRef.current?.scrollToEnd({ animated: false })
      : scrollRef.current?.scrollTo({ y: amountY.current, animated: false })

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={isWithdrawal ? t('earnFlow.withdrawStep.title') : t('earnFlow.intro.title')}
      />
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.contentContainer}
        // When the fixed footer leaves too little room for the whole top part, start the
        // view at the currency row so the amount right below it stays visible.
        // An error line can run several lines, so it wins over the currency row.
        onContentSizeChange={keepAmountInView}
        onLayout={keepAmountInView}
        keyboardShouldPersistTaps="handled"
      >
        <StepProgress
          step={step.current}
          totalSteps={step.total}
          testID="EarnEnterAmount/StepProgress"
        />
        <Text style={styles.question}>
          {isWithdrawal
            ? t('earnFlow.enterAmount.titleWithdraw')
            : t('earnFlow.amountStep.question')}
        </Text>

        <View
          onLayout={(event) => {
            amountY.current = event.nativeEvent.layout.y
          }}
        >
          <TokenEnterAmount
            testID="EarnEnterAmount"
            token={amountToken}
            inputValue={amount}
            inputRef={inputRef}
            tokenAmount={processedAmounts.token.displayAmount}
            localAmount={processedAmounts.local.displayAmount}
            onInputChange={onInputChange}
            amountType={amountType}
            onOpenTokenPicker={availableInputTokens.length > 1 ? onOpenTokenPicker : undefined}
            hasError={isOverBalance}
            availableLabel={availableLabel}
            showSoftInputOnFocus={false}
            compact={small}
            onPressMax={small ? () => onSelectPercentageAmount(1) : undefined}
            showExchangeAmount={!isPesos}
          />
        </View>

        {!small && <AmountLineView line={line} />}
      </ScrollView>
      <View style={styles.spacer} />
      {/* Fixed footer, as in Pagar: amount above stays visible and the button never scrolls away. */}
      <View
        style={[
          styles.footer,
          small && styles.footerSmall,
          // Screen already pads the bottom safe area.
          { paddingBottom: Spacing.Regular16 },
        ]}
      >
        {/* Small phones: the quote or the error stays above the keypad. */}
        {small && <AmountLineView compact line={line} />}
        {!small && (
          <EnterAmountOptions
            inline
            onPressAmount={onSelectPercentageAmount}
            selectedAmount={selectedPercentage}
            flow="earn"
            testID="EarnEnterAmount/AmountOptions"
          />
        )}

        <NumberKeypad
          compact
          testID="EarnEnterAmount/Keypad"
          onDigitPress={(digit) =>
            setAmountFromKeypad(amount === '0' ? `${digit}` : `${amount}${digit}`)
          }
          onBackspacePress={() => setAmountFromKeypad(amount.slice(0, -1))}
          onBackspaceLongPress={() => setAmountFromKeypad('')}
          decimalSeparator={allowDecimal ? formatNumber('.') : undefined}
          onDecimalPress={
            allowDecimal
              ? () => {
                  if (!amount.includes('.')) setAmountFromKeypad(amount ? `${amount}.` : '0.')
                }
              : undefined
          }
        />

        <Button
          onPress={onPressContinue}
          text={t('earnFlow.amountStep.review')}
          size={BtnSizes.FULL}
          disabled={!transactionIsPossible}
          showLoading={isPreparingTransactions}
          testID="EarnEnterAmount/Continue"
        />
      </View>

      <TokenBottomSheet
        forwardedRef={tokenBottomSheetRef}
        origin={TokenPickerOrigin.Earn}
        onTokenSelected={onSelectToken}
        tokens={availableInputTokens}
        title={t('sendEnterAmountScreen.selectToken')}
        titleStyle={styles.sheetTitle}
      />
    </Screen>
  )
}

function AmountLineView({ line, compact = false }: { line: AmountLine; compact?: boolean }) {
  const lineStyle = compact ? [styles.line, styles.lineCompact] : styles.line
  if (line.kind === 'error') {
    return (
      <View style={lineStyle} testID="EarnEnterAmount/Line">
        <View style={styles.errorText}>
          <Warning color={Colors.errorDark} size={16} />
          <Text style={styles.lineError} testID="EarnEnterAmount/LineError">
            {line.text}
          </Text>
        </View>
        {line.action && (
          <Touchable
            onPress={line.action.onPress}
            style={styles.lineAction}
            testID={line.action.testID}
            accessibilityRole="button"
          >
            <Text style={styles.lineActionText}>{line.action.label}</Text>
          </Touchable>
        )}
      </View>
    )
  }

  const { left, earned, right, note } = line
  let leftContent: React.ReactNode = left
  if (left && earned) {
    const at = left.indexOf(earned)
    if (at >= 0) {
      leftContent = (
        <>
          {left.slice(0, at)}
          <Text style={styles.earned}>{earned}</Text>
          {left.slice(at + earned.length)}
        </>
      )
    }
  }

  return (
    <>
      <View style={lineStyle} testID="EarnEnterAmount/Line">
        <Text style={styles.lineInfo} testID="EarnEnterAmount/LineInfo">
          {leftContent}
        </Text>
        {!!right && (
          <Text style={styles.lineFee} testID="EarnEnterAmount/LineFee">
            {right}
          </Text>
        )}
      </View>
      {!!note && (
        <Text style={styles.lineInfo} testID="EarnEnterAmount/FeeAdjusted">
          {note}
        </Text>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  contentContainer: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Smallest8,
    gap: Spacing.Regular16,
  },
  footer: {
    paddingHorizontal: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
  footerSmall: {
    gap: Spacing.Smallest8,
  },
  question: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.Smallest8,
    minHeight: 44,
  },
  lineCompact: {
    minHeight: 20,
  },
  errorText: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
  },
  lineError: {
    ...typeScale.bodyXSmall,
    color: Colors.errorDark,
    flexShrink: 1,
  },
  lineAction: {
    minHeight: 44,
    justifyContent: 'center',
  },
  lineActionText: {
    ...typeScale.labelSemiBoldXSmall,
    color: Colors.primary,
  },
  lineInfo: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
    flexShrink: 1,
  },
  earned: {
    color: Colors.successDark,
  },
  lineFee: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  spacer: {
    flexGrow: 1,
  },
  sheetTitle: {
    ...typeScale.titleMedium,
    marginBottom: Spacing.Thick24,
  },
})

export default EarnEnterAmount
