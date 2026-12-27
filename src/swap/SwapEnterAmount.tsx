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
import { SwapEvents } from 'src/analytics/Events'
import BackButton from 'src/components/BackButton'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes } from 'src/components/Button'
import NumberKeypad, { SMALL_SCREEN_HEIGHT } from 'src/components/NumberKeypad'
import Screen from 'src/components/Screen'
import StepProgress from 'src/components/StepProgress'
import { TokenPickerOrigin } from 'src/components/TokenBottomSheet'
import TokenEnterAmount, { formatNumber, useEnterAmount } from 'src/components/TokenEnterAmount'
import CustomHeader from 'src/components/header/CustomHeader'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend'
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
import { Field } from 'src/swap/types'
import {
  exchangeAmountLabel,
  exchangeBalanceLabel,
  exchangeInputDecimals,
  localAmountLabel,
} from 'src/swap/exchangeFormat'
import {
  exchangeTokenName,
  isPesosToken,
  SwapAmountIssue,
  useSwapFlowQuote,
  useSwapTokens,
  noGoodPriceText,
  noPriceText,
} from 'src/swap/useSwapFlow'
import { TokenBalance } from 'src/tokens/slice'
import { getTokenDisplayName } from 'src/tokens/utils'
import networkConfig from 'src/web3/networkConfig'

type Props = NativeStackScreenProps<StackParamList, Screens.SwapEnterAmount>

