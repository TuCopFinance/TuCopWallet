import BigNumber from 'bignumber.js'
import React, { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { AssetsEvents } from 'src/analytics/Events'
import { TokenProperties } from 'src/analytics/Properties'
import BackButton from 'src/components/BackButton'
import BalanceBlock, { BalanceBlockAction } from 'src/components/BalanceBlock'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import OptionRow from 'src/components/OptionRow'
import SectionTitle from 'src/components/SectionTitle'
import CustomHeader from 'src/components/header/CustomHeader'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { navigateToDeposit, navigateToWithdraw } from 'src/fiatExchanges/rampEntry'
import { useMoneyFormat } from 'src/home/useMoneyFormat'
import SwapArrows from 'src/icons/actions/SwapArrows'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import { useFeatureGate } from 'src/statsig/hooks'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Layout } from 'src/styles/layout'
import { Spacing } from 'src/styles/styles'
import DollarsBreakdownSheet from 'src/tokens/DollarsBreakdownSheet'
import { DOLLAR_TOKEN_IDS } from 'src/tokens/dollarGroup'
import { useCOPm, useDollarTokensWithBalance, useDollarUsdBalance } from 'src/tokens/hooks'
import { TokenBalance } from 'src/tokens/slice'
import { TokenActionName } from 'src/tokens/types'
import { getTokenAnalyticsProps } from 'src/tokens/utils'
import FeedItem from 'src/transactions/feed/FeedItem'
import { MoneyActionId, moneyActionIcon } from 'src/components/moneyActionIcons'
import { transactionTokenIds, useStoredActivityFeed } from 'src/transactions/feed/useActivityFeed'
import networkConfig from 'src/web3/networkConfig'
import { formatFiatAmount } from 'src/utils/numberFormat'

const LAST_MOVEMENTS = 3

type Action = Omit<BalanceBlockAction, 'icon' | 'id'> & {
  id: MoneyActionId
  name: TokenActionName
}

function Block({
  name,
  amount,
  secondary,
  tone,
  actions,
  analyticsProps,
}: {
  name: string
  amount: string
  secondary?: string
  tone: 'brand' | 'dollars'
  actions: Action[]
  analyticsProps: TokenProperties
}) {
  const { t } = useTranslation()
  return (
    <BalanceBlock
      label={t('tokenDetails.balanceLabel', { tokenName: name })}
      amount={amount}
      secondary={secondary}
      tone={tone}
      testID="TokenDetails/AssetValue"
      actions={actions.map(({ name: actionName, onPress, ...action }) => ({
        ...action,
        icon: moneyActionIcon(action.id),
        testID: `TokenDetails/Action/${actionName}`,
        onPress: () => {
          AppAnalytics.track(AssetsEvents.tap_token_details_action, {
            action: actionName,
            ...analyticsProps,
          })
          onPress()
        },
      }))}
    />
  )
}

function SwapRow({ toName, onPress }: { toName: string; onPress: () => void }) {
  const { t } = useTranslation()
  return (
    <OptionRow
      variant="card"
      icon={<SwapArrows color={Colors.primary} />}
      title={t('tokenDetails.swapTo', { tokenName: toName })}
      onPress={onPress}
      testID="TokenDetails/Action/Swap"
    />
  )
}

function LastMovements({ tokenIds, tokenName }: { tokenIds: Set<string>; tokenName: string }) {
  const { t } = useTranslation()
  const { confirmed } = useStoredActivityFeed()
  const rows = confirmed
    .filter((tx) => transactionTokenIds(tx).some((id) => tokenIds.has(id)))
    .slice(0, LAST_MOVEMENTS)

  return (
    <View testID="TokenDetails/LastMovements">
      <SectionTitle
        title={t('tokenDetails.lastMovementsOf', { tokenName })}
        actionLabel={rows.length ? t('tokenDetails.seeAll') : undefined}
        onAction={rows.length ? () => navigate(Screens.TabActivity) : undefined}
        testID="TokenDetails/SeeAllMovements"
      />
      {rows.length === 0 ? (
        <Text style={styles.emptyText}>{t('tokenDetails.noMovements', { tokenName })}</Text>
      ) : (
        // Feed rows carry their own 16 side padding.
        <View style={styles.feed}>
          {rows.map((tx) => (
            <FeedItem key={tx.transactionHash} transaction={tx} />
          ))}
        </View>
      )}
    </View>
  )
}

function Screen({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <CustomHeader style={styles.header} left={<BackButton />} title={title} />
      <ScrollView testID="TokenDetailsScrollView" contentContainerStyle={styles.content}>
        {children}
      </ScrollView>
    </SafeAreaView>
  )
}

function useBankActions(): { recharge: Action; withdraw: Action; receive: Action } {
  const { t } = useTranslation()
  return {
    recharge: {
      id: 'recharge',
      name: TokenActionName.Add,
      label: t('tokenDetails.actions.recharge'),
      onPress: () => navigateToDeposit(),
    },
    withdraw: {
      id: 'withdraw',
      name: TokenActionName.Withdraw,
      label: t('tokenDetails.actions.withdraw'),
      onPress: () => navigateToWithdraw(),
    },
    receive: {
      id: 'receive',
      name: TokenActionName.Receive,
      label: t('tokenDetails.actions.receive'),
      onPress: () => navigate(Screens.QRNavigator, { screen: Screens.QRCode }),
    },
  }
}

