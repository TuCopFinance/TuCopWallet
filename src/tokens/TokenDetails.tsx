import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { AssetsEvents } from 'src/analytics/Events'
import { TokenProperties } from 'src/analytics/Properties'
import CeloNewsFeed from 'src/celoNews/CeloNewsFeed'
import BackButton from 'src/components/BackButton'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes } from 'src/components/Button'
import PercentageIndicator from 'src/components/PercentageIndicator'
import TokenDisplay from 'src/components/TokenDisplay'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import Touchable from 'src/components/Touchable'
import CustomHeader from 'src/components/header/CustomHeader'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import {
  isRampDirectionEnabled,
  navigateToDeposit,
  navigateToWithdraw,
} from 'src/fiatExchanges/rampEntry'
import ArrowRightThick from 'src/icons/navigation/ArrowRightThick'
import DataDown from 'src/icons/data/DataDown'
import DataUp from 'src/icons/data/DataUp'
import SwapArrows from 'src/icons/actions/SwapArrows'
import QuickActionsAdd from 'src/icons/quick-actions/Add'
import QuickActionsMore from 'src/icons/quick-actions/More'
import QuickActionsSend from 'src/icons/quick-actions/Send'
import QuickActionsWithdraw from 'src/icons/quick-actions/Withdraw'
import { getLocalCurrencySymbol } from 'src/localCurrency/selectors'
import { noHeader } from 'src/navigator/Headers'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { isAppSwapsEnabledSelector } from 'src/navigator/selectors'
import { StackParamList } from 'src/navigator/types'
import PriceHistoryChart from 'src/priceHistory/PriceHistoryChart'
import { useSelector } from 'src/redux/hooks'
import { NETWORK_NAMES } from 'src/shared/conts'
import { useFeatureGate } from 'src/statsig/hooks'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { TokenBalanceItem } from 'src/tokens/TokenBalanceItem'
import { DollarsDetails, PesosDetails } from 'src/tokens/MoneyDetails'
import TokenDetailsMoreActions from 'src/tokens/TokenDetailsMoreActions'
import {
  useCashInTokens,
  useCashOutTokens,
  useSwappableTokens,
  useTokenInfo,
} from 'src/tokens/hooks'
import { sortedTokensWithBalanceSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { TokenAction, TokenActionName } from 'src/tokens/types'
import {
  getSupportedNetworkIdsForSend,
  getTokenAnalyticsProps,
  isHistoricalPriceUpdated,
} from 'src/tokens/utils'
import networkConfig from 'src/web3/networkConfig'
import { DOLLAR_TOKEN_IDS } from 'src/tokens/dollarGroup'

type Props = NativeStackScreenProps<StackParamList, Screens.TokenDetails>

const MAX_ACTION_BUTTONS = 3
// Icon (24 + 4 margin), the widest label ("Comprar", ~66 at 16 pt) and the side padding
// (14 + 16): below this slot width the icon is dropped so the label fits.
const ACTION_WITH_ICON_MIN_WIDTH = 124

export default function TokenDetailsScreen({ route }: Props) {
  const { tokenId } = route.params
  if (tokenId === DOLARES_VIRTUAL_TOKEN_ID) {
    return <DollarsDetails />
  }
  return <SingleTokenDetails tokenId={tokenId} />
}

function SingleTokenDetails({ tokenId }: { tokenId: string }) {
  const token = useTokenInfo(tokenId)

  useEffect(() => {
    if (!token) {
      // An old deep link or a removed token: go home instead of crashing.
      navigateHome()
    }
  }, [token])

  if (!token) {
    return null
  }
  if (token.tokenId === networkConfig.copmTokenId) {
    return <PesosDetails token={token} />
  }
  return <TokenDetailsContent token={token} />
}

function TokenDetailsContent({ token }: { token: TokenBalance }) {
  const { tokenId } = token
  const { t } = useTranslation()
  const actions = useActions(token)
  const tokenDetailsMoreActionsBottomSheetRef = useRef<BottomSheetModalRefType>(null)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const cashOutTokens = useCashOutTokens()
  const showWithdraw = !!cashOutTokens.find((tokenInfo) => tokenInfo.tokenId === token.tokenId)

  // Calculate which actions should go in the bottom sheet (only the overflow actions)
  const shouldShowMore =
    actions.length > MAX_ACTION_BUTTONS || (actions.length === MAX_ACTION_BUTTONS && showWithdraw)
  const moreActions = shouldShowMore ? actions.slice(MAX_ACTION_BUTTONS - 1) : []

  const getTokenName = (token: any) => {
    if (token.tokenId === networkConfig.copmTokenId) {
      return t('assets.pesos')
    }

    if (token.tokenId === networkConfig.usdtTokenId) {
      return t('assets.dollars')
    }
    return token.name
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <CustomHeader style={{ paddingHorizontal: variables.contentPadding }} left={<BackButton />} />
      <ScrollView testID="TokenDetailsScrollView">
        <View style={styles.titleContainer}>
          <TokenIcon
            token={token}
            viewStyle={styles.tokenImg}
            testID="TokenDetails/TitleImage"
            size={IconSize.SMALL}
          />
          <Text style={styles.tokenName} testID="TokenDetails/Title">
            {getTokenName(token)}
          </Text>
        </View>
        <TokenDisplay
          balance
          amount={token.balance ?? 0}
          tokenId={tokenId}
          style={styles.assetValue}
          testID="TokenDetails/AssetValue"
          errorFallback={(localCurrencySymbol ?? '$').concat(' --')}
        />
        {!token.isStableCoin && <PriceInfo token={token} />}
        {token.isNative && (
          <PriceHistoryChart
            tokenId={tokenId}
            containerStyle={styles.chartContainer}
            chartPadding={Spacing.Thick24}
            testID={`TokenDetails/Chart/${tokenId}`}
            color={Colors.black}
          />
        )}
        <Actions
          bottomSheetRef={tokenDetailsMoreActionsBottomSheetRef}
          token={token}
          actions={actions}
        />
        <Text style={styles.yourBalance}>{t('tokenDetails.yourBalance')}</Text>
        <TokenBalanceItem token={token} />
        {!!token.infoUrl && (
          <LearnMore
            tokenName={token.name}
            infoUrl={token.infoUrl}
            analyticsProps={getTokenAnalyticsProps(token)}
          />
        )}
        {token.tokenId === networkConfig.celoTokenId && <CeloNewsFeed />}
      </ScrollView>
      <TokenDetailsMoreActions
        forwardedRef={tokenDetailsMoreActionsBottomSheetRef}
        token={token}
        actions={moreActions}
      />
    </SafeAreaView>
  )
}

TokenDetailsScreen.navigationOptions = {
  ...noHeader,
}

function PriceInfo({ token }: { token: TokenBalance }) {
  const { t } = useTranslation()
  if (!token.priceUsd) {
    return (
      <View style={styles.priceInfo}>
        <Text style={styles.priceInfoUnavailable}>{t('tokenDetails.priceUnavailable')}</Text>
      </View>
    )
  }

  if (!token.historicalPricesUsd || !isHistoricalPriceUpdated(token)) {
    return null
  }

  return (
    <View style={styles.priceInfo}>
      <PercentageIndicator
        comparedValue={token.historicalPricesUsd.lastDay.price}
        currentValue={token.priceUsd!}
        percentageTextStyle={styles.priceInfoText}
        UpIcon={DataUp}
        DownIcon={DataDown}
        NoChangeIcon={DataUp}
        suffixText={t('tokenDetails.priceDeltaSuffix') ?? undefined}
        suffixTextStyle={typeScale.bodySmall}
        testID="TokenDetails/PriceDelta"
      />
    </View>
  )
}

export const useActions = (token: TokenBalance) => {
  const { t } = useTranslation()
  const supportedNetworkIdsForSend = getSupportedNetworkIdsForSend()
  const sendableTokensWithBalance = useSelector((state) =>
    sortedTokensWithBalanceSelector(state, supportedNetworkIdsForSend)
  )
  const { swappableFromTokens } = useSwappableTokens()
  const cashInTokens = useCashInTokens()
  const cashOutTokens = useCashOutTokens()
  const showSwap = useFeatureGate(StatsigFeatureGates.SHOW_SWAP)
  const isSwapEnabled = useSelector(isAppSwapsEnabledSelector) && showSwap
  const showWithdraw = !!cashOutTokens.find((tokenInfo) => tokenInfo.tokenId === token.tokenId)
  // Both ramps deliver and take COPm, so "Agregar" on COPm opens the ramp
  // chooser when a deposit ramp is on; other tokens keep the provider flow.
  const isCopm = token.tokenId === networkConfig.copmTokenId
  const depositThroughRamp = isCopm && isRampDirectionEnabled('onramp')

  return [
    {
      name: TokenActionName.Send,
      title: t('tokenDetails.actions.send'),
      details: t('tokenDetails.actionDescriptions.send', {
        supportedNetworkNames: supportedNetworkIdsForSend
          .map((networkId) => NETWORK_NAMES[networkId])
          .join(', '),
        count: supportedNetworkIdsForSend.length,
      }),
      iconComponent: QuickActionsSend,
      onPress: () => {
        navigate(Screens.SendSelectRecipient, { defaultTokenIdOverride: token.tokenId })
      },
      visible: !!sendableTokensWithBalance.find((tokenInfo) => tokenInfo.tokenId === token.tokenId),
    },
    {
      name: TokenActionName.Swap,
      title: t('tokenDetails.actions.swap'),
      details: t('tokenDetails.actionDescriptions.swap'),
      iconComponent: SwapArrows,
      onPress: () => {
        // Pesos and dollars go straight to the amount (Cambiar 1 de 2);
        // anything else picks its pair first.
        if (token.tokenId === networkConfig.copmTokenId) {
          navigate(Screens.SwapEnterAmount, {
            fromTokenId: token.tokenId,
            toTokenId: DOLARES_VIRTUAL_TOKEN_ID,
            origin: 'tokenDetails',
            totalSteps: 2,
          })
          return
        }
        if (DOLLAR_TOKEN_IDS.has(token.tokenId)) {
          navigate(Screens.SwapEnterAmount, {
            fromTokenId: token.tokenId,
            toTokenId: networkConfig.copmTokenId,
            origin: 'tokenDetails',
            totalSteps: 2,
          })
          return
        }
        navigate(Screens.SwapScreenWithBack, { fromTokenId: token.tokenId })
      },
      visible:
        isSwapEnabled &&
        !!swappableFromTokens.find((tokenInfo) => tokenInfo.tokenId === token.tokenId),
    },
    {
      name: TokenActionName.Add,
      title: t('tokenDetails.actions.add'),
      details: t('tokenDetails.actionDescriptions.add'),
      iconComponent: QuickActionsAdd,
      onPress: () => {
        navigateToDeposit()
      },
      visible:
        depositThroughRamp ||
        !!cashInTokens.find((tokenInfo) => tokenInfo.tokenId === token.tokenId),
    },
    {
      name: TokenActionName.Withdraw,
      title: t('tokenDetails.actions.withdraw'),
      details: t('tokenDetails.actionDescriptions.withdraw'),
      iconComponent: QuickActionsWithdraw,
      onPress: () => {
        navigateToWithdraw()
      },
      visible: showWithdraw,
    },
  ].filter((action) => action.visible)
}

function Actions({
  token,
  bottomSheetRef,
  actions,
}: {
  token: TokenBalance
  bottomSheetRef: React.RefObject<BottomSheetModalRefType>
  actions: TokenAction[]
}) {
  const { t } = useTranslation()
  const cashOutTokens = useCashOutTokens()
  const showWithdraw = !!cashOutTokens.find((tokenInfo) => tokenInfo.tokenId === token.tokenId)

  const moreAction = {
    name: TokenActionName.More,
    title: t('tokenDetails.actions.more'),
    iconComponent: QuickActionsMore,
    onPress: () => {
      bottomSheetRef.current?.snapToIndex(0)
    },
  }

  // if there are 4 actions or 3 actions and one of them is withdraw, show the
  // More button. The withdraw condition exists to avoid the visual overflow,
  // since the icon + withdraw text is bigger
  const actionButtons =
    actions.length > MAX_ACTION_BUTTONS || (actions.length === MAX_ACTION_BUTTONS && showWithdraw)
      ? [...actions.slice(0, MAX_ACTION_BUTTONS - 1), moreAction]
      : actions

  const gap = actionButtons.length === MAX_ACTION_BUTTONS ? Spacing.Smallest8 : Spacing.Regular16
  const { width: screenWidth } = useWindowDimensions()
  const slotWidth =
    (screenWidth - 2 * Spacing.Regular16 - gap * (actionButtons.length - 1)) / actionButtons.length
  const showIcons = slotWidth >= ACTION_WITH_ICON_MIN_WIDTH

  return (
    <View style={[styles.actions, { gap }]}>
      {/* Button's style prop does not reach its outer shadow wrapper, so each button
          gets its share of the row from a wrapping View (DESIGN_SYSTEM 13.4). */}
      {actionButtons.map((action) => (
        <View key={action.name} style={styles.actionSlot}>
          <Button
            text={action.title}
            onPress={() => {
              AppAnalytics.track(AssetsEvents.tap_token_details_action, {
                action: action.name,
                ...getTokenAnalyticsProps(token),
              })
              action.onPress()
            }}
            icon={showIcons ? <action.iconComponent color={Colors.white} /> : undefined}
            size={BtnSizes.FULL}
            touchableStyle={showIcons ? styles.actionTouchable : styles.actionTouchableNoIcon}
            testID={`TokenDetails/Action/${action.name}`}
          />
        </View>
      ))}
    </View>
  )
}

function LearnMore({
  tokenName,
  infoUrl,
  analyticsProps,
}: {
  tokenName: string
  infoUrl: string
  analyticsProps: TokenProperties
}) {
  const { t } = useTranslation()

  const onPress = () => {
    AppAnalytics.track(AssetsEvents.tap_token_details_learn_more, analyticsProps)
    navigate(Screens.WebViewScreen, { uri: infoUrl })
  }

  return (
    <View style={styles.learnMoreContainer}>
      <Touchable onPress={onPress}>
        <View style={styles.learnMoreTouchableContainer}>
          <Text style={styles.learnMoreText} testID="TokenDetails/LearnMore">
            {t('tokenDetails.learnMore', { tokenName: tokenName })}
          </Text>
          <ArrowRightThick />
        </View>
      </Touchable>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    maxWidth: '100%',
  },
  titleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: Spacing.Smallest8,
    marginHorizontal: Spacing.Regular16,
  },
  tokenName: {
    ...typeScale.labelLarge,
    color: Colors.black,
  },
  tokenImg: {
    marginRight: Spacing.Tiny4,
  },
  assetValue: {
    ...typeScale.titleLarge,
    color: Colors.black,
    marginHorizontal: Spacing.Regular16,
  },
  chartContainer: {
    marginTop: 40,
    marginBottom: 0,
  },
  actions: {
    flexDirection: 'row',
    marginTop: 40,
    paddingHorizontal: Spacing.Regular16, // Mantenemos el padding
    marginBottom: Spacing.Regular16,
  },
  actionSlot: {
    flex: 1,
  },
  actionTouchable: {
    paddingLeft: 14,
    paddingRight: Spacing.Regular16,
    paddingVertical: Spacing.Regular16,
    height: 56,
  },
  actionTouchableNoIcon: {
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: Spacing.Regular16,
    height: 56,
  },
  yourBalance: {
    ...typeScale.labelMedium,
    color: Colors.black,
    marginTop: Spacing.Regular16,
    marginHorizontal: Spacing.Regular16,
  },
  learnMoreContainer: {
    borderTopColor: Colors.gray2,
    borderTopWidth: 1,
    paddingTop: Spacing.Regular16,
    marginHorizontal: Spacing.Regular16,
  },
  learnMoreTouchableContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
  },
  learnMoreText: {
    ...typeScale.labelSmall,
    color: Colors.gray3,
  },
  priceInfo: {
    marginTop: Spacing.Tiny4,
    marginHorizontal: Spacing.Regular16,
  },
  priceInfoText: {
    ...typeScale.labelSmall,
  },
  priceInfoUnavailable: {
    ...typeScale.labelSmall,
    color: Colors.gray3,
  },
})