// Amount step of Cambiar (s4-01 family): how much of the "from" token, with
// one info or error line, chips, keypad and Continuar to the review.
export default function SwapEnterAmount({ route }: Props) {
  // Small phones: the amount and the button stay on screen above the keypad.
  const small = useWindowDimensions().height < SMALL_SCREEN_HEIGHT
  const scrollRef = useRef<ScrollView>(null)
  const amountY = useRef(0)
  const { t } = useTranslation()
  const { origin, totalSteps = 3 } = route.params
  const step = totalSteps === 3 ? 2 : 1

  const [fromTokenId, setFromTokenId] = useState(route.params.fromTokenId)
  const [toTokenId, setToTokenId] = useState(route.params.toTokenId)
  const [selectedPercentage, setSelectedPercentage] = useState<number | null>(null)
  const inputRef = useRef<RNTextInput>(null)
  const pickerRef = useRef<BottomSheetModalRefType>(null)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)

  const { pickerFromTokens, areSwapTokensShuffled } = useSwapTokens()
  const fallbackToken = pickerFromTokens[0]
  const pickerToken = pickerFromTokens.find((token) => token.tokenId === fromTokenId)

  // The balance shown and used by the chips is the swap flow's own balance
  // (virtual aggregate for Dólares), so build the input token around it.
  const [amountForQuote, setAmountForQuote] = useState('')
  const flow = useSwapFlowQuote({ fromTokenId, toTokenId, amount: amountForQuote })
  const amountToken = useMemo<TokenBalance | undefined>(() => {
    const base = flow.fromToken ?? pickerToken ?? fallbackToken
    return base ? { ...base, balance: flow.fromTokenBalance } : undefined
  }, [flow.fromToken, pickerToken, fallbackToken, flow.fromTokenBalance])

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
    // useEnterAmount needs a token even before the lists load.
    token: amountToken ?? ({ decimals: 18, balance: new BigNumber(0) } as TokenBalance),
    inputRef,
  })

  useEffect(() => {
    if (route.params.amount) {
      replaceAmount(
        new BigNumber(route.params.amount)
          .decimalPlaces(inputDecimals, BigNumber.ROUND_DOWN)
          .toString()
      )
    }
  }, [])

  const tokenAmount = processedAmounts.token.bignum
  useEffect(() => {
    setAmountForQuote(tokenAmount && tokenAmount.gt(0) ? tokenAmount.toString() : '')
  }, [tokenAmount?.toString()])

  // Máx leaves room for the fee: when the quote says the max amount cannot
  // pay the fee, replace it with the lowered amount in one tap.
  useEffect(() => {
    if (selectedPercentage !== 1 || flow.issue?.kind !== 'feeShort') return
    setSelectedPercentage(null)
    replaceAmount(
      flow.issue.decreasedSpendAmount.decimalPlaces(inputDecimals, BigNumber.ROUND_DOWN).toString()
    )
  }, [flow.issue, selectedPercentage])

  const fromName = exchangeTokenName(flow.fromToken ?? pickerToken)
  const toName = exchangeTokenName(flow.toToken)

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
    AppAnalytics.track(SwapEvents.swap_screen_percentage_selected, {
      tokenId: amountToken.tokenId,
      tokenSymbol: amountToken.symbol,
      tokenNetworkId: amountToken.networkId,
      percentage: percentage * 100,
    })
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
    AppAnalytics.track(SwapEvents.swap_screen_confirm_token, {
      fieldType: Field.FROM,
      tokenSymbol: token.symbol,
      tokenId: token.tokenId,
      tokenNetworkId: token.networkId,
      fromTokenSymbol: token.symbol,
      fromTokenId: token.tokenId,
      fromTokenNetworkId: token.networkId,
      toTokenSymbol: flow.toToken?.symbol,
      toTokenId: flow.toToken?.tokenId,
      toTokenNetworkId: flow.toToken?.networkId,
      switchedNetworkId: false,
      areSwapTokensShuffled,
      tokenPositionInList: pickerFromTokens.indexOf(token),
    })
    // Picking the "to" token flips the pair, as the pair step does.
    if (token.tokenId === toTokenId) setToTokenId(fromTokenId)
    setFromTokenId(token.tokenId)
    replaceAmount('')
    setSelectedPercentage(null)
  }

  const useMaxAction: LineAction = {
    label: t('swapFlow.amount.useMax'),
    onPress: () => onSelectPercentageAmount(1),
    testID: 'SwapEnterAmount/UseMax',
  }

  const issueLine = (issue: SwapAmountIssue): AmountLine => {
    switch (issue.kind) {
      case 'overBalance':
        return {
          kind: 'error',
          text: t('swapFlow.amount.notEnough', {
            amount: exchangeBalanceLabel(flow.fromToken, issue.balance),
            token: fromName,
          }),
          action: useMaxAction,
        }
      case 'belowMin':
        return {
          kind: 'error',
          text: t('swapFlow.amount.min', {
            amount: exchangeAmountLabel(flow.fromToken, issue.minAmount),
          }),
          action: {
            label: t('swapFlow.amount.useMin'),
            onPress: () => {
              setSelectedPercentage(null)
              replaceAmount(issue.minAmount.toString())
            },
            testID: 'SwapEnterAmount/UseMin',
          },
        }
      case 'feeShort':
        return {
          kind: 'error',
          text: t('swapFlow.amount.feeShort', {
            amount: exchangeAmountLabel(
              flow.fromToken,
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
            testID: 'SwapEnterAmount/UseMax',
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
        return {
          kind: 'error',
          text: t('swapFlow.amount.offline'),
          action: retryAction,
        }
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
            testID: 'SwapEnterAmount/TryUpTo',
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
            amount: lossAmountLabel(issue.offer, flow.fromToken, flow.quoteToToken),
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
                testID: 'SwapEnterAmount/TryUpTo',
                below: true,
              }
            : undefined,
        }
      }
    }
  }

  const retryAction: LineAction = {
    label: t('swapFlow.retry'),
    onPress: () => flow.refresh(),
    testID: 'SwapEnterAmount/Retry',
  }

  const line: AmountLine = (() => {
    if (flow.issue) return issueLine(flow.issue)
    if (!flow.parsedAmount.gt(0)) return { kind: 'empty' }
    if (flow.loading || !flow.receiveAmount) return { kind: 'quoting' }
    const isUsdcForPay = origin === 'payKey' && flow.toToken?.tokenId === networkConfig.usdcTokenId
    const receive = exchangeAmountLabel(flow.quoteToToken, flow.receiveAmount)
    return {
      kind: 'info',
      left: isUsdcForPay
        ? t('swapFlow.amount.receiveToken', { amount: receive, symbol: flow.toToken?.symbol })
        : t('swapFlow.amount.receive', { amount: receive }),
      right: flow.networkFeeLocal
        ? t('swapFlow.amount.networkFee', {
            amount: localAmountLabel(localCurrencySymbol, flow.networkFeeLocal),
          })
        : undefined,
    }
  })()

  const title = (() => {
    if (origin === 'payKey') {
      return t('swapFlow.amount.titleToToken', {
        token: `${toName} ${flow.toToken?.symbol ?? ''}`.trim(),
      })
    }
    if (totalSteps === 2) return t('swapFlow.amount.titleFromToken', { token: fromName })
    return t('swapFlow.amount.title')
  })()

  const onPressContinue = () => {
    if (!flow.canReview || !fromTokenId || !toTokenId) return
    navigate(Screens.SwapReview, {
      fromTokenId,
      toTokenId,
      amount: flow.parsedAmount.toString(),
      origin,
      totalSteps,
    })
  }

  const pesosToken = pickerFromTokens.find((token) => isPesosToken(token.tokenId))
  const dolaresToken = pickerFromTokens.find((token) => token.tokenId === DOLARES_VIRTUAL_TOKEN_ID)
  const otherTokens = pickerFromTokens.filter(
    (token) => token !== pesosToken && token !== dolaresToken
  )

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
        title={t('swapScreen.title')}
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
        <StepProgress step={step} totalSteps={totalSteps} testID="SwapEnterAmount/StepProgress" />
        <Text style={styles.question}>{title}</Text>

        {amountToken && (
          <View
            onLayout={(event) => {
              amountY.current = event.nativeEvent.layout.y
            }}
          >
            <TokenEnterAmount
              testID="SwapEnterAmount"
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

        {!small && <AmountLineView line={line} testID="SwapEnterAmount" />}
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
        testID="SwapEnterAmount/Footer"
      >
        {/* Small phones: the quote or the error stays above the keypad. */}
        {small && <AmountLineView compact line={line} testID="SwapEnterAmount" />}
        {!small && (
          <EnterAmountOptions
            inline
            onPressAmount={onSelectPercentageAmount}
            selectedAmount={selectedPercentage}
            flow="swap"
            testID="SwapEnterAmount/AmountOptions"
          />
        )}

        <NumberKeypad
          compact
          testID="SwapEnterAmount/Keypad"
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
          testID="SwapEnterAmount/Continue"
        />
      </View>

      {dolaresToken && (
        <ExchangeTokenSheet
          forwardedRef={pickerRef}
          pesosToken={pesosToken}
          dolaresToken={dolaresToken}
          otherTokens={otherTokens}
          origin={TokenPickerOrigin.SwapFrom}
          onSelect={onSelectToken}
          areSwapTokensShuffled={areSwapTokensShuffled}
        />
      )}
    </Screen>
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
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  spacer: {
    flex: 1,
  },
})
