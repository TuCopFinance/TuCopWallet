import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SwapEvents } from 'src/analytics/Events'
import BackButton from 'src/components/BackButton'
import BalancesLoading from 'src/send/BalancesLoading'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import EmptyState from 'src/components/EmptyState'
import SwapIcon from 'src/icons/tab-home/Swap'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { TokenPickerOrigin } from 'src/components/TokenBottomSheet'
import Touchable from 'src/components/Touchable'
import CustomHeader from 'src/components/header/CustomHeader'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend'
import { copFxWeekendPauseEndsAt, isCopFxWeekendPause } from 'src/dollarsSpend/fxMarket'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import SwapArrows from 'src/icons/actions/SwapArrows'
import CircledIcon from 'src/icons/ui/CircledIcon'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import ExchangeTokenSheet, { ExchangeTokenRow } from 'src/swap/ExchangeTokenSheet'
import { pauseEndsParams } from 'src/swap/pauseCopy'
import { lastPairSelector } from 'src/swap/selectors'
import { ExchangeOrigin, Field } from 'src/swap/types'
import {
  exchangeTokenName,
  isDollarsToken,
  isPesosToken,
  useSwapTokens,
} from 'src/swap/useSwapFlow'
import { TokenBalance } from 'src/tokens/slice'
import networkConfig from 'src/web3/networkConfig'

type Props = NativeStackScreenProps<StackParamList, Screens.SwapScreenWithBack | Screens.TabSwap>

type Side = 'from' | 'to'

