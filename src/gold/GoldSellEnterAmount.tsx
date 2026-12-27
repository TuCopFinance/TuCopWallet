import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { noGoodPriceText, noPriceText } from 'src/swap/useSwapFlow'
import { convertTokenToLocalAmount } from 'src/tokens/utils'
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
import Button, { BtnSizes } from 'src/components/Button'
import NumberKeypad, { SMALL_SCREEN_HEIGHT } from 'src/components/NumberKeypad'
import Screen from 'src/components/Screen'
import StepProgress from 'src/components/StepProgress'
import TokenEnterAmount, { formatNumber, useEnterAmount } from 'src/components/TokenEnterAmount'
import { ouncesLabel } from 'src/gold/ounces'
import CustomHeader from 'src/components/header/CustomHeader'
import { lastSellReceiveSelector } from 'src/gold/selectors'
import { useGoldSellPriceIsOld, useGoldSellToken } from 'src/gold/goldSellPrice'
import { XAUT0_DECIMALS } from 'src/gold/types'
import { useGoldSellFlow } from 'src/gold/useGoldSellFlow'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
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
import { localAmountLabel, localBalanceLabel } from 'src/swap/exchangeFormat'
import networkConfig from 'src/web3/networkConfig'

type Props = NativeStackScreenProps<StackParamList, Screens.GoldSellEnterAmount>

const OUNCES_DISPLAY_DECIMALS = 6