export function PesosDetails({ token }: { token: TokenBalance }) {
  const { t } = useTranslation()
  const showSwap = useFeatureGate(StatsigFeatureGates.SHOW_SWAP)
  const money = useMoneyFormat()
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const { recharge, withdraw, receive } = useBankActions()
  const balance = token.balance ?? new BigNumber(0)
  const name = t('assets.pesos')
  const hasBalance = balance.gt(0)

  const send: Action = {
    id: 'send',
    name: TokenActionName.Send,
    label: t('tokenDetails.actions.send'),
    onPress: () => navigate(Screens.SendSelectRecipient, { defaultTokenIdOverride: token.tokenId }),
  }

  return (
    <Screen title={name}>
      <Block
        name={name}
        tone="brand"
        amount={money.local(balance)}
        secondary={
          usdToLocalRate && !money.hideBalances
            ? `≈ ${money.usd(balance.dividedBy(usdToLocalRate))}`
            : undefined
        }
        actions={hasBalance ? [recharge, withdraw, send, receive] : [recharge, receive]}
        analyticsProps={getTokenAnalyticsProps(token)}
      />
      {hasBalance && showSwap && (
        <SwapRow
          toName={t('assets.dollars')}
          onPress={() =>
            navigate(Screens.SwapScreenWithBack, {
              fromTokenId: token.tokenId,
              toTokenId: DOLARES_VIRTUAL_TOKEN_ID,
            })
          }
        />
      )}
      <LastMovements tokenIds={new Set([token.tokenId])} tokenName={name} />
      {!!token.infoUrl && (
        <OptionRow
          title={t('tokenDetails.learnMore', { tokenName: name })}
          onPress={() => navigate(Screens.WebViewScreen, { uri: token.infoUrl! })}
          testID="TokenDetails/LearnMore"
        />
      )}
    </Screen>
  )
}

export function DollarsDetails() {
  const { t } = useTranslation()
  const showSwap = useFeatureGate(StatsigFeatureGates.SHOW_SWAP)
  const money = useMoneyFormat()
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol) ?? ''
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const copmToken = useCOPm()
  const dollarTokens = useDollarTokensWithBalance()
  const dollarsUsd = useDollarUsdBalance()
  const detailsRef = useRef<BottomSheetModalRefType>(null)
  const { recharge, withdraw, receive } = useBankActions()
  const name = t('assets.dollars')
  const firstDollarToken = dollarTokens[0]?.tokenInfo
  const hasBalance = dollarsUsd.gt(0) && !!firstDollarToken

  const send: Action = {
    id: 'send',
    name: TokenActionName.Send,
    label: t('tokenDetails.actions.send'),
    onPress: () => {
      if (firstDollarToken) {
        navigate(Screens.SendSelectRecipient, { defaultTokenIdOverride: firstDollarToken.tokenId })
      }
    },
  }

  return (
    <>
      <Screen title={name}>
        <Block
          name={name}
          tone="dollars"
          amount={money.usd(dollarsUsd)}
          secondary={
            usdToLocalRate && !money.hideBalances
              ? `≈ ${money.local(dollarsUsd.multipliedBy(usdToLocalRate))}`
              : undefined
          }
          actions={hasBalance ? [recharge, withdraw, send, receive] : [recharge, receive]}
          analyticsProps={{
            symbol: 'Dolares',
            address: null,
            balanceUsd: dollarsUsd.toNumber(),
            networkId: networkConfig.defaultNetworkId,
            tokenId: 'dolares',
          }}
        />
        {hasBalance && showSwap && (
          <SwapRow
            toName={t('assets.pesos')}
            onPress={() =>
              navigate(Screens.SwapScreenWithBack, {
                fromTokenId: DOLARES_VIRTUAL_TOKEN_ID,
                toTokenId: copmToken?.tokenId ?? networkConfig.copmTokenId,
              })
            }
          />
        )}
        <View style={styles.card} testID="TokenDetails/DollarPrice">
          <Text style={styles.cardLabel}>{t('tokenDetails.dollarPrice.title')}</Text>
          <Text style={styles.priceValue}>
            {usdToLocalRate
              ? t('tokenDetails.dollarPrice.value', {
                  localAmount: `${localCurrencySymbol}${formatFiatAmount(usdToLocalRate, localCurrencySymbol)}`,
                })
              : t('tokenDetails.priceUnavailable')}
          </Text>
        </View>
        <LastMovements tokenIds={DOLLAR_TOKEN_IDS} tokenName={name} />
        <OptionRow
          title={t('tokenDetails.details.title')}
          subtitle={t('tokenDetails.details.subtitle')}
          onPress={() => detailsRef.current?.snapToIndex(0)}
          testID="TokenDetails/DollarsDetails"
        />
      </Screen>
      <DollarsBreakdownSheet forwardedRef={detailsRef} hideBalances={money.hideBalances} />
    </>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: Layout.screenMargin,
  },
  content: {
    paddingHorizontal: Layout.screenMargin,
    paddingTop: Spacing.Smallest8,
    paddingBottom: Spacing.Large32,
    gap: Layout.sectionGap,
  },
  feed: {
    marginHorizontal: -Layout.screenMargin,
  },
  emptyText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: Spacing.Smallest8,
  },
  card: {
    padding: Layout.cardPadding,
    borderRadius: Layout.listRadius,
    borderWidth: 1,
    borderColor: Colors.gray2,
  },
  cardLabel: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  priceValue: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
})
