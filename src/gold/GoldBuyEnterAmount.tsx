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
import { GoldEvents } from 'src/analytics/Events'
import BackButton from 'src/components/BackButton'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes } from 'src/components/Button'
import NumberKeypad, { SMALL_SCREEN_HEIGHT } from 'src/components/NumberKeypad'
import Screen from 'src/components/Screen'
import StepProgress from 'src/components/StepProgress'
import { TokenPickerOrigin } from 'src/components/TokenBottomSheet'
import TokenEnterAmount, { formatNumber, useEnterAmount } from 'src/components/TokenEnterAmount'
import CustomHeader from 'src/components/header/CustomHeader'
import { goldPriceUsdSelector } from 'src/gold/selectors'
import { XAUT0_DECIMALS } from 'src/gold/types'
import { useDolaresPayToken, useGoldBuyFlow } from 'src/gold/useGoldBuyFlow'
import { getLocalCurrencySymbol } from 'src/localCurrency/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import EnterAmountOptions from 'src/send/EnterAmountOptions'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { lossAmountLabel, lossPercentLabel } from 'src/swap/LossAcceptance'
import AmountLineView, { AmountLine, LineAction } from 'src/swap/AmountLine'
import ExchangeTokenSheet from 'src/swap/ExchangeTokenSheet'
import {
  exchangeAmountLabel,
  exchangeBalanceLabel,
  exchangeInputDecimals,
  localAmountLabel,
} from 'src/swap/exchangeFormat'
import {
  exchangeTokenName,
  isPesosToken,
  noGoodPriceText,
  noPriceText,
  SwapAmountIssue,
} from 'src/swap/useSwapFlow'
import { useTokenInfo } from 'src/tokens/hooks'
import { TokenBalance } from 'src/tokens/slice'
import { getTokenDisplayName } from 'src/tokens/utils'
import networkConfig from 'src/web3/networkConfig'

type Props = NativeStackScreenProps<StackParamList, Screens.GoldBuyEnterAmount>

const OUNCES_DISPLAY_DECIMALS = 6

