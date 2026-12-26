import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { GoldEvents, SwapEvents } from 'src/analytics/Events'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CustomHeader from 'src/components/header/CustomHeader'
import { buildDolaresVirtualToken, useDollarBalanceSnapshots } from 'src/dollarsSpend'
import { copFxWeekendPauseEndsAt, isCopFxWeekendPause } from 'src/dollarsSpend/fxMarket'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { ExchangeTokenRow } from 'src/swap/ExchangeTokenSheet'
import { pauseEndsParams } from 'src/swap/pauseCopy'
import { useTokenInfo } from 'src/tokens/hooks'
import { TokenBalance } from 'src/tokens/slice'
import networkConfig from 'src/web3/networkConfig'

type Props = NativeStackScreenProps<StackParamList, Screens.GoldBuyPayWith>

// Comprar oro 1 de 3 (s5-06a family): pay with Pesos or Dólares.
export default function GoldBuyPayWith(_props: Props) {
  const { t, i18n } = useTranslation()
  const pesos = useTokenInfo(networkConfig.copmTokenId)
  const snapshots = useDollarBalanceSnapshots()
  const dolares = useMemo(
    (): TokenBalance =>
      buildDolaresVirtualToken({ snapshots, networkId: networkConfig.defaultNetworkId }) ??
      ({
        tokenId: DOLARES_VIRTUAL_TOKEN_ID,
        address: null,
        networkId: networkConfig.defaultNetworkId,
        symbol: 'Dolares',
        name: 'Dolares',
        decimals: 2,
        balance: new BigNumber(0),
        priceUsd: new BigNumber(1),
        lastKnownPriceUsd: new BigNumber(1),
        priceFetchedAt: Date.now(),
      } as TokenBalance),
    [snapshots]
  )

  useEffect(() => {
    AppAnalytics.track(GoldEvents.gold_buy_start)
  }, [])

  const isPaused = isCopFxWeekendPause()
  const pausedTracked = useRef(false)
  useEffect(() => {
    if (!isPaused || pausedTracked.current) return
    pausedTracked.current = true
    AppAnalytics.track(SwapEvents.swap_cop_fx_paused_shown, { context: 'gold_buy' })
  }, [isPaused])

  const pesosBalance = pesos?.balance ?? new BigNumber(0)
  const isEmpty = pesosBalance.lte(0) && dolares.balance.lte(0)

  const header = (
    <CustomHeader
      style={{ paddingHorizontal: Spacing.Regular16 }}
      left={<BackButton />}
      title={t('goldFlow.buy.title')}
    />
  )

  if (isEmpty) {
    return (
      <Screen padding={0}>
        {header}
        <View style={styles.stateContainer}>
          <StateCard
            variant="info"
            title={t('goldFlow.buy.emptyTitle')}
            subtitle={t('goldFlow.buy.emptyBody')}
            testID="GoldBuyPayWith/Empty"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('tabHome.addCOPm')}
            onPress={() => navigateToDeposit()}
            size={BtnSizes.FULL}
            testID="GoldBuyPayWith/Empty/Deposit"
          />
          <Button
            text={t('homeActions.receive')}
            onPress={() => navigate(Screens.QRNavigator, { screen: Screens.QRCode })}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="GoldBuyPayWith/Empty/Receive"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  const pick = (fromTokenId: string) => navigate(Screens.GoldBuyEnterAmount, { fromTokenId })

  return (
    <Screen padding={0}>
      {header}
      <ScrollView contentContainerStyle={styles.content}>
        <StepProgress step={1} totalSteps={3} testID="GoldBuyPayWith/StepProgress" />
        <Text style={styles.title}>{t('goldFlow.buy.payWithTitle')}</Text>
        {!!pesos && (
          <ExchangeTokenRow
            token={pesos}
            sub={t('available')}
            onPress={() => pick(pesos.tokenId)}
            disabled={pesosBalance.lte(0)}
            boxed
            testID="GoldBuyPayWith/Pesos"
          />
        )}
        <ExchangeTokenRow
          token={dolares}
          sub={t('available')}
          onPress={() => pick(DOLARES_VIRTUAL_TOKEN_ID)}
          disabled={isPaused || dolares.balance.lte(0)}
          boxed
          testID="GoldBuyPayWith/Dolares"
        />
        <View style={styles.spacer} />
        {isPaused && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('goldFlow.buy.pauseTitle')}
            description={t(
              'goldFlow.buy.pauseBody',
              pauseEndsParams(copFxWeekendPauseEndsAt(), i18n)
            )}
            testID="GoldBuyPayWith/Paused"
          />
        )}
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
    gap: Spacing.Smallest8,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  spacer: {
    flex: 1,
  },
  stateContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
})
