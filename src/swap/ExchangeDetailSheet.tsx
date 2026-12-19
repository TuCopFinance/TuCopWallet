import BigNumber from 'bignumber.js'
import { convertTokenToLocalAmount } from 'src/tokens/utils'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SwapEvents } from 'src/analytics/Events'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import LineItemRow from 'src/components/LineItemRow'
import TextButton from 'src/components/TextButton'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { useSelector } from 'src/redux/hooks'
import { getDynamicConfigParams } from 'src/statsig'
import { DynamicConfigs } from 'src/statsig/constants'
import { StatsigDynamicConfigs } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { exchangeAmountLabel, localAmountLabel } from 'src/swap/exchangeFormat'
import { AppFeeAmount, SwapFeeAmount } from 'src/swap/types'
import { TokenBalance } from 'src/tokens/slice'

interface Props {
  forwardedRef: React.RefObject<BottomSheetModalRefType>
  title: string
  networkFee: SwapFeeAmount | undefined
  appFee?: AppFeeAmount
  minReceive: BigNumber | null
  receiveToken: TokenBalance | undefined
  slippagePercentage: string
  isLoading: boolean
}

// "Detalle del cambio" (s4-09b): fee estimate and max, the least the user
// gets and the price move allowed. Opened by the (i) on "Tarifa de red".
export default function ExchangeDetailSheet({
  forwardedRef,
  title,
  networkFee,
  appFee,
  minReceive,
  receiveToken,
  slippagePercentage,
  isLoading,
}: Props) {
  const { t } = useTranslation()
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)

  const feeLocal = (amount: BigNumber | undefined) => {
    const feeLocal = convertTokenToLocalAmount({
      tokenAmount: amount ?? null,
      tokenInfo: networkFee?.token,
      usdToLocalRate,
    })
    if (!feeLocal) return undefined
    return t('swapFlow.review.approx', {
      amount: localAmountLabel(localCurrencySymbol, feeLocal),
    })
  }

  return (
    <BottomSheet forwardedRef={forwardedRef} title={title} testId="ExchangeDetailSheet">
      <View style={styles.rows}>
        <LineItemRow
          title={t('swapFlow.detail.estimatedFee')}
          amount={feeLocal(networkFee?.amount)}
          isLoading={isLoading}
          testID="ExchangeDetailSheet/EstimatedFee"
        />
        <LineItemRow
          title={t('swapFlow.detail.maxFee')}
          amount={feeLocal(networkFee?.maxAmount ?? networkFee?.amount)}
          isLoading={isLoading}
          testID="ExchangeDetailSheet/MaxFee"
        />
        {!!appFee && appFee.percentage.gt(0) && (
          <LineItemRow
            title={t('swapScreen.transactionDetails.serviceFee', {
              percentage: appFee.percentage.toFormat(),
            })}
            amount={exchangeAmountLabel(appFee.token, appFee.amount)}
            isLoading={isLoading}
            testID="ExchangeDetailSheet/AppFee"
          />
        )}
        <View style={styles.divider} />
        <LineItemRow
          title={t('swapFlow.detail.minReceive')}
          amount={minReceive ? exchangeAmountLabel(receiveToken, minReceive) : undefined}
          textStyle={styles.bold}
          isLoading={isLoading}
          testID="ExchangeDetailSheet/MinReceive"
        />
        <LineItemRow
          title={t('swapFlow.detail.maxPriceChange')}
          amount={`${slippagePercentage}%`}
          testID="ExchangeDetailSheet/Slippage"
        />
        <Text style={styles.explainer}>{t('swapFlow.detail.explainer')}</Text>
        <TextButton
          onPress={() => {
            AppAnalytics.track(SwapEvents.swap_gas_fees_learn_more)
            forwardedRef.current?.close()
            const { links } = getDynamicConfigParams(
              DynamicConfigs[StatsigDynamicConfigs.APP_CONFIG]
            )
            navigate(Screens.WebViewScreen, { uri: links.transactionFeesLearnMore })
          }}
          testID="ExchangeDetailSheet/LearnMore"
        >
          {t('learnMore')}
        </TextButton>
        <Button
          onPress={() => forwardedRef.current?.close()}
          text={t('swapScreen.transactionDetails.infoDismissButton')}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          testID="ExchangeDetailSheet/Dismiss"
        />
      </View>
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  rows: {
    gap: Spacing.Smallest8,
    paddingBottom: Spacing.Regular16,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.gray2,
    marginVertical: Spacing.Smallest8,
  },
  bold: {
    ...typeScale.labelSemiBoldMedium,
  },
  explainer: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
})
