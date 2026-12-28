import BigNumber from 'bignumber.js'
import React, { ComponentType, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Platform,
  TextInput as RNTextInput,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  View,
  useWindowDimensions,
} from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SendEvents } from 'src/analytics/Events'
import { copLabel } from 'src/bridgeramp/display'
import AmountKeypad from 'src/components/AmountKeypad'
import { SMALL_SCREEN_HEIGHT } from 'src/components/NumberKeypad'
import BackButton from 'src/components/BackButton'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes } from 'src/components/Button'
import { ErrorMessage } from 'src/components/ErrorMessage'
import Screen from 'src/components/Screen'
import StepProgress from 'src/components/StepProgress'
import { useKeepInView } from 'src/components/useKeepInView'
import TextInput from 'src/components/TextInput'
import TokenEnterAmount, {
  FETCH_UPDATED_TRANSACTIONS_DEBOUNCE_TIME_MS,
  useEnterAmount,
} from 'src/components/TokenEnterAmount'
import Touchable from 'src/components/Touchable'
import CustomHeader from 'src/components/header/CustomHeader'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { useSelector } from 'src/redux/hooks'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import EnterAmountOptions from 'src/send/EnterAmountOptions'
import {
  SendOtherTokens,
  SendTokenGroups,
  formatSendAmount,
  trackSendTokenSelected,
  useSendTokenName,
} from 'src/send/SendTokenChoices'
import { getSendTokenOptions } from 'src/send/sendTokenOptions'
import { AmountEnteredIn } from 'src/send/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { feeMissingText } from 'src/tokens/feeMissingText'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { convertTokenToLocalAmount } from 'src/tokens/utils'
import Logger from 'src/utils/Logger'
import { PreparedTransactionsResult, getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'

const TAG_ENTER_AMOUNT = 'send/EnterAmount'

export interface ProceedArgs {
  tokenAmount: BigNumber
  localAmount: BigNumber | null
  token: TokenBalance
  amountEnteredIn: AmountEnteredIn
}

type ProceedComponentProps = Omit<ProceedArgs, 'tokenAmount'> & {
  onPressProceed(args: ProceedArgs): void
  disabled: boolean
  tokenAmount: BigNumber | null
  showLoading?: boolean
}

interface Props {
  tokens: TokenBalance[]
  defaultToken?: TokenBalance
  prepareTransactionsResult?: PreparedTransactionsResult
  prepareTransactionsLoading: boolean
  onClearPreparedTransactions(): void
  onRefreshPreparedTransactions(
    amount: BigNumber,
    token: TokenBalance,
    feeCurrencies: TokenBalance[]
  ): void
  prepareTransactionError?: Error
  tokenSelectionDisabled?: boolean
  onPressProceed(args: ProceedArgs): void
  disableProceed?: boolean
  children?: React.ReactNode
  ProceedComponent: ComponentType<ProceedComponentProps>
  disableBalanceCheck?: boolean
  recipientName?: string | null
  // Position in the send flow: 3 of 4 after the currency step, 2 of 3 without it.
  step?: number
  totalSteps?: number
  initialAmount?: string
}

export const SendProceed = ({
  tokenAmount,
  localAmount,
  token,
  amountEnteredIn,
  disabled,
  onPressProceed,
  showLoading,
}: ProceedComponentProps) => {
  const { t } = useTranslation()
  // Defensive: fold !tokenAmount into `disabled` so the button greys out
  // whenever the amount parser has not produced a BigNumber yet. Reports
  // from 2026-09-05 (Reno 14F + Redmi Note 13, 1.118.13) described a
  // silent Revisar tap: no navigation, no Sentry exception. Root cause
  // was the `tokenAmount && onPressProceed(...)` short-circuit inside
  // onPress - if a prior valid entry left `prepareTransactionsResult`
  // at type 'possible' AND the user re-edited the amount to a value the
  // parser could not immediately resolve (comma-vs-dot decimal on some
  // OEM keyboards, or a race between input change and prepare refetch),
  // the button stayed visually active but the tap did nothing. Folding
  // into `disabled` makes the state visible; the log-and-capture in
  // onPress catches the residual case where the tap still fires with a
  // null amount (would go silently unreported before).
  const isReady = !disabled && !!tokenAmount
  return (
    <Button
      onPress={() => {
        if (tokenAmount) {
          onPressProceed({ tokenAmount, localAmount, token, amountEnteredIn })
          return
        }
        // Guard fired: telemetry so we see when the button was enabled
        // but the parsed amount is missing. Fingerprint groups distinct
        // from other send failures. beforeSend PII scrub drops any
        // stray amount / address strings if the caller ever adds them.
        Logger.warn(TAG_ENTER_AMOUNT, 'SendProceed onPress fired with null tokenAmount', {
          tokenSymbol: token?.symbol,
          amountEnteredIn,
        })
        captureBusinessError(new Error('send_proceed_null_token_amount'), {
          feature: 'send',
          provider: 'internal',
          action: 'review_button',
          errorCode: 'null_token_amount',
          extra: {
            tokenSymbol: token?.symbol,
            amountEnteredIn,
            hasLocalAmount: !!localAmount,
          },
        })
      }}
      text={t('review')}
      style={styles.reviewButton}
      size={BtnSizes.FULL}
      disabled={!isReady}
      showLoading={showLoading}
      testID="SendEnterAmount/ReviewButton"
    />
  )
}

export default function EnterAmount({
  tokens,
  defaultToken,
  prepareTransactionsLoading,
  prepareTransactionsResult,
  onClearPreparedTransactions,
  onRefreshPreparedTransactions,
  prepareTransactionError,
  tokenSelectionDisabled = false,
  onPressProceed,
  disableProceed = false,
  children,
  ProceedComponent,
  disableBalanceCheck = false,
  recipientName,
  step = 3,
  totalSteps = 4,
  initialAmount,
}: Props) {
  const { t } = useTranslation()
  const small = useWindowDimensions().height < SMALL_SCREEN_HEIGHT
  const [token, setToken] = useState<TokenBalance>(() => defaultToken ?? tokens[0])
  const [selectedPercentage, setSelectedPercentage] = useState<number | null>(null)
  const [feeAdjusted, setFeeAdjusted] = useState(false)
  const feeCurrencies = useSelector((state) => feeCurrenciesSelector(state, token.networkId))
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const { maxFeeAmount, feeCurrency } = getFeeCurrencyAndAmounts(prepareTransactionsResult)
  const feeToken = feeCurrency ?? feeCurrencies[0]
  const tokenName = useSendTokenName()
  const tokenOptions = useMemo(() => getSendTokenOptions(tokens), [tokens])
  const isPesos = token.tokenId === networkConfig.copmTokenId

  const inputRef = useRef<RNTextInput>(null)
  const tokenBottomSheetRef = useRef<BottomSheetModalRefType>(null)
  const [sheetList, setSheetList] = useState<'groups' | 'dollars' | 'all'>('groups')

  const {
    amount,
    amountType,
    processedAmounts,
    replaceAmount,
    handleAmountInputChange,
    handleSelectPercentageAmount,
  } = useEnterAmount({
    token,
    inputRef,
    onHandleAmountInputChange: () => {
      setSelectedPercentage(null)
    },
  })

  useEffect(() => {
    if (initialAmount) {
      replaceAmount(initialAmount)
    }
  }, [])

  useEffect(() => {
    onClearPreparedTransactions()

    const canRefresh =
      processedAmounts.token.bignum &&
      processedAmounts.token.bignum.gt(0) &&
      processedAmounts.token.bignum.lte(token.balance)
    if (!canRefresh) return

    const debouncedRefreshTransactions = setTimeout(() => {
      return onRefreshPreparedTransactions(processedAmounts.token.bignum!, token, feeCurrencies)
    }, FETCH_UPDATED_TRANSACTIONS_DEBOUNCE_TIME_MS)

    return () => clearTimeout(debouncedRefreshTransactions)
  }, [processedAmounts.token.bignum?.toString(), token])

  const onOpenTokenPicker = () => {
    setSheetList('groups')
    tokenBottomSheetRef.current?.snapToIndex(0)
    AppAnalytics.track(SendEvents.token_dropdown_opened, {
      currentTokenId: token.tokenId,
      currentTokenAddress: token.address,
      currentNetworkId: token.networkId,
    })
  }

  const onSelectToken = (selectedToken: TokenBalance, index: number) => {
    trackSendTokenSelected(selectedToken, index)
    setToken(selectedToken)
    replaceAmount('')
    setSelectedPercentage(null)
    setFeeAdjusted(false)
    tokenBottomSheetRef.current?.close()
  }

  const onPressDollars = () => {
    if (tokenOptions.dollars.length === 1) {
      onSelectToken(tokenOptions.dollars[0], 1)
    } else {
      setSheetList('dollars')
    }
  }

  const onSelectPercentageAmount = (percentage: number) => {
    if (isPesos) {
      // Pesos are entered without decimals.
      replaceAmount(
        token.balance.times(percentage).decimalPlaces(0, BigNumber.ROUND_DOWN).toString()
      )
    } else {
      handleSelectPercentageAmount(percentage)
    }
    setSelectedPercentage(percentage)
    setFeeAdjusted(false)

    AppAnalytics.track(SendEvents.send_percentage_selected, {
      tokenId: token.tokenId,
      tokenAddress: token.address,
      networkId: token.networkId,
      percentage: percentage * 100,
      flow: 'send',
    })
  }

  const setAmountFromKeypad = (formatted: string) => {
    setSelectedPercentage(null)
    setFeeAdjusted(false)
    handleAmountInputChange(formatted)
  }

  const showLowerAmountError =
    processedAmounts.token.bignum &&
    !processedAmounts.token.bignum.lte(token.balance) &&
    !disableBalanceCheck
  const decreaseForFee =
    !showLowerAmountError &&
    prepareTransactionsResult?.type === 'need-decrease-spend-amount-for-gas'
      ? prepareTransactionsResult
      : null
  const noFeeBalance =
    !showLowerAmountError && prepareTransactionsResult?.type === 'not-enough-balance-for-gas'
      ? prepareTransactionsResult
      : null
  const transactionIsPossible =
    !showLowerAmountError &&
    prepareTransactionsResult &&
    prepareTransactionsResult.type === 'possible' &&
    prepareTransactionsResult.transactions.length > 0

  const disabled =
    disableProceed ||
    (disableBalanceCheck ? !!processedAmounts.token.bignum?.isZero() : !transactionIsPossible)

  const amountForFee = decreaseForFee
    ? decreaseForFee.decreasedSpendAmount.decimalPlaces(
        isPesos ? 0 : token.decimals,
        BigNumber.ROUND_DOWN
      )
    : null
  const missingForFee =
    decreaseForFee && processedAmounts.token.bignum
      ? processedAmounts.token.bignum.minus(decreaseForFee.decreasedSpendAmount)
      : null

  // Max is one tap: when the fee comes out of the same balance, lower the
  // amount right away and say so instead of asking for a second tap.
  useEffect(() => {
    if (selectedPercentage !== 1 || !amountForFee || !amountForFee.gt(0)) return
    setSelectedPercentage(null)
    replaceAmount(amountForFee.toString())
    setFeeAdjusted(true)
  }, [amountForFee?.toString(), selectedPercentage])

  const feeLocal =
    maxFeeAmount && feeToken
      ? convertTokenToLocalAmount({
          tokenAmount: maxFeeAmount,
          tokenInfo: feeToken,
          usdToLocalRate,
        })
      : null
  const feeLabel = feeLocal
    ? copLabel(feeLocal.integerValue(BigNumber.ROUND_UP))
    : maxFeeAmount && feeToken
      ? formatSendAmount(feeToken, maxFeeAmount)
      : null

  const name = recipientName || null

  const retryPrepare = () => {
    const tokenAmount = processedAmounts.token.bignum
    if (tokenAmount?.gt(0)) onRefreshPreparedTransactions(tokenAmount, token, feeCurrencies)
  }

  // Under 740 pt the line sits at the top of the fixed footer, so it stays visible with the
  // keypad and the end of the scroll is the amount itself.
  const amountLine = showLowerAmountError ? (
    <View style={styles.lineRow} testID="SendEnterAmount/NotEnoughBalanceWarning">
      <Text style={[styles.lineText, styles.errorText]}>
        {t('sendFlow.amount.overBalance', {
          amount: formatSendAmount(token, token.balance),
          coin: tokenName(token),
        })}
      </Text>
      <Touchable
        onPress={() => onSelectPercentageAmount(1)}
        style={styles.lineAction}
        testID="SendEnterAmount/UseMax"
      >
        <Text style={styles.lineActionText}>{t('sendFlow.amount.useMax')}</Text>
      </Touchable>
    </View>
  ) : small && prepareTransactionError ? (
    // The technical banner does not fit above the keypad; the retry does.
    <View style={styles.lineRow} testID="SendEnterAmount/PrepareFailed">
      <Text style={[styles.lineText, styles.errorText]}>{t('sendFlow.amount.prepareFailed')}</Text>
      <Touchable
        onPress={retryPrepare}
        style={styles.lineAction}
        testID="SendEnterAmount/PrepareRetry"
      >
        <Text style={styles.lineActionText}>{t('common.retry')}</Text>
      </Touchable>
    </View>
  ) : decreaseForFee && missingForFee ? (
    <Text
      style={[styles.lineText, styles.errorText, styles.lineRow]}
      testID="SendEnterAmount/MaxAmountWarning"
    >
      {t('sendFlow.amount.missingFee', {
        amount: formatSendAmount(decreaseForFee.feeCurrency, missingForFee),
        coin: tokenName(decreaseForFee.feeCurrency),
      })}
    </Text>
  ) : noFeeBalance ? (
    <Text
      style={[styles.lineText, styles.errorText, styles.lineRow]}
      testID="SendEnterAmount/NotEnoughForGasWarning"
    >
      {feeMissingText(t, {
        feeSymbols: noFeeBalance.feeCurrencies.map((c) => c.symbol),
        shortfall: noFeeBalance.shortfall,
        usdToLocalRate,
        localCurrencySymbol,
      })}
    </Text>
  ) : (
    <View style={styles.lineRow} testID="SendEnterAmount/InfoLine">
      {feeAdjusted && transactionIsPossible ? (
        <Text style={[styles.lineText, styles.flex]} testID="SendEnterAmount/FeeAdjusted">
          {t('amountStep.feeAdjusted')}
        </Text>
      ) : (
        <Text style={[styles.lineText, styles.flex]} numberOfLines={1}>
          {name ? t('sendFlow.amount.for', { name }) : ''}
        </Text>
      )}
      {!!feeLabel && !!amount && (
        <Text style={styles.lineText} testID="SendEnterAmount/Fee">
          {t('sendFlow.amount.feeApprox', { amount: feeLabel })}
        </Text>
      )}
    </View>
  )

  const cardInView = useKeepInView(small)
  const amountTitle = name ? t('sendFlow.amount.title', { name }) : t('sendFlow.amount.titleNoName')

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('sendSelectRecipient.header')}
      />
      <View style={styles.stepProgress}>
        <StepProgress step={step} totalSteps={totalSteps} />
      </View>
      {/* On small phones the question stays fixed so the card below can scroll alone. */}
      {small && (
        <Text
          style={[styles.title, styles.titleFixed]}
          numberOfLines={2}
          testID="SendEnterAmount/TitleFixed"
        >
          {amountTitle}
        </Text>
      )}
      <ScrollView
        ref={cardInView.scrollRef}
        style={styles.scroll}
        contentContainerStyle={[styles.contentContainer]}
        onLayout={cardInView.onViewportLayout}
        keyboardShouldPersistTaps="handled"
      >
        {!small && <Text style={styles.title}>{amountTitle}</Text>}
        <View onLayout={cardInView.onTargetLayout}>
          <TokenEnterAmount
            compact={small}
            testID="SendEnterAmount"
            token={token}
            tokenName={tokenName(token)}
            inputValue={amount}
            inputRef={inputRef}
            tokenAmount={processedAmounts.token.displayAmount}
            localAmount={processedAmounts.local.displayAmount}
            onInputChange={setAmountFromKeypad}
            amountType={amountType}
            onOpenTokenPicker={tokenSelectionDisabled ? undefined : onOpenTokenPicker}
            hasError={!!showLowerAmountError}
            onPressMax={small ? () => onSelectPercentageAmount(1) : undefined}
            availableLabel={t('sendFlow.amount.available', {
              amount: formatSendAmount(token, token.balance),
            })}
            showSoftInputOnFocus={false}
            showExchangeAmount={!isPesos}
          />
        </View>

        {!small && amountLine}

        {prepareTransactionError && !small && (
          <ErrorMessage
            error={prepareTransactionError}
            context={{ screen: 'SendEnterAmount', action: 'prepareTransaction' }}
            variant="banner"
          />
        )}

        {children}
      </ScrollView>

      {/* Fixed footer as in Pagar: keypad and button never scroll off screen. */}
      <View style={styles.footer} testID="SendEnterAmount/Footer">
        {small && amountLine}
        {!small && (
          <EnterAmountOptions
            inline
            onPressAmount={onSelectPercentageAmount}
            selectedAmount={selectedPercentage}
            flow="send"
            testID="SendEnterAmount/AmountOptions"
          />
        )}

        <AmountKeypad
          testID="SendEnterAmount/Keypad"
          amount={amount}
          onChange={setAmountFromKeypad}
          allowDecimal={!isPesos}
          // Always compact, as in Pagar: the full keypad spacing pushed the amount card out of
          // view on 6.1-6.3 inch phones (402x874 with safe areas).
          compact
        />

        {amountForFee && amountForFee.gt(0) ? (
          <Button
            onPress={() => {
              setSelectedPercentage(null)
              replaceAmount(amountForFee.toString())
            }}
            text={t('sendFlow.amount.useAmount', {
              amount: formatSendAmount(token, amountForFee),
            })}
            style={styles.reviewButton}
            size={BtnSizes.FULL}
            testID="SendEnterAmount/UseAmountForFee"
          />
        ) : (
          <ProceedComponent
            tokenAmount={processedAmounts.token.bignum}
            localAmount={processedAmounts.local.bignum}
            token={token}
            amountEnteredIn={amountType}
            onPressProceed={onPressProceed}
            disabled={disabled}
            showLoading={prepareTransactionsLoading}
          />
        )}
      </View>

      <BottomSheet
        forwardedRef={tokenBottomSheetRef}
        title={t('sendFlow.token.sheetTitle')}
        testId="SendEnterAmount/TokenSheet"
      >
        {sheetList !== 'groups' ? (
          <SendOtherTokens
            options={tokenOptions}
            selectedTokenId={token.tokenId}
            onSelect={onSelectToken}
            onNavigateAway={() => tokenBottomSheetRef.current?.close()}
            dollarsOnly={sheetList === 'dollars'}
          />
        ) : (
          <SendTokenGroups
            options={tokenOptions}
            selectedTokenId={token.tokenId}
            onSelect={onSelectToken}
            onPressDollars={onPressDollars}
            onPressMore={() => setSheetList('all')}
          />
        )}
      </BottomSheet>
    </Screen>
  )
}

