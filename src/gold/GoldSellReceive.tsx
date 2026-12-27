import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { convertTokenToLocalAmount } from 'src/tokens/utils'
import BigNumber from 'bignumber.js'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import BackButton from 'src/components/BackButton'
import Screen from 'src/components/Screen'
import StepProgress from 'src/components/StepProgress'
import CustomHeader from 'src/components/header/CustomHeader'
import { useGoldSellToken } from 'src/gold/goldSellPrice'
import { lastSellReceiveSelector } from 'src/gold/selectors'
import { GoldSellReceive as ReceiveOption, setLastSellReceive } from 'src/gold/slice'
import { useDolaresPayToken } from 'src/gold/useGoldBuyFlow'
import { useGoldSellFlow } from 'src/gold/useGoldSellFlow'
import { lossAmountLabel, lossPercentLabel } from 'src/swap/LossAcceptance'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { localAmountLabel } from 'src/swap/exchangeFormat'
import { ExchangeTokenRow } from 'src/swap/ExchangeTokenSheet'
import { useTokenInfo } from 'src/tokens/hooks'
import { TokenBalance } from 'src/tokens/slice'
import networkConfig from 'src/web3/networkConfig'

type Props = NativeStackScreenProps<StackParamList, Screens.GoldSellReceive>

const RECEIVE_TOKEN_ID: Record<ReceiveOption, string> = {
  pesos: networkConfig.copmTokenId,
  // Dólares settle in USDT, as the sell flow did before.
  dolares: networkConfig.usdtTokenId,
}

function ReceiveRow({
  option,
  xautAmount,
  displayToken,
  onPick,
}: {
  option: ReceiveOption
  xautAmount: string
  displayToken: TokenBalance | undefined
  onPick(option: ReceiveOption): void
}) {
  const { t } = useTranslation()
  const flow = useGoldSellFlow({
    toTokenId: RECEIVE_TOKEN_ID[option],
    xautAmount,
    immediate: true,
  })
  if (!displayToken) return null
  const failed = !flow.loading && !flow.canReview
  const loss = flow.issue?.kind === 'acceptLoss' ? flow.issue.offer : null
  const sub = flow.loading
    ? t('swapFlow.amount.quoting')
    : failed
      ? t('swapFlow.amount.noPrice')
      : loss
        ? t('swapFlow.loss.amountLine', {
            amount: lossAmountLabel(loss, flow.xaut0Token, flow.toToken),
            percent: lossPercentLabel(loss),
          })
        : t('goldFlow.sell.receiveApprox')
  const receive = flow.receiveAmount ?? (loss?.receive ? new BigNumber(loss.receive) : null)
  return (
    <ExchangeTokenRow
      boxed
      token={{ ...displayToken, balance: receive ?? new BigNumber(0) }}
      sub={sub}
      disabled={flow.loading || failed}
      onPress={() => onPick(option)}
      testID={`GoldSellReceive/${option}`}
    />
  )
}

// Vender oro 2 de 3 (s5-10c): Pesos or Dólares, each with its own quote.
export default function GoldSellReceive({ route }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const { xautAmount, priceUsd } = route.params
  const lastSellReceive = useSelector(lastSellReceiveSelector)
  const xaut0Token = useGoldSellToken(priceUsd)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const pesosToken = useTokenInfo(networkConfig.copmTokenId)
  const dolaresToken = useDolaresPayToken()

  const sellLocal = convertTokenToLocalAmount({
    tokenAmount: new BigNumber(xautAmount),
    tokenInfo: xaut0Token,
    usdToLocalRate,
  })

  const order: ReceiveOption[] =
    lastSellReceive === 'dolares' ? ['dolares', 'pesos'] : ['pesos', 'dolares']

  const onPick = (option: ReceiveOption) => {
    dispatch(setLastSellReceive(option))
    navigate(Screens.GoldSellConfirmation, {
      toTokenId: RECEIVE_TOKEN_ID[option],
      xautAmount,
      priceUsd,
    })
  }

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('goldFlow.sell.title')}
      />
      <ScrollView contentContainerStyle={styles.contentContainer}>
        <StepProgress step={2} totalSteps={3} testID="GoldSellReceive/StepProgress" />
        <View>
          <Text style={styles.question}>{t('goldFlow.sell.receiveTitle')}</Text>
          {!!sellLocal && (
            <Text style={styles.subtitle}>
              {t('goldFlow.sell.receiveSub', {
                amount: localAmountLabel(localCurrencySymbol, sellLocal),
              })}
            </Text>
          )}
        </View>
        {order.map((option) => (
          <ReceiveRow
            key={option}
            option={option}
            xautAmount={xautAmount}
            displayToken={option === 'pesos' ? pesosToken : dolaresToken}
            onPick={onPick}
          />
        ))}
      </ScrollView>
    </Screen>
  )
}

GoldSellReceive.navigationOptions = {
  headerShown: false,
}

const styles = StyleSheet.create({
  contentContainer: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  question: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    marginTop: Spacing.Tiny4,
  },
})
