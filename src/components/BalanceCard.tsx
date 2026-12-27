import BigNumber from 'bignumber.js'
import React, { ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import LinearGradient from 'react-native-linear-gradient'
import { LayoutAnimation, Platform, StyleSheet, Text, UIManager, View } from 'react-native'
import { formatFiatBalance, getNumberFormatSettings } from 'src/utils/numberFormat'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TabHomeEvents } from 'src/analytics/Events'
import { BalanceCardId, setBalanceCardFront } from 'src/app/actions'
import { balanceCardFrontSelector, hideWalletBalancesSelector } from 'src/app/selectors'
import { HideBalanceButton } from 'src/components/TokenBalance'
import Touchable from 'src/components/Touchable'
import { hasSeenGoldInfoSelector } from 'src/gold/selectors'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { SUPPORTED_INVESTMENT_APP_IDS } from 'src/home/useHomeTotalLocalBalance'
import DownArrowIcon from 'src/icons/navigation/DownArrowIcon'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { getPositionBalanceLocal } from 'src/positions/getPositionBalanceUsd'
import { positionsByBalanceUsdSelector } from 'src/positions/selectors'
import { Position, Token } from 'src/positions/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { getDollarTokenTicker } from 'src/tokens/dollarGroup'
import { useCOPm, useDollarTokensWithBalance, useDollarUsdBalance } from 'src/tokens/hooks'
import { tokenBalanceToLocalCurrency } from 'src/tokens/utils'

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true)
}

type CardId = BalanceCardId

interface Props {
  testID?: string
}

// Apple Wallet stack geometry.
// CARD_BEHIND_HEIGHT: fixed height of a back card.
// PEEK: visible strip of each back card (label + amount fit here).
// OVERLAP: how much the next card eats into the previous card.
// Trimmed 2026-08-22 (96->76 / 60->48) after user reported the stack
// was consuming too much vertical space on Home. Same proportions
// (OVERLAP still = HEIGHT - PEEK = 28px), just a more compact stack.
const CARD_BEHIND_HEIGHT = 64
const PEEK = 40
const OVERLAP = CARD_BEHIND_HEIGHT - PEEK // 24px

// Recurse nested AppToken positions to collect every claimable token.
function collectClaimableTokens(tokens: Token[]): Token[] {
  const out: Token[] = []
  for (const token of tokens) {
    if (token.category === 'claimable' && new BigNumber(token.balance).gt(0)) {
      out.push(token)
    }
    if ('tokens' in token && Array.isArray(token.tokens)) {
      out.push(...collectClaimableTokens(token.tokens))
    }
  }
  return out
}

// Deposit / rewards breakdown in local (COP) currency. COPm-denominated
// tokens use their raw balance 1:1; any other token converts through
// priceUsd * usdToLocalRate. This mirrors the wallet-wide invariant that
// Pesos-denominated balances never touch a rate feed.
function splitDepositRewardsLocal(
  p: Position,
  usdToLocalRate: string | null
): { depositLocal: BigNumber; rewardsLocal: BigNumber } {
  const claimables = collectClaimableTokens(p.tokens)
  const rewardsLocal = claimables.reduce(
    (sum, t) => sum.plus(tokenBalanceInLocal(t, usdToLocalRate)),
    new BigNumber(0)
  )
  const totalLocal = getPositionBalanceLocal(p, usdToLocalRate)
  const depositLocal = BigNumber.max(totalLocal.minus(rewardsLocal), 0)
  return { depositLocal, rewardsLocal }
}

function tokenBalanceInLocal(token: Token, usdToLocalRate: string | null): BigNumber {
  return tokenBalanceToLocalCurrency({
    tokenId: token.tokenId,
    balance: new BigNumber(token.balance),
    priceUsd: token.priceUsd,
    usdToLocalRate,
  })
}