const styles = StyleSheet.create({
  stepProgress: {
    paddingHorizontal: Spacing.Regular16,
  },
  contentContainer: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    flexGrow: 1,
    gap: Spacing.Smallest8,
  },
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  titleFixed: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Smallest8,
    marginBottom: 0,
  },
  input: {
    flex: 1,
    marginRight: Spacing.Smallest8,
  },
  amountInputError: {
    color: Colors.errorDark,
  },
  lineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
    minHeight: 44,
  },
  lineText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  errorText: {
    color: Colors.errorDark,
    flexShrink: 1,
  },
  lineAction: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
  },
  lineActionText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  flex: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  // Screen already pads the bottom safe area; adding insets here doubled it.
  footer: {
    paddingHorizontal: Spacing.Regular16,
    paddingBottom: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  reviewButton: {
    paddingTop: Spacing.Smallest8,
  },
})

export function AmountInput({
  inputValue,
  onInputChange,
  inputRef,
  inputStyle,
  autoFocus,
  placeholder = '0',
  testID = 'AmountInput',
  editable = true,
  hasError = false,
}: {
  inputValue: string
  onInputChange(value: string): void
  inputRef: React.MutableRefObject<RNTextInput | null>
  inputStyle?: StyleProp<TextStyle>
  autoFocus?: boolean
  placeholder?: string
  testID?: string
  editable?: boolean
  // When true, colors the typed amount red so the user gets predictive
  // feedback as they cross a validation threshold (over-balance, over-cap,
  // etc.). The inline InLineNotification below the input still explains
  // what went wrong; this prop is the fast visual signal.
  hasError?: boolean
}) {
  // the startPosition and inputRef variables exist to ensure TextInput
  // displays the start of the value for long values on Android
  // https://github.com/facebook/react-native/issues/14845
  const [startPosition, setStartPosition] = useState<number | undefined>(0)

  const handleSetStartPosition = (value?: number) => {
    if (Platform.OS === 'android') {
      setStartPosition(value)
    }
  }

  return (
    <View style={styles.input}>
      <TextInput
        forwardedRef={inputRef}
        onChangeText={(value) => {
          handleSetStartPosition(undefined)
          onInputChange(value)
        }}
        editable={editable}
        value={inputValue || undefined}
        placeholder={placeholder}
        keyboardType="decimal-pad"
        // Work around for RN issue with Samsung keyboards
        // https://github.com/facebook/react-native/issues/22005
        autoCapitalize="words"
        autoFocus={autoFocus}
        // unset lineHeight to allow ellipsis on long inputs on iOS. For
        // android, ellipses doesn't work and unsetting line height causes
        // height changes when amount is entered
        inputStyle={[
          inputStyle,
          Platform.select({ ios: { lineHeight: undefined } }),
          hasError && styles.amountInputError,
        ]}
        testID={testID}
        onBlur={() => {
          handleSetStartPosition(0)
        }}
        onFocus={() => {
          handleSetStartPosition(inputValue?.length ?? 0)
        }}
        onSelectionChange={() => {
          handleSetStartPosition(undefined)
        }}
        selection={
          Platform.OS === 'android' && typeof startPosition === 'number'
            ? { start: startPosition }
            : undefined
        }
      />
    </View>
  )
}