// Vender oro 1 de 3 (s5-10 family): how much gold, typed in pesos. Máx sells
// the exact ounces held, not a rounded peso value.
export default function GoldSellEnterAmount(_props: Props) {
  // Small phones: the amount and the button stay on screen above the keypad.
  const small = useWindowDimensions().height < SMALL_SCREEN_HEIGHT
  const scrollRef = useRef<ScrollView>(null)
  const amountY = useRef(0)
  const { t } = useTranslation()
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const lastSellReceive = useSelector(lastSellReceiveSelector)
  const { balance } = useXaut0Balance()
  const inputRef = useRef<RNTextInput>(null)
  const [selectedPercentage, setSelectedPercentage] = useState<number | null>(null)

  const sellToken = useGoldSellToken()
  const priceIsOld = useGoldSellPriceIsOld()
  const goldToken = useMemo(() => ({ ...sellToken, balance }), [sellToken, balance])

  const {
    amount,
    amountType,
    processedAmounts,
    handleToggleAmountType,
    handleAmountInputChange,
    handleSelectPercentageAmount,
  } = useEnterAmount({ token: goldToken, inputRef })

  // Without a real gold price or the dollar rate pesos cannot become ounces:
  // the entry is in ounces then, and in pesos otherwise.
  const hasPrice = !!goldToken.priceUsd && !!usdToLocalRate
  useEffect(() => {
    if (amountType === 'token' && hasPrice) handleToggleAmountType()
    AppAnalytics.track(GoldEvents.gold_sell_start)
  }, [])

  // A price that arrives after the screen opened moves the entry to pesos only
  // while nothing is typed, so a typed amount never changes meaning.
  const hadPrice = useRef(hasPrice)
  useEffect(() => {
    if (!hasPrice && amountType === 'local') handleToggleAmountType()
    if (hasPrice && !hadPrice.current && amountType === 'token' && !amount) {
      handleToggleAmountType()
    }
    hadPrice.current = hasPrice
  }, [hasPrice])

  const ounces = useMemo(() => {
    if (selectedPercentage === 1) return balance
    const value = processedAmounts.token.bignum
    return value && value.gt(0)
      ? value.decimalPlaces(XAUT0_DECIMALS, BigNumber.ROUND_DOWN)
      : new BigNumber(0)
  }, [selectedPercentage, balance, processedAmounts.token.bignum])

  const [ouncesForQuote, setOuncesForQuote] = useState('')
  useEffect(() => {
    setOuncesForQuote(ounces.gt(0) ? ounces.toString() : '')
  }, [ounces.toString()])

  const quoteTokenId =
    lastSellReceive === 'dolares' ? networkConfig.usdtTokenId : networkConfig.copmTokenId
  const flow = useGoldSellFlow({ toTokenId: quoteTokenId, xautAmount: ouncesForQuote, balance })

  const balanceLocal = convertTokenToLocalAmount({
    tokenAmount: balance,
    tokenInfo: goldToken,
    usdToLocalRate,
  })

  const balanceLabel = balanceLocal
    ? localBalanceLabel(localCurrencySymbol, balanceLocal)
    : t('goldFlow.home.ounces', { amount: ouncesLabel(balance) })

  const onSelectPercentageAmount = (percentage: number) => {
    handleSelectPercentageAmount(percentage)
    setSelectedPercentage(percentage)
  }

  const setAmountFromKeypad = (next: string) => {
    setSelectedPercentage(null)
    if (next !== '') {
      const [, decimals] = next.split('.')
      const maxDecimals = amountType === 'token' ? XAUT0_DECIMALS : 2
      if (decimals !== undefined && decimals.length > maxDecimals) return
    }
    handleAmountInputChange(next === '' ? '' : formatNumber(next))
  }

  const retryAction: LineAction = {
    label: t('swapFlow.retry'),
    onPress: () => flow.refresh(),
    testID: 'GoldSellEnterAmount/Retry',
  }

  const line: AmountLine = (() => {
    const issue = flow.issue
    if (issue) {
      switch (issue.kind) {
        case 'overBalance':
          return {
            kind: 'error',
            text: t('swapFlow.amount.notEnough', {
              amount: balanceLabel,
              token: t('goldFlow.gold'),
            }),
            action: {
              label: t('swapFlow.amount.useMax'),
              onPress: () => onSelectPercentageAmount(1),
              testID: 'GoldSellEnterAmount/UseMax',
            },
          }
        case 'feeMissing':
          return {
            kind: 'error',
            text: t('swapScreen.notEnoughBalanceForGas.description', {
              feeCurrencies: `${t('assets.pesos')} / ${t('assets.dollars')}`,
            }),
          }
        case 'offline':
          return { kind: 'error', text: t('swapFlow.amount.offline'), action: retryAction }
        case 'rateLimited':
          return {
            kind: 'error',
            text: t('swapFlow.amount.rateLimited', { seconds: issue.seconds }),
          }
        case 'noGoodPrice':
          return {
            kind: 'error',
            text: noGoodPriceText(t, issue),
            action: issue.tooLarge ? undefined : retryAction,
          }
        case 'acceptLoss':
          return {
            kind: 'error',
            tone: 'warning',
            text: t('swapFlow.loss.amountLine', {
              amount: lossAmountLabel(issue.offer, flow.xaut0Token, flow.toToken),
              percent: lossPercentLabel(issue.offer),
            }),
          }
        case 'noPrice':
          return {
            kind: 'error',
            text: noPriceText(t, issue, 'goldFlow.sell.noPrice'),
            action: retryAction,
          }
        default:
          return { kind: 'error', text: t('goldFlow.sell.noPrice'), action: retryAction }
      }
    }
    if (!ounces.gt(0)) return { kind: 'empty' }
    if (flow.loading) return { kind: 'quoting' }
    return {
      kind: 'info',
      left: t('goldFlow.sell.sellOunces', {
        amount: ounces.toFormat(OUNCES_DISPLAY_DECIMALS, BigNumber.ROUND_DOWN),
      }),
      right: flow.networkFeeLocal
        ? t('swapFlow.amount.networkFee', {
            amount: localAmountLabel(localCurrencySymbol, flow.networkFeeLocal),
          })
        : undefined,
    }
  })()

  const onPressContinue = () => {
    if (!flow.canReview) return
    AppAnalytics.track(GoldEvents.gold_sell_enter_amount, { amount: ounces.toString() })
    navigate(Screens.GoldSellReceive, {
      xautAmount: ounces.toString(),
      priceUsd: goldToken.priceUsd?.toString(),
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
        title={t('goldFlow.sell.title')}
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
        <StepProgress step={1} totalSteps={3} testID="GoldSellEnterAmount/StepProgress" />
        <Text style={styles.question}>{t('goldFlow.sell.amountTitle')}</Text>

        <View
          onLayout={(event) => {
            amountY.current = event.nativeEvent.layout.y
          }}
        >
          <TokenEnterAmount
            testID="GoldSellEnterAmount"
            token={goldToken}
            inputValue={amount}
            inputRef={inputRef}
            tokenAmount={
              processedAmounts.token.bignum && !processedAmounts.token.bignum.isZero()
                ? t('goldFlow.home.ounces', { amount: ouncesLabel(processedAmounts.token.bignum) })
                : ''
            }
            localAmount={processedAmounts.local.displayAmount}
            onInputChange={(value) => {
              setSelectedPercentage(null)
              handleAmountInputChange(value)
            }}
            amountType={amountType}
            hasError={flow.issue?.kind === 'overBalance'}
            availableLabel={t('swapFlow.amount.available', {
              amount: balanceLabel,
            })}
            showSoftInputOnFocus={false}
            compact={small}
            onPressMax={small ? () => onSelectPercentageAmount(1) : undefined}
            noPriceText={priceIsOld ? t('tokenEnterAmount.fiatPriceOutdated') : undefined}
          />
        </View>

        {!small && <AmountLineView line={line} testID="GoldSellEnterAmount" />}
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
        {small && <AmountLineView compact line={line} testID="GoldSellEnterAmount" />}
        {!small && (
          <EnterAmountOptions
            inline
            onPressAmount={onSelectPercentageAmount}
            selectedAmount={selectedPercentage}
            flow="gold_sell"
            testID="GoldSellEnterAmount/AmountOptions"
          />
        )}

        <NumberKeypad
          compact
          testID="GoldSellEnterAmount/Keypad"
          onDigitPress={(digit) =>
            setAmountFromKeypad(amount === '0' ? `${digit}` : `${amount}${digit}`)
          }
          onBackspacePress={() => setAmountFromKeypad(amount.slice(0, -1))}
          onBackspaceLongPress={() => setAmountFromKeypad('')}
          // Pesos take whole units: no decimal key while the field is in Pesos.
          decimalSeparator={
            amountType === 'local' && localCurrencySymbol === LocalCurrencySymbol.COP
              ? undefined
              : formatNumber('.')
          }
          onDecimalPress={() => {
            if (!amount.includes('.')) setAmountFromKeypad(amount ? `${amount}.` : '0.')
          }}
        />

        <Button
          onPress={onPressContinue}
          text={t('continue')}
          size={BtnSizes.FULL}
          disabled={!flow.canReview}
          testID="GoldSellEnterAmount/Continue"
        />
      </View>
    </Screen>
  )
}

GoldSellEnterAmount.navigationOptions = {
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