// Comprar oro 2 de 3 (s5-06 family): how much Pesos or Dólares to spend,
// with the quoted ounces and fee on one line. Never continues without a quote.
export default function GoldBuyEnterAmount({ route }: Props) {
  // Small phones: the amount and the button stay on screen above the keypad.
  const small = useWindowDimensions().height < SMALL_SCREEN_HEIGHT
  const scrollRef = useRef<ScrollView>(null)
  const amountY = useRef(0)
  const { t } = useTranslation()
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const goldPriceUsd = useSelector(goldPriceUsdSelector)

  const [fromTokenId, setFromTokenId] = useState(
    route.params?.fromTokenId ?? networkConfig.copmTokenId
  )
  const [selectedPercentage, setSelectedPercentage] = useState<number | null>(null)
  const inputRef = useRef<RNTextInput>(null)
  const pickerRef = useRef<BottomSheetModalRefType>(null)

  const pesosToken = useTokenInfo(networkConfig.copmTokenId)
  const dolaresToken = useDolaresPayToken()

  const [amountForQuote, setAmountForQuote] = useState('')
  const flow = useGoldBuyFlow({ fromTokenId, amount: amountForQuote })
  const amountToken = flow.fromToken
  const inputDecimals = amountToken ? exchangeInputDecimals(amountToken) : 2
  const allowDecimal = inputDecimals > 0

  const {
    amount,
    amountType,
    processedAmounts,
    replaceAmount,
    handleAmountInputChange,
    handleSelectPercentageAmount,
  } = useEnterAmount({
    token: amountToken ?? ({ decimals: 18, balance: new BigNumber(0) } as TokenBalance),
    inputRef,
  })

  const tokenAmount = processedAmounts.token.bignum
  useEffect(() => {
    setAmountForQuote(tokenAmount && tokenAmount.gt(0) ? tokenAmount.toString() : '')
  }, [tokenAmount?.toString()])

  useEffect(() => {
    if (selectedPercentage !== 1 || flow.issue?.kind !== 'feeShort') return
    setSelectedPercentage(null)
    replaceAmount(
      flow.issue.decreasedSpendAmount.decimalPlaces(inputDecimals, BigNumber.ROUND_DOWN).toString()
    )
  }, [flow.issue, selectedPercentage])

  const fromName = exchangeTokenName(amountToken)

  const onSelectPercentageAmount = (percentage: number) => {
    if (!amountToken) return
    if (inputDecimals < amountToken.decimals) {
      replaceAmount(
        amountToken.balance
          .times(percentage)
          .decimalPlaces(inputDecimals, BigNumber.ROUND_DOWN)
          .toString()
      )
    } else {
      handleSelectPercentageAmount(percentage)
    }
    setSelectedPercentage(percentage)
  }

  const setAmountFromKeypad = (next: string) => {
    setSelectedPercentage(null)
    if (next !== '') {
      const [, decimals] = next.split('.')
      if (decimals !== undefined && decimals.length > inputDecimals) return
    }
    handleAmountInputChange(next === '' ? '' : formatNumber(next))
  }

  const onSelectToken = (token: TokenBalance) => {
    setFromTokenId(token.tokenId)
    replaceAmount('')
    setSelectedPercentage(null)
    AppAnalytics.track(GoldEvents.gold_buy_enter_amount, { amount: '0' })
  }

  const retryAction: LineAction = {
    label: t('swapFlow.retry'),
    onPress: () => flow.refresh(),
    testID: 'GoldBuyEnterAmount/Retry',
  }
  const useMaxAction: LineAction = {
    label: t('swapFlow.amount.useMax'),
    onPress: () => onSelectPercentageAmount(1),
    testID: 'GoldBuyEnterAmount/UseMax',
  }

  const issueLine = (issue: SwapAmountIssue): AmountLine => {
    switch (issue.kind) {
      case 'overBalance':
        return {
          kind: 'error',
          text: t('swapFlow.amount.notEnough', {
            amount: exchangeBalanceLabel(amountToken, issue.balance),
            token: fromName,
          }),
          action: useMaxAction,
        }
      case 'belowMin':
        return {
          kind: 'error',
          text: t('swapFlow.amount.min', {
            amount: exchangeAmountLabel(amountToken, issue.minAmount),
          }),
          action: {
            label: t('swapFlow.amount.useMin'),
            onPress: () => {
              setSelectedPercentage(null)
              replaceAmount(issue.minAmount.toString())
            },
            testID: 'GoldBuyEnterAmount/UseMin',
          },
        }
      case 'feeShort':
        return {
          kind: 'error',
          text: t('swapFlow.amount.feeShort', {
            amount: exchangeAmountLabel(
              amountToken,
              flow.parsedAmount.minus(issue.decreasedSpendAmount)
            ),
            token: fromName,
          }),
          action: {
            label: t('swapFlow.amount.useMax'),
            onPress: () => {
              setSelectedPercentage(null)
              replaceAmount(
                issue.decreasedSpendAmount
                  .decimalPlaces(inputDecimals, BigNumber.ROUND_DOWN)
                  .toString()
              )
            },
            testID: 'GoldBuyEnterAmount/UseMax',
          },
        }
      case 'feeMissing':
        return {
          kind: 'error',
          text: t('swapFlow.amount.feeShort', {
            amount: flow.networkFeeLocal
              ? localAmountLabel(localCurrencySymbol, flow.networkFeeLocal)
              : '',
            token: issue.feeTokens.map((symbol) => getTokenDisplayName(symbol)).join(' / '),
          }),
        }
      case 'offline':
        return { kind: 'error', text: t('swapFlow.amount.offline'), action: retryAction }
      case 'rateLimited':
        return {
          kind: 'error',
          text: t('swapFlow.amount.rateLimited', { seconds: issue.seconds }),
        }
      case 'noGoodPrice': {
        const maxAmount = issue.maxAmount
        if (!maxAmount) {
          return {
            kind: 'error',
            text: noGoodPriceText(t, issue),
            action: issue.tooLarge ? undefined : retryAction,
          }
        }
        return {
          kind: 'error',
          text: noGoodPriceText(t, { ...issue, tooLarge: issue.tooLarge ?? 'amount' }),
          action: {
            label: t('swapFlow.amount.tryUpTo', {
              amount: exchangeAmountLabel(amountToken, maxAmount),
            }),
            onPress: () => {
              setSelectedPercentage(null)
              replaceAmount(maxAmount.toString())
            },
            testID: 'GoldBuyEnterAmount/TryUpTo',
            below: true,
          },
        }
      }
      case 'noPrice':
        return { kind: 'error', text: noPriceText(t, issue), action: retryAction }
      case 'acceptLoss': {
        const maxAmount = issue.maxAmount
        return {
          kind: 'error',
          tone: 'warning',
          text: t('swapFlow.loss.amountLine', {
            amount: lossAmountLabel(issue.offer, amountToken, flow.xaut0Token),
            percent: lossPercentLabel(issue.offer),
          }),
          action: maxAmount
            ? {
                label: t('swapFlow.amount.tryUpTo', {
                  amount: exchangeAmountLabel(amountToken, maxAmount),
                }),
                onPress: () => {
                  setSelectedPercentage(null)
                  replaceAmount(maxAmount.toString())
                },
                testID: 'GoldBuyEnterAmount/TryUpTo',
                below: true,
              }
            : undefined,
        }
      }
    }
  }

  const line: AmountLine = (() => {
    if (flow.issue) return issueLine(flow.issue)
    if (!flow.parsedAmount.gt(0)) return { kind: 'empty' }
    if (flow.loading || !flow.receiveOunces) return { kind: 'quoting' }
    return {
      kind: 'info',
      left: t('goldFlow.buy.receiveOunces', {
        amount: flow.receiveOunces.toFormat(OUNCES_DISPLAY_DECIMALS, BigNumber.ROUND_DOWN),
      }),
      right: flow.networkFeeLocal
        ? t('swapFlow.amount.networkFee', {
            amount: localAmountLabel(localCurrencySymbol, flow.networkFeeLocal),
          })
        : undefined,
    }
  })()

  // Price per ounce in USD: the gold price feed, else what the quote implies.
  const pricePerOz = useMemo(() => {
    if (goldPriceUsd) return new BigNumber(goldPriceUsd)
    const spendUsd = flow.parsedAmount.times(amountToken?.priceUsd ?? 0)
    return flow.receiveOunces?.gt(0) ? spendUsd.dividedBy(flow.receiveOunces) : new BigNumber(0)
  }, [goldPriceUsd, flow.parsedAmount, amountToken?.priceUsd, flow.receiveOunces])

  const onPressContinue = () => {
    if (!flow.canReview) return
    const xautAmount = (flow.receiveOunces ?? new BigNumber(0)).decimalPlaces(
      XAUT0_DECIMALS,
      BigNumber.ROUND_DOWN
    )
    AppAnalytics.track(GoldEvents.gold_buy_quote_received, {
      fromAmount: flow.parsedAmount.toString(),
      toAmount: xautAmount.toString(),
    })
    const base = {
      fromTokenId,
      fromAmount: flow.parsedAmount.toString(),
      xautAmount: xautAmount.toString(),
      pricePerOz: pricePerOz.toString(),
      toTokenId: flow.xaut0Token.tokenId,
    }
    if (flow.isVirtualDolares || !flow.quote) {
      navigate(Screens.GoldBuyConfirmation, base)
      return
    }
    const { quote, preparedTransactions } = flow.quote
    navigate(Screens.GoldBuyConfirmation, {
      ...base,
      estimatedGasFee: quote.estimatedGasFee,
      gasFeeTokenId:
        preparedTransactions.type === 'possible'
          ? preparedTransactions.feeCurrency.tokenId
          : undefined,
      preparedTransactions: quote.preparedTransactions,
      swapProvider: quote.swapProvider,
      appFeePercentageIncludedInPrice: quote.appFeePercentageIncludedInPrice,
    })
  }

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
        title={t('goldFlow.buy.title')}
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
        <StepProgress step={2} totalSteps={3} testID="GoldBuyEnterAmount/StepProgress" />
        <Text style={styles.question}>{t('goldFlow.buy.amountTitle')}</Text>

        {amountToken && (
          <View
            onLayout={(event) => {
              amountY.current = event.nativeEvent.layout.y
            }}
          >
            <TokenEnterAmount
              testID="GoldBuyEnterAmount"
              token={amountToken}
              inputValue={amount}
              inputRef={inputRef}
              tokenAmount={processedAmounts.token.displayAmount}
              localAmount={processedAmounts.local.displayAmount}
              onInputChange={(value) => {
                setSelectedPercentage(null)
                handleAmountInputChange(value)
              }}
              amountType={amountType}
              onOpenTokenPicker={() => pickerRef.current?.snapToIndex(0)}
              hasError={flow.issue?.kind === 'overBalance'}
              availableLabel={t('swapFlow.amount.available', {
                amount: exchangeBalanceLabel(amountToken, amountToken.balance),
              })}
              showSoftInputOnFocus={false}
              compact={small}
              onPressMax={small ? () => onSelectPercentageAmount(1) : undefined}
              showExchangeAmount={!isPesosToken(amountToken.tokenId)}
            />
          </View>
        )}

        {!small && <AmountLineView line={line} testID="GoldBuyEnterAmount" />}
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
        {small && <AmountLineView compact line={line} testID="GoldBuyEnterAmount" />}
        {!small && (
          <EnterAmountOptions
            inline
            onPressAmount={onSelectPercentageAmount}
            selectedAmount={selectedPercentage}
            flow="gold_buy"
            testID="GoldBuyEnterAmount/AmountOptions"
          />
        )}

        <NumberKeypad
          compact
          testID="GoldBuyEnterAmount/Keypad"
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
          text={t('continue')}
          size={BtnSizes.FULL}
          disabled={!flow.canReview}
          testID="GoldBuyEnterAmount/Continue"
        />
      </View>

      <ExchangeTokenSheet
        forwardedRef={pickerRef}
        pesosToken={pesosToken}
        dolaresToken={dolaresToken}
        otherTokens={[]}
        origin={TokenPickerOrigin.Send}
        onSelect={onSelectToken}
      />
    </Screen>
  )
}

GoldBuyEnterAmount.navigationOptions = {
  headerShown: false,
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
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  spacer: {
    flex: 1,
  },
})