// Cambiar step 1 of 3 (s4-00 family): which currency to which. Amount and
// review are SwapEnterAmount and SwapReview.
export default function SwapScreen({ route }: Props) {
  const isTab = route.name === Screens.TabSwap
  const { t, i18n } = useTranslation()
  const lastPair = useSelector(lastPairSelector)
  const { pickerFromTokens, pickerToTokens, areSwapTokensShuffled } = useSwapTokens()
  const pickerRef = useRef<BottomSheetModalRefType>(null)
  const [pickingSide, setPickingSide] = useState<Side>('from')

  const findFrom = (id: string | undefined) => pickerFromTokens.find((tk) => tk.tokenId === id)
  const findTo = (id: string | undefined) => pickerToTokens.find((tk) => tk.tokenId === id)

  // Route params first, then the last pair, then Pesos -> Dólares; flip when
  // only the "to" side has money (s4-00b).
  const initialPair = useMemo(() => {
    const params = route.params
    let from: string | undefined
    let to: string | undefined
    if (params?.fromTokenId || params?.toTokenId) {
      from = params.fromTokenId
      to = params.toTokenId
    } else if (lastPair) {
      from = lastPair.fromTokenId
      to = lastPair.toTokenId
    }
    if (!from || !findFrom(from)) {
      from = to === networkConfig.copmTokenId ? DOLARES_VIRTUAL_TOKEN_ID : networkConfig.copmTokenId
    }
    if (!to || to === from || !findTo(to)) {
      to = from === networkConfig.copmTokenId ? DOLARES_VIRTUAL_TOKEN_ID : networkConfig.copmTokenId
    }
    const fromBalance = findFrom(from)?.balance
    const toBalance = findFrom(to)?.balance
    if (fromBalance && toBalance && fromBalance.lte(0) && toBalance.gt(0)) {
      return { from: to, to: from }
    }
    return { from, to }
    // Only on mount: later changes come from the user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [fromTokenId, setFromTokenId] = useState(initialPair.from)
  const [toTokenId, setToTokenId] = useState(initialPair.to)
  const fromToken = findFrom(fromTokenId)
  const toToken = findTo(toTokenId)
  const fromName = exchangeTokenName(fromToken)
  const toName = exchangeTokenName(toToken)

  useEffect(() => {
    AppAnalytics.track(SwapEvents.swap_screen_open)
  }, [])

  // No balances stored yet means the first load is still running (or failed):
  // zero balances only count once a load has answered.
  const balancesLoaded = useSelector((state) => Object.keys(state.tokens.tokenBalances).length > 0)
  const isEmpty = balancesLoaded && pickerFromTokens.every((token) => token.balance.lte(0))
  useEffect(() => {
    if (isEmpty) AppAnalytics.track(SwapEvents.swap_show_fund_your_wallet)
  }, [isEmpty])

  const isPaused = isCopFxWeekendPause() && isDollarsToken(fromTokenId) && isPesosToken(toTokenId)
  const pausedTracked = useRef(false)
  useEffect(() => {
    if (!isPaused || pausedTracked.current) return
    pausedTracked.current = true
    AppAnalytics.track(SwapEvents.swap_cop_fx_paused_shown, { context: 'swap' })
  }, [isPaused])

  const flip = () => {
    AppAnalytics.track(SwapEvents.swap_switch_tokens, { fromTokenId, toTokenId })
    setFromTokenId(toTokenId)
    setToTokenId(fromTokenId)
  }

  const openPicker = (side: Side) => {
    AppAnalytics.track(SwapEvents.swap_screen_select_token, {
      fieldType: side === 'from' ? Field.FROM : Field.TO,
    })
    setPickingSide(side)
    pickerRef.current?.snapToIndex(0)
  }

  const pickerTokens = pickingSide === 'from' ? pickerFromTokens : pickerToTokens

  const onSelect = (token: TokenBalance) => {
    const otherId = pickingSide === 'from' ? toTokenId : fromTokenId
    AppAnalytics.track(SwapEvents.swap_screen_confirm_token, {
      fieldType: pickingSide === 'from' ? Field.FROM : Field.TO,
      tokenSymbol: token.symbol,
      tokenId: token.tokenId,
      tokenNetworkId: token.networkId,
      fromTokenSymbol: pickingSide === 'from' ? token.symbol : fromToken?.symbol,
      fromTokenId: pickingSide === 'from' ? token.tokenId : fromTokenId,
      fromTokenNetworkId: pickingSide === 'from' ? token.networkId : fromToken?.networkId,
      toTokenSymbol: pickingSide === 'to' ? token.symbol : toToken?.symbol,
      toTokenId: pickingSide === 'to' ? token.tokenId : toTokenId,
      toTokenNetworkId: pickingSide === 'to' ? token.networkId : toToken?.networkId,
      switchedNetworkId: false,
      areSwapTokensShuffled,
      tokenPositionInList: pickerTokens.indexOf(token),
    })
    // Picking the other side's token flips the pair.
    if (token.tokenId === otherId) {
      flip()
      return
    }
    if (pickingSide === 'from') setFromTokenId(token.tokenId)
    else setToTokenId(token.tokenId)
  }

  const origin: ExchangeOrigin =
    route.params?.returnTo === Screens.BridgeRampPay
      ? 'payKey'
      : route.params?.toTokenId && !route.params.fromTokenId
        ? 'earn'
        : 'home'

  const onContinue = () => {
    if (!fromTokenId || !toTokenId || isPaused) return
    navigate(Screens.SwapEnterAmount, { fromTokenId, toTokenId, origin, totalSteps: 3 })
  }

  if (!balancesLoaded) {
    return (
      <Screen padding={0}>
        <CustomHeader
          style={{ paddingHorizontal: Spacing.Regular16 }}
          left={isTab ? undefined : <BackButton />}
          title={t('swapScreen.title')}
        />
        <BalancesLoading testID="SwapScreen/Loading" />
      </Screen>
    )
  }

  if (isEmpty) {
    return (
      <Screen padding={0}>
        <CustomHeader
          style={{ paddingHorizontal: Spacing.Regular16 }}
          left={isTab ? undefined : <BackButton />}
          title={t('swapScreen.title')}
        />
        <View style={styles.stateContainer}>
          <EmptyState
            icon={<SwapIcon size={32} color={Colors.primary} />}
            title={t('swapFlow.empty.title')}
            body={t('swapFlow.empty.body')}
            testID="SwapScreen/Empty"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('tabHome.addCOPm')}
            onPress={() => {
              AppAnalytics.track(SwapEvents.swap_add_funds)
              navigateToDeposit()
            }}
            size={BtnSizes.FULL}
            testID="SwapScreen/Empty/Deposit"
          />
          <Button
            text={t('homeActions.receive')}
            onPress={() => navigate(Screens.QRNavigator, { screen: Screens.QRCode })}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="SwapScreen/Empty/Receive"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  const pesosToken = pickerTokens.find((token) => isPesosToken(token.tokenId))
  const dolaresToken = pickerTokens.find((token) => token.tokenId === DOLARES_VIRTUAL_TOKEN_ID)
  const otherTokens = pickerTokens.filter((token) => token !== pesosToken && token !== dolaresToken)

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={isTab ? undefined : <BackButton />}
        title={t('swapScreen.title')}
      />
      <ScrollView contentContainerStyle={styles.contentContainer}>
        <StepProgress step={1} totalSteps={3} testID="SwapScreen/StepProgress" />
        <Text style={styles.title}>{t('swapFlow.pair.title')}</Text>

        <Text style={styles.label}>{t('transactionSuccess.from')}</Text>
        {fromToken && (
          <ExchangeTokenRow
            token={fromToken}
            sub={t('available')}
            onPress={() => openPicker('from')}
            boxed
            testID="SwapScreen/From"
          />
        )}

        <View style={styles.flipRow}>
          <Text style={styles.label}>{t('transactionSuccess.to')}</Text>
          {/* Centred on the row whatever the width of the label on the left. */}
          <View style={styles.flipCenter} pointerEvents="box-none">
            <Touchable
              onPress={flip}
              style={styles.flip}
              accessibilityRole="button"
              accessibilityLabel={t('swapFlow.pair.flipA11y', { from: fromName, to: toName })}
              testID="SwapScreen/Flip"
            >
              <CircledIcon radius={Spacing.Large32} backgroundColor={Colors.black}>
                <SwapArrows color={Colors.white} size={20} />
              </CircledIcon>
            </Touchable>
          </View>
        </View>

        {toToken && (
          <ExchangeTokenRow
            token={toToken}
            sub={t('tokenDetails.yourBalance')}
            onPress={() => openPicker('to')}
            boxed
            testID="SwapScreen/To"
          />
        )}

        <Text style={styles.summary} testID="SwapScreen/Summary">
          <Trans i18nKey="swapFlow.pair.summary" values={{ from: fromName, to: toName }}>
            <Text style={styles.bold} />
          </Trans>
        </Text>

        <View style={styles.spacer} />
        {isPaused && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('swapFlow.pause.title')}
            description={t('swapFlow.pause.body', {
              from: fromName,
              to: toName,
              ...pauseEndsParams(copFxWeekendPauseEndsAt(), i18n),
            })}
            testID="SwapScreen/Paused"
          />
        )}
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('continue')}
          onPress={onContinue}
          size={BtnSizes.FULL}
          disabled={!fromToken || !toToken || isPaused}
          testID="SwapScreen/Continue"
        />
      </StickyCtaBottom>
      {dolaresToken && (
        <ExchangeTokenSheet
          forwardedRef={pickerRef}
          pesosToken={pesosToken}
          dolaresToken={dolaresToken}
          otherTokens={otherTokens}
          origin={pickingSide === 'from' ? TokenPickerOrigin.SwapFrom : TokenPickerOrigin.SwapTo}
          onSelect={onSelect}
          areSwapTokensShuffled={areSwapTokensShuffled}
        />
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  contentContainer: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
    flexGrow: 1,
    gap: Spacing.Smallest8,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  label: {
    ...typeScale.labelSmall,
    color: Colors.gray4,
    minWidth: 24,
  },
  flipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  flipCenter: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flip: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 44,
    minHeight: 44,
  },
  summary: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    marginTop: Spacing.Regular16,
  },
  bold: {
    ...typeScale.labelSemiBoldMedium,
  },
  spacer: {
    flex: 1,
  },
  stateContainer: {
    flex: 1,
    paddingHorizontal: Spacing.Regular16,
  },
})
