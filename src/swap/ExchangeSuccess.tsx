import BigNumber from 'bignumber.js'
import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { navigate, navigateClearingStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import { exchangeAmountLabel } from 'src/swap/exchangeFormat'
import { finishExchange } from 'src/swap/finishExchange'
import { setLastSwapPair } from 'src/swap/slice'
import { ExchangeOrigin } from 'src/swap/types'
import { exchangeTokenName } from 'src/swap/useSwapFlow'
import { useTokenInfo } from 'src/tokens/hooks'
import { transactionsSelector } from 'src/transactions/selectors'
import useBackHandler from 'src/utils/useBackHandler'

const OUNCES_DISPLAY_DECIMALS = 6

interface Props {
  kind?: 'swap' | 'goldBuy' | 'goldSell'
  fromTokenId: string
  toTokenId: string
  fromAmount: string
  toAmount: string
  transactionHash: string
  origin?: ExchangeOrigin
}

// "Cambiaste COP$100.000" (s4-12), "Seguir con el pago" when the swap was
// made to pay a key (s4-17c), and the gold buy/sell results (s5-13, s5-11d).
export default function ExchangeSuccess({
  kind = 'swap',
  fromTokenId,
  toTokenId,
  fromAmount,
  toAmount,
  transactionHash,
  origin,
}: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const fromToken = useTokenInfo(fromTokenId)
  const toToken = useTokenInfo(toTokenId)
  const transactions = useSelector(transactionsSelector)

  // The pair step opens next time with the pair just swapped.
  useEffect(() => {
    if (kind === 'swap') dispatch(setLastSwapPair({ fromTokenId, toTokenId }))
  }, [])

  const forPay = origin === 'payKey'
  const onDone = () => (forPay ? navigate(Screens.BridgeRampPay) : finishExchange(origin))

  useBackHandler(() => {
    onDone()
    return true
  }, [])

  // The Dolares aggregate is not a registry token: label it by id.
  const fromLabel = exchangeAmountLabel(
    fromToken ?? { tokenId: fromTokenId, symbol: '' },
    new BigNumber(fromAmount)
  )
  const toLabel = exchangeAmountLabel(
    toToken ?? { tokenId: toTokenId, symbol: '' },
    new BigNumber(toAmount)
  )

  const ounces = (amount: string) =>
    new BigNumber(amount).toFormat(OUNCES_DISPLAY_DECIMALS, BigNumber.ROUND_DOWN)
  const toName = exchangeTokenName(toToken ?? { tokenId: toTokenId, symbol: 'Dolares' })
  const { title, subtitle } = (() => {
    if (kind === 'goldBuy') {
      return {
        title: t('goldFlow.success.buyTitle', { amount: fromLabel }),
        subtitle: t('goldFlow.success.buyBody', { ounces: ounces(toAmount) }),
      }
    }
    if (kind === 'goldSell') {
      return {
        title: t('goldFlow.success.sellTitle', { amount: toLabel }),
        subtitle: t('goldFlow.success.sellBody', { ounces: ounces(fromAmount), token: toName }),
      }
    }
    if (forPay) {
      return {
        title: t('bridgeRampPay.swapDone.title', { amount: fromLabel }),
        subtitle: t('bridgeRampPay.swapDone.body', { amount: toLabel }),
      }
    }
    return {
      title: t('swapFlow.success.title', { amount: fromLabel }),
      subtitle: t('swapFlow.success.body', { amount: toLabel, token: toName }),
    }
  })()

  const onViewTx = () => {
    const hash = transactionHash.toLowerCase()
    const tx = transactions.find((item) => item.transactionHash.toLowerCase() === hash)
    if (tx) {
      navigate(Screens.TransactionDetailsScreen, { transaction: tx })
    } else {
      navigateClearingStack(Screens.TabNavigator, { initialScreen: Screens.TabActivity })
    }
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <StateCard variant="success" title={title} subtitle={subtitle} testID="ExchangeSuccess" />
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={forPay ? t('bridgeRampPay.swapDone.cta') : t('done')}
          onPress={onDone}
          size={BtnSizes.FULL}
          testID="ExchangeSuccess/Done"
        />
        <Button
          text={t('swapFlow.result.viewActivity')}
          onPress={onViewTx}
          type={BtnTypes.TERTIARY}
          size={BtnSizes.FULL}
          style={styles.gapTop}
          testID="ExchangeSuccess/ViewTx"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
  gapTop: {
    marginTop: Spacing.Smallest8,
  },
})
