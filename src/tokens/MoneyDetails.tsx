import BigNumber from 'bignumber.js'
import React, { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { AssetsEvents } from 'src/analytics/Events'
import { TokenProperties } from 'src/analytics/Properties'
import { hideWalletBalancesSelector } from 'src/app/selectors'
import BackButton from 'src/components/BackButton'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Touchable from 'src/components/Touchable'
import CustomHeader from 'src/components/header/CustomHeader'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { navigateToDeposit, navigateToWithdraw } from 'src/fiatExchanges/rampEntry'
import ArrowRightThick from 'src/icons/navigation/ArrowRightThick'
import SwapArrows from 'src/icons/actions/SwapArrows'
import QuickActionsMore from 'src/icons/quick-actions/More'
import QuickActionsWithdraw from 'src/icons/quick-actions/Withdraw'
import QuickActionsAdd from 'src/icons/quick-actions/Add'
import QuickActionsReceive from 'src/icons/quick-actions/Receive'
import QuickActionsSend from 'src/icons/quick-actions/Send'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import DollarsBreakdownSheet from 'src/tokens/DollarsBreakdownSheet'
import { DOLLAR_TOKEN_IDS } from 'src/tokens/dollarGroup'
import { useCOPm, useDollarTokensWithBalance, useDollarUsdBalance } from 'src/tokens/hooks'
import TokenDetailsMoreActions from 'src/tokens/TokenDetailsMoreActions'
import { TokenBalance } from 'src/tokens/slice'
import { TokenAction, TokenActionName } from 'src/tokens/types'
import { getTokenAnalyticsProps } from 'src/tokens/utils'
import FeedItem from 'src/transactions/feed/FeedItem'
import { transactionTokenIds, useStoredActivityFeed } from 'src/transactions/feed/useActivityFeed'
import networkConfig from 'src/web3/networkConfig'

const LAST_MOVEMENTS = 3
const MASK = '••••••'

type Tile = Omit<TokenAction, 'details' | 'visible'>

function Tiles({ tiles, analyticsProps }: { tiles: Tile[]; analyticsProps: TokenProperties }) {
  return (
    <View style={styles.tiles}>
      {tiles.map((tile) => (
        <Touchable
          key={tile.name}
          style={styles.tile}
          onPress={() => {
            AppAnalytics.track(AssetsEvents.tap_token_details_action, {
              action: tile.name,
              ...analyticsProps,
            })
            tile.onPress()
          }}
          testID={`TokenDetails/Action/${tile.name}`}
          accessibilityRole="button"
          accessibilityLabel={tile.title}
        >
          <View style={styles.tileInner}>
            <View style={styles.tileIcon}>
              <tile.iconComponent color={Colors.primary} />
            </View>
            <Text style={styles.tileLabel} numberOfLines={1}>
              {tile.title}
            </Text>
          </View>
        </Touchable>
      ))}
    </View>
  )
}

function LastMovements({ tokenIds, tokenName }: { tokenIds: Set<string>; tokenName: string }) {
  const { t } = useTranslation()
  const { confirmed } = useStoredActivityFeed()
  const rows = confirmed
    .filter((tx) => transactionTokenIds(tx).some((id) => tokenIds.has(id)))
    .slice(0, LAST_MOVEMENTS)

  return (
    <View style={styles.section} testID="TokenDetails/LastMovements">
      <Text style={styles.sectionTitle}>{t('tokenDetails.lastMovementsOf', { tokenName })}</Text>
      {rows.length === 0 ? (
        <Text style={styles.emptyText}>{t('tokenDetails.noMovements', { tokenName })}</Text>
      ) : (
        <>
          {rows.map((tx) => (
            <FeedItem key={tx.transactionHash} transaction={tx} />
          ))}
          <Touchable
            onPress={() => navigate(Screens.TabActivity)}
            testID="TokenDetails/SeeAllMovements"
          >
            <Text style={styles.link}>{t('tokenDetails.seeAll')}</Text>
          </Touchable>
        </>
      )}
    </View>
  )
}

function Hero({
  amount,
  converted,
  hidden,
}: {
  amount: string
  converted?: string
  hidden: boolean
}) {
  const { t } = useTranslation()
  return (
    <View style={styles.hero}>
      <Text style={styles.heroLabel}>{t('available')}</Text>
      <Text style={styles.heroAmount} testID="TokenDetails/AssetValue">
        {hidden ? MASK : amount}
      </Text>
      {!!converted && !hidden && (
        <Text style={styles.heroConverted} testID="TokenDetails/AssetValue/Converted">
          ≈ {converted}
        </Text>
      )}
    </View>
  )
}

function Screen({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <CustomHeader
        style={{ paddingHorizontal: variables.contentPadding }}
        left={<BackButton />}
        title={title}
      />
      <ScrollView testID="TokenDetailsScrollView" contentContainerStyle={styles.content}>
        {children}
      </ScrollView>
    </SafeAreaView>
  )
}

function useMoreTiles() {
  const { t } = useTranslation()
  const receive: Tile = {
    name: TokenActionName.Receive,
    title: t('tokenDetails.actions.receive'),
    iconComponent: QuickActionsReceive,
    onPress: () => navigate(Screens.QRNavigator, { screen: Screens.QRCode }),
  }
  const recharge: Tile = {
    name: TokenActionName.Add,
    title: t('tokenDetails.actions.recharge'),
    iconComponent: QuickActionsAdd,
    onPress: () => navigateToDeposit(),
  }
  const withdraw: Tile = {
    name: TokenActionName.Withdraw,
    title: t('tokenDetails.actions.withdraw'),
    iconComponent: QuickActionsWithdraw,
    onPress: () => navigateToWithdraw(),
  }
  const moreSheetActions: TokenAction[] = [
    { ...receive, details: t('tokenDetails.actions.receiveDetails'), visible: true },
    { ...recharge, details: t('tokenDetails.actions.rechargeDetails'), visible: true },
    { ...withdraw, details: t('tokenDetails.actions.withdrawDetails'), visible: true },
  ]
  return { receive, recharge, moreSheetActions }
}

export function PesosDetails({ token }: { token: TokenBalance }) {
  const { t } = useTranslation()
  const hidden = useSelector(hideWalletBalancesSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol) ?? ''
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const moreRef = useRef<BottomSheetModalRefType>(null)
  const { receive, recharge, moreSheetActions } = useMoreTiles()
  const balance = token.balance ?? new BigNumber(0)
  const name = t('assets.pesos')

  const tiles: Tile[] = balance.gt(0)
    ? [
        {
          name: TokenActionName.Send,
          title: t('tokenDetails.actions.send'),
          iconComponent: QuickActionsSend,
          onPress: () =>
            navigate(Screens.SendSelectRecipient, { defaultTokenIdOverride: token.tokenId }),
        },
        {
          name: TokenActionName.Swap,
          title: t('tokenDetails.actions.swap'),
          iconComponent: SwapArrows,
          onPress: () =>
            navigate(Screens.SwapScreenWithBack, {
              fromTokenId: token.tokenId,
              toTokenId: DOLARES_VIRTUAL_TOKEN_ID,
            }),
        },
        {
          name: TokenActionName.More,
          title: t('tokenDetails.actions.more'),
          iconComponent: QuickActionsMore,
          onPress: () => moreRef.current?.snapToIndex(0),
        },
      ]
    : [recharge, receive]

  return (
    <>
      <Screen title={name}>
        <Hero
          amount={`${localCurrencySymbol}${balance.toFormat(2)}`}
          converted={
            usdToLocalRate ? `US$${balance.dividedBy(usdToLocalRate).toFormat(2)}` : undefined
          }
          hidden={hidden}
        />
        <Tiles tiles={tiles} analyticsProps={getTokenAnalyticsProps(token)} />
        <LastMovements tokenIds={new Set([token.tokenId])} tokenName={name} />
        {!!token.infoUrl && (
          <Touchable
            style={styles.learnMore}
            onPress={() => navigate(Screens.WebViewScreen, { uri: token.infoUrl! })}
            testID="TokenDetails/LearnMore"
          >
            <View style={styles.learnMoreRow}>
              <Text style={styles.learnMoreText}>
                {t('tokenDetails.learnMore', { tokenName: name })}
              </Text>
              <ArrowRightThick />
            </View>
          </Touchable>
        )}
      </Screen>
      <TokenDetailsMoreActions forwardedRef={moreRef} token={token} actions={moreSheetActions} />
    </>
  )
}

export function DollarsDetails() {
  const { t } = useTranslation()
  const hidden = useSelector(hideWalletBalancesSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol) ?? ''
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const copmToken = useCOPm()
  const dollarTokens = useDollarTokensWithBalance()
  const dollarsUsd = useDollarUsdBalance()
  const moreRef = useRef<BottomSheetModalRefType>(null)
  const detailsRef = useRef<BottomSheetModalRefType>(null)
  const { receive, moreSheetActions } = useMoreTiles()
  const name = t('assets.dollars')
  const firstDollarToken = dollarTokens[0]?.tokenInfo

  const swapTile: Tile = {
    name: TokenActionName.Swap,
    title: t('tokenDetails.actions.swap'),
    iconComponent: SwapArrows,
    onPress: () =>
      navigate(Screens.SwapScreenWithBack, {
        fromTokenId: DOLARES_VIRTUAL_TOKEN_ID,
        toTokenId: copmToken?.tokenId ?? networkConfig.copmTokenId,
      }),
  }
  const tiles: Tile[] =
    dollarsUsd.gt(0) && firstDollarToken
      ? [
          {
            name: TokenActionName.Send,
            title: t('tokenDetails.actions.send'),
            iconComponent: QuickActionsSend,
            onPress: () =>
              navigate(Screens.SendSelectRecipient, {
                defaultTokenIdOverride: firstDollarToken.tokenId,
              }),
          },
          swapTile,
          {
            name: TokenActionName.More,
            title: t('tokenDetails.actions.more'),
            iconComponent: QuickActionsMore,
            onPress: () => moreRef.current?.snapToIndex(0),
          },
        ]
      : [swapTile, receive]

  return (
    <>
      <Screen title={name}>
        <Hero
          amount={`US$${dollarsUsd.toFormat(2)}`}
          converted={
            usdToLocalRate
              ? `${localCurrencySymbol}${dollarsUsd.multipliedBy(usdToLocalRate).toFormat(2)}`
              : undefined
          }
          hidden={hidden}
        />
        <Tiles
          tiles={tiles}
          analyticsProps={{
            symbol: 'Dolares',
            address: null,
            balanceUsd: dollarsUsd.toNumber(),
            networkId: networkConfig.defaultNetworkId,
            tokenId: 'dolares',
          }}
        />
        <View style={styles.card} testID="TokenDetails/DollarPrice">
          <Text style={styles.sectionTitle}>{t('tokenDetails.dollarPrice.title')}</Text>
          <Text style={styles.priceValue}>
            {usdToLocalRate
              ? t('tokenDetails.dollarPrice.value', {
                  localAmount: `${localCurrencySymbol}${new BigNumber(usdToLocalRate).toFormat(2)}`,
                })
              : t('tokenDetails.priceUnavailable')}
          </Text>
        </View>
        <LastMovements tokenIds={DOLLAR_TOKEN_IDS} tokenName={name} />
        <Touchable
          style={styles.detailsRow}
          onPress={() => detailsRef.current?.snapToIndex(0)}
          testID="TokenDetails/DollarsDetails"
          accessibilityRole="button"
        >
          <View style={styles.learnMoreRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.detailsTitle}>{t('tokenDetails.details.title')}</Text>
              <Text style={styles.detailsSubtitle}>{t('tokenDetails.details.subtitle')}</Text>
            </View>
            <ArrowRightThick />
          </View>
        </Touchable>
      </Screen>
      {firstDollarToken && (
        <TokenDetailsMoreActions
          forwardedRef={moreRef}
          token={firstDollarToken}
          actions={moreSheetActions}
        />
      )}
      <DollarsBreakdownSheet forwardedRef={detailsRef} hideBalances={hidden} />
    </>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingBottom: Spacing.Large32,
  },
  hero: {
    marginHorizontal: Spacing.Thick24,
    marginTop: Spacing.Smallest8,
    gap: Spacing.Tiny4,
  },
  heroLabel: {
    ...typeScale.labelSmall,
    color: Colors.gray4,
  },
  heroAmount: {
    ...typeScale.titleLarge,
    color: Colors.black,
  },
  heroConverted: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  tiles: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: Spacing.Thick24,
    marginHorizontal: Spacing.Thick24,
    marginTop: Spacing.Thick24,
  },
  tile: {
    minWidth: 64,
  },
  tileInner: {
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  tileIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: Colors.gray1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileLabel: {
    ...typeScale.labelSmall,
    color: Colors.black,
  },
  section: {
    marginHorizontal: Spacing.Thick24,
    marginTop: Spacing.Thick24,
  },
  sectionTitle: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  emptyText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  link: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
    paddingVertical: Spacing.Small12,
  },
  card: {
    marginHorizontal: Spacing.Thick24,
    marginTop: Spacing.Thick24,
    padding: Spacing.Regular16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.gray2,
  },
  priceValue: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  detailsRow: {
    marginHorizontal: Spacing.Thick24,
    marginTop: Spacing.Thick24,
    paddingTop: Spacing.Regular16,
    borderTopWidth: 1,
    borderTopColor: Colors.gray2,
  },
  detailsTitle: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  detailsSubtitle: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  learnMore: {
    marginHorizontal: Spacing.Thick24,
    marginTop: Spacing.Thick24,
    paddingTop: Spacing.Regular16,
    borderTopWidth: 1,
    borderTopColor: Colors.gray2,
  },
  learnMoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
  },
  learnMoreText: {
    ...typeScale.labelSmall,
    color: Colors.gray3,
  },
})