export default function BalanceCard({ testID }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const storedFront = useSelector(balanceCardFrontSelector)
  const hasSeenGoldInfo = useSelector(hasSeenGoldInfoSelector)
  const [expanded, setExpanded] = useState(false)

  const hideBalances = useSelector(hideWalletBalancesSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const positionsByBalance = useSelector(positionsByBalanceUsdSelector)
  const supportedPositions = positionsByBalance.filter((p) =>
    SUPPORTED_INVESTMENT_APP_IDS.has(p.appId)
  )
  const { decimalSeparator } = getNumberFormatSettings()

  const { balance: goldBalance } = useXaut0Balance()
  const goldPriceUsd = useSelector(
    (state: { gold: { goldPriceUsd: number | null } }) => state.gold.goldPriceUsd
  )

  const copmToken = useCOPm()
  const dollarTokensWithBalance = useDollarTokensWithBalance()
  const dolaresUsdBalance = useDollarUsdBalance()

  // COPm is Mento-pegged to COP; always render 1:1 with no priceUsd /
  // usdToLocalRate round-trip. See src/tokens/utils.ts isCopmPeggedToLocal.
  const pesosBalance = copmToken ? copmToken.balance : new BigNumber(0)

  const goldLocalValue =
    goldPriceUsd && usdToLocalRate && !goldBalance.isZero()
      ? new BigNumber(goldPriceUsd).multipliedBy(usdToLocalRate).multipliedBy(goldBalance)
      : new BigNumber(0)

  // COPm-denominated positions (Neeru) render 1:1 with COP; only non-COPm
  // positions (Allbridge etc) go through the priceUsd × usdToLocalRate path.
  const positionsLocalValue = supportedPositions.reduce(
    (sum, p) => sum.plus(getPositionBalanceLocal(p, usdToLocalRate)),
    new BigNumber(0)
  )

  const format = (value: BigNumber, symbol: string | null = localCurrencySymbol) =>
    hideBalances ? `XX${decimalSeparator}XX` : formatFiatBalance(value, symbol)

  const renderAmount = (value: BigNumber, symbol: string | null = localCurrencySymbol) => (
    <>
      {!hideBalances && symbol}
      {format(value, symbol)}
    </>
  )

  // Card metadata: expandable controls whether the toggle arrow is shown
  // and whether renderBreakdownRows is called for that card.
  const cards: Record<
    CardId,
    {
      visible: boolean
      label: string
      amount: BigNumber
      // Held, but there is no price or rate to value it: shown as "--", never as 0.
      missing?: boolean
      symbol?: string
      textColor: string
      expandable: boolean
      gradient?: { colors: string[]; locations?: number[] }
      solidBg?: string
    }
  > = {
    investments: {
      visible: true,
      label: t('tabHome.investmentsBalance'),
      amount: positionsLocalValue,
      textColor: Colors.white,
      expandable: true,
      gradient: {
        colors: [Colors.balanceCardBlueStart, Colors.balanceCardBlueMid, Colors.balanceCardBlueEnd],
      },
    },
    gold: {
      visible: true,
      label: t('tabHome.goldBalance'),
      amount: goldLocalValue,
      missing: !goldBalance.isZero() && (!goldPriceUsd || !usdToLocalRate),
      textColor: Colors.balanceCardGoldStart,
      expandable: true,
      gradient: {
        colors: [Colors.balanceCardGoldPeak, Colors.balanceCardGoldMid, Colors.balanceCardGoldEnd],
        locations: [0, 0.55, 1],
      },
    },
    dolares: {
      visible: true,
      label: t('tabHome.dolaresBalance'),
      amount: dolaresUsdBalance,
      symbol: LocalCurrencySymbol.USD,
      textColor: Colors.white,
      expandable: true,
      gradient: {
        colors: [
          Colors.balanceCardGreenStart,
          Colors.balanceCardGreenMid,
          Colors.balanceCardGreenEnd,
        ],
      },
    },
    pesos: {
      visible: true,
      label: t('tabHome.pesosBalance'),
      amount: pesosBalance,
      textColor: Colors.primary,
      expandable: false,
      solidBg: Colors.white,
    },
  }

  // Fixed render order; active card moves to the end so it paints last
  // (on top) and its position in the stack is "front".
  const baseOrder: CardId[] = ['investments', 'gold', 'dolares', 'pesos']
  // When the remembered front card is empty and exactly one other card has money, that one
  // shows in front (a user who only got Dolares sees them first). Display only: a tap on a
  // card still decides what is remembered.
  const withBalance = baseOrder.filter((id) => cards[id].amount.gt(0))
  const activeCard: CardId =
    cards[storedFront].amount.gt(0) || withBalance.length !== 1 ? storedFront : withBalance[0]
  const behindOrder = baseOrder.filter((id) => id !== activeCard && cards[id].visible)
  const activeMeta = cards[activeCard]

  const onTapBehind = (id: CardId) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
    AppAnalytics.track(TabHomeEvents.home_balance_card_front_changed, { card: id })
    dispatch(setBalanceCardFront(id))
    setExpanded(false)
  }

  const onOpenFront = () => {
    AppAnalytics.track(TabHomeEvents.home_balance_card_opened, { card: activeCard })
    switch (activeCard) {
      case 'pesos':
        if (copmToken) navigate(Screens.TokenDetails, { tokenId: copmToken.tokenId })
        return
      case 'gold':
        navigate(goldBalance.gt(0) || hasSeenGoldInfo ? Screens.GoldHome : Screens.GoldInfoScreen)
        return
      case 'investments':
        navigate(Screens.EarnHome)
        return
      case 'dolares':
        navigate(Screens.TokenDetails, { tokenId: DOLARES_VIRTUAL_TOKEN_ID })
        return
    }
  }

  const amountA11y = (meta: { label: string; amount: BigNumber; symbol?: string }) =>
    hideBalances
      ? t('balanceCard.hiddenA11y', { label: meta.label })
      : `${meta.label}, ${meta.symbol ?? localCurrencySymbol ?? ''}${formatFiatBalance(meta.amount, meta.symbol ?? localCurrencySymbol)}`

  const onToggleExpand = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
    setExpanded((prev) => !prev)
  }

  const renderBehindCard = (id: CardId, index: number): ReactNode => {
    const meta = cards[id]
    const content = (
      <View style={styles.behindRow}>
        <Text style={[styles.behindLabel, { color: meta.textColor }]} numberOfLines={1}>
          {meta.label}
        </Text>
        <Text style={[styles.behindAmount, { color: meta.textColor }]} numberOfLines={1}>
          {meta.missing && !hideBalances
            ? '--'
            : renderAmount(meta.amount, meta.symbol ?? localCurrencySymbol)}
        </Text>
      </View>
    )

    const inner = meta.gradient ? (
      <LinearGradient
        colors={meta.gradient.colors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        locations={meta.gradient.locations}
        style={styles.cardBehind}
      >
        {content}
      </LinearGradient>
    ) : (
      <View style={[styles.cardBehind, { backgroundColor: meta.solidBg ?? Colors.white }]}>
        {content}
      </View>
    )

    return (
      <View
        key={id}
        style={[
          styles.behindWrapper,
          index === 0 ? null : { marginTop: -OVERLAP },
          { zIndex: index, elevation: index },
        ]}
      >
        <Touchable
          onPress={() => onTapBehind(id)}
          borderRadius={Spacing.Regular16}
          testID={`BalanceCard/${id}/Behind`}
          accessibilityRole="button"
          accessibilityLabel={t('balanceCard.bringToFront', { label: meta.label })}
        >
          {inner}
        </Touchable>
      </View>
    )
  }

  const renderBreakdownRows = (textColor: string): ReactNode => {
    const rowLabelStyle = [styles.breakdownLabel, { color: textColor, opacity: 0.7 }]
    const rowAmountStyle = [styles.breakdownAmount, { color: textColor }]

    if (activeCard === 'dolares') {
      return (
        <>
          {dollarTokensWithBalance.map(({ tokenInfo, usdValue }) => {
            const ticker = getDollarTokenTicker(tokenInfo.tokenId)
            const label = ticker ?? tokenInfo.symbol
            return (
              <View key={tokenInfo.tokenId} style={styles.breakdownRow}>
                <Text style={rowLabelStyle} numberOfLines={1}>
                  {label}
                </Text>
                <Text style={rowAmountStyle}>
                  {renderAmount(usdValue, LocalCurrencySymbol.USD)}
                </Text>
              </View>
            )
          })}
        </>
      )
    }

    if (activeCard === 'gold') {
      const pricePerOunceLocal =
        goldPriceUsd && usdToLocalRate
          ? new BigNumber(goldPriceUsd).multipliedBy(usdToLocalRate)
          : new BigNumber(0)
      return (
        <>
          <View style={styles.breakdownRow}>
            <Text style={rowLabelStyle}>{t('tabHome.goldOunces')}</Text>
            <Text style={rowAmountStyle} numberOfLines={1}>
              {hideBalances
                ? `XX${decimalSeparator}XX`
                : goldBalance.toFormat(6, BigNumber.ROUND_DOWN)}
            </Text>
          </View>
          <View style={styles.breakdownRow}>
            <Text style={rowLabelStyle}>{t('tabHome.goldPricePerOunce')}</Text>
            <Text style={rowAmountStyle}>{renderAmount(pricePerOunceLocal)}</Text>
          </View>
        </>
      )
    }

    // Investments breakdown: deposit + rewards per app, already in COP.
    // COPm-denominated (Neeru) tokens flow through the 1:1 helper; other
    // tokens fall back to priceUsd * usdToLocalRate inside the helper.
    const grouped: Record<string, { appName: string; deposit: BigNumber; rewards: BigNumber }> = {}
    for (const p of supportedPositions) {
      const { depositLocal, rewardsLocal } = splitDepositRewardsLocal(p, usdToLocalRate)
      if (!grouped[p.appId]) {
        grouped[p.appId] = {
          appName: p.appName,
          deposit: new BigNumber(0),
          rewards: new BigNumber(0),
        }
      }
      grouped[p.appId].deposit = grouped[p.appId].deposit.plus(depositLocal)
      grouped[p.appId].rewards = grouped[p.appId].rewards.plus(rewardsLocal)
    }

    return (
      <>
        {Object.entries(grouped).flatMap(([appId, g]) => {
          const rows: ReactNode[] = []
          if (g.deposit.gt(0)) {
            rows.push(
              <View key={`${appId}-deposit`} style={styles.breakdownRow}>
                <Text style={rowLabelStyle} numberOfLines={1}>
                  {t('tabHome.investmentDeposit', { appName: g.appName })}
                </Text>
                <Text style={rowAmountStyle}>{renderAmount(g.deposit)}</Text>
              </View>
            )
          }
          if (g.rewards.gt(0)) {
            rows.push(
              <View key={`${appId}-rewards`} style={styles.breakdownRow}>
                <Text style={rowLabelStyle} numberOfLines={1}>
                  {t('tabHome.investmentRewards', { appName: g.appName })}
                </Text>
                <Text style={rowAmountStyle}>{renderAmount(g.rewards)}</Text>
              </View>
            )
          }
          return rows
        })}
      </>
    )
  }

  const renderFrontCard = (): ReactNode => {
    const meta = activeMeta
    const isPesos = activeCard === 'pesos'
    const dividerColor = isPesos ? Colors.gray2 : `${meta.textColor}33` // ~20% alpha
    const toggleBg = isPesos ? Colors.gray1 : `${meta.textColor}1F`
    const toggleArrowColor = isPesos ? Colors.gray4 : meta.textColor

    const body = (
      <>
        <View style={styles.frontHeader}>
          <Text style={[styles.frontLabel, { color: meta.textColor }]}>{meta.label}</Text>
          <HideBalanceButton hideBalance={hideBalances} />
        </View>
        <Touchable
          onPress={onOpenFront}
          testID={`BalanceCard/${activeCard}/Open`}
          accessibilityRole="button"
          accessibilityLabel={amountA11y(meta)}
        >
          <Text
            style={[styles.frontAmount, { color: meta.textColor }]}
            testID={`BalanceCard/${activeCard}/Front`}
          >
            {meta.missing && !hideBalances
              ? '--'
              : renderAmount(meta.amount, meta.symbol ?? localCurrencySymbol)}
          </Text>
        </Touchable>

        {expanded && meta.expandable && (
          <View style={styles.breakdown} testID="BalanceCard/Breakdown">
            <View style={[styles.divider, { backgroundColor: dividerColor }]} />
            {renderBreakdownRows(meta.textColor)}
          </View>
        )}

        {meta.expandable && (
          <Touchable
            onPress={onToggleExpand}
            style={styles.toggle}
            testID="BalanceCard/Toggle"
            borderRadius={Spacing.Large32}
          >
            <View
              style={[
                styles.toggleInner,
                { backgroundColor: toggleBg },
                expanded && styles.toggleInnerExpanded,
              ]}
            >
              <DownArrowIcon color={toggleArrowColor} />
            </View>
          </Touchable>
        )}
      </>
    )

    const frontWrapperStyle = [
      styles.frontWrapper,
      behindOrder.length > 0 ? { marginTop: -OVERLAP } : null,
      { zIndex: behindOrder.length, elevation: behindOrder.length + 2 },
    ]

    if (meta.gradient) {
      return (
        <View style={frontWrapperStyle}>
          <LinearGradient
            colors={meta.gradient.colors}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            locations={meta.gradient.locations}
            style={styles.cardFront}
            testID={`BalanceCard/${activeCard}`}
          >
            {body}
          </LinearGradient>
        </View>
      )
    }

    return (
      <View style={frontWrapperStyle}>
        <View
          style={[styles.cardFront, { backgroundColor: meta.solidBg ?? Colors.white }]}
          testID={`BalanceCard/${activeCard}`}
        >
          {body}
        </View>
      </View>
    )
  }

  return (
    <View style={styles.stack} testID={testID}>
      {behindOrder.map((id, index) => renderBehindCard(id, index))}
      {renderFrontCard()}
    </View>
  )
}

const styles = StyleSheet.create({
  stack: {
    marginTop: Spacing.Regular16,
  },
  behindWrapper: {
    // Wrapper owns the layout (margin, zIndex). Touchable inside is
    // sized by its child (the gradient/view at CARD_BEHIND_HEIGHT).
    borderRadius: Spacing.Regular16,
    // shadow on the wrapper so it casts under the inner LinearGradient
    shadowColor: Colors.black,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.15,
    shadowRadius: 5,
  },
  cardBehind: {
    height: CARD_BEHIND_HEIGHT,
    borderRadius: Spacing.Regular16,
    paddingHorizontal: Spacing.Regular16,
    // Trimmed with the height reduction so the label sits centered in the
    // shorter card instead of hugging the top edge.
    paddingTop: Spacing.Small12,
  },
  behindRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  behindLabel: {
    ...typeScale.labelSemiBoldSmall,
    flexShrink: 1,
  },
  behindAmount: {
    ...typeScale.labelSemiBoldSmall,
    marginLeft: Spacing.Smallest8,
  },
  frontWrapper: {
    borderRadius: Spacing.Regular16,
    shadowColor: Colors.black,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.25,
    shadowRadius: 18,
  },
  cardFront: {
    borderRadius: Spacing.Regular16,
    paddingHorizontal: Spacing.Regular16,
    // Compact front card. Tight but the number still has room to breathe
    // thanks to titleLarge's built-in line-height.
    paddingTop: Spacing.Small12,
    paddingBottom: Spacing.Smallest8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.gray2,
  },
  frontHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.Smallest8,
  },
  frontLabel: {
    ...typeScale.bodySmall,
  },
  frontAmount: {
    ...typeScale.titleLarge,
  },
  breakdown: {
    marginTop: Spacing.Regular16,
  },
  divider: {
    height: 1,
    marginBottom: Spacing.Regular16,
  },
  breakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: Spacing.Smallest8,
  },
  breakdownLabel: {
    ...typeScale.bodySmall,
    color: Colors.secondary,
  },
  breakdownAmount: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
  },
  toggle: {
    alignSelf: 'center',
    marginTop: Spacing.Smallest8,
  },
  toggleInner: {
    width: 40,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.gray1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleInnerExpanded: {
    transform: [{ rotate: '180deg' }],
  },
})
