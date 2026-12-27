import { ouncesLabel } from 'src/gold/ounces'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TokenBottomSheetEvents } from 'src/analytics/Events'
import { copBalanceLabel, copLabel, usdBalanceLabel, usdLabel } from 'src/bridgeramp/display'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import { TokenPickerOrigin } from 'src/components/TokenBottomSheet'
import Touchable from 'src/components/Touchable'
import Checkmark from 'src/icons/status/Checkmark'
import { usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import { SendTokenOptions, hasSendableBalance, sumUsdValue } from 'src/send/sendTokenOptions'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { TokenBalance } from 'src/tokens/slice'
import { convertTokenToLocalAmount, getTokenDisplayName } from 'src/tokens/utils'
import networkConfig from 'src/web3/networkConfig'

const DOLLAR_IDS = () =>
  new Set([
    networkConfig.usdcTokenId,
    networkConfig.usdtTokenId,
    networkConfig.usdmTokenId,
    networkConfig.usatTokenId,
  ])

export function trackSendTokenSelected(token: TokenBalance, index: number) {
  AppAnalytics.track(TokenBottomSheetEvents.token_selected, {
    origin: TokenPickerOrigin.Send,
    tokenAddress: token.address,
    tokenId: token.tokenId,
    networkId: token.networkId,
    usedSearchTerm: false,
    selectedFilters: [],
    tokenPositionInList: index,
  })
}

// COP$50.000 for Pesos, US$20,00 for dollar tokens, token units otherwise.
export function formatSendAmount(token: TokenBalance, amount: BigNumber) {
  if (token.tokenId === networkConfig.copmTokenId) {
    return copLabel(amount.decimalPlaces(0, BigNumber.ROUND_DOWN))
  }
  if (DOLLAR_IDS().has(token.tokenId)) {
    return usdLabel(amount.decimalPlaces(2, BigNumber.ROUND_DOWN))
  }
  return `${amount.decimalPlaces(6, BigNumber.ROUND_DOWN).toFormat()} ${token.symbol}`
}

// "Pesos", "Dolares USDC", "Oro"; other tokens keep their own name.
export function useSendTokenName() {
  const { t } = useTranslation()
  return (token: TokenBalance) => {
    if (token.tokenId === networkConfig.copmTokenId) return t('sendFlow.token.pesos')
    if (token.tokenId === networkConfig.xaut0TokenId) return t('sendFlow.token.gold')
    if (DOLLAR_IDS().has(token.tokenId)) {
      return t('sendFlow.token.dollarsOf', { symbol: token.symbol })
    }
    return getTokenDisplayName(token.symbol)
  }
}

function useLocalValue() {
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  return (token: TokenBalance, amount: BigNumber = token.balance) =>
    convertTokenToLocalAmount({ tokenAmount: amount, tokenInfo: token, usdToLocalRate })
}

function ChoiceRow({
  title,
  value,
  sub,
  icon,
  selected,
  disabled,
  onPress,
  testID,
}: {
  title: string
  value?: string
  sub?: string | null
  icon?: React.ReactNode
  selected?: boolean
  disabled?: boolean
  onPress: () => void
  testID: string
}) {
  const a11y = [title, value, sub].filter(Boolean).join(', ')
  return (
    <Touchable
      onPress={onPress}
      disabled={disabled}
      style={[styles.row, disabled && styles.rowDisabled]}
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: !!disabled, selected: !!selected }}
      testID={testID}
    >
      <>
        {icon}
        <Text style={[styles.rowTitle, disabled && styles.textDisabled]} numberOfLines={1}>
          {title}
        </Text>
        <View style={styles.rowRight}>
          {!!value && (
            <Text style={[styles.rowValue, disabled && styles.textDisabled]}>{value}</Text>
          )}
          {!!sub && <Text style={styles.rowSub}>{sub}</Text>}
        </View>
        {selected && <Checkmark color={Colors.primary} width={20} height={20} />}
      </>
    </Touchable>
  )
}

// s2-26 / s2-11: Pesos, Dolares, Oro and "Ver otras monedas".
export function SendTokenGroups({
  options,
  selectedTokenId,
  onSelect,
  onPressDollars,
  onPressMore,
}: {
  options: SendTokenOptions
  selectedTokenId?: string
  onSelect(token: TokenBalance, index: number): void
  onPressDollars(): void
  onPressMore(): void
}) {
  const { t } = useTranslation()
  const localValue = useLocalValue()
  const { pesos, gold, dollars } = options
  const dollarsUsd = sumUsdValue(dollars)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const dollarsLocal = usdToLocalRate ? dollarsUsd.multipliedBy(usdToLocalRate) : null
  const dollarSelected = !!selectedTokenId && dollars.some((d) => d.tokenId === selectedTokenId)
  const goldLocal = gold ? localValue(gold) : null

  return (
    <View style={styles.list}>
      {pesos && (
        <ChoiceRow
          title={t('sendFlow.token.pesos')}
          value={copBalanceLabel(pesos.balance)}
          icon={<TokenIcon token={pesos} size={IconSize.MEDIUM} />}
          selected={selectedTokenId === pesos.tokenId}
          onPress={() => onSelect(pesos, 0)}
          testID="SendTokenGroups/Pesos"
        />
      )}
      {dollars.length > 0 && (
        <ChoiceRow
          title={t('sendFlow.token.dollars')}
          value={usdBalanceLabel(dollarsUsd)}
          sub={dollarsLocal ? `≈ ${copBalanceLabel(dollarsLocal)}` : null}
          icon={<TokenIcon token={dollars[0]} size={IconSize.MEDIUM} />}
          selected={dollarSelected}
          onPress={onPressDollars}
          testID="SendTokenGroups/Dollars"
        />
      )}
      {gold && (
        <ChoiceRow
          title={t('sendFlow.token.gold')}
          value={goldLocal ? copBalanceLabel(goldLocal) : undefined}
          sub={t('sendFlow.token.goldOz', { amount: ouncesLabel(gold.balance) })}
          icon={<TokenIcon token={gold} size={IconSize.MEDIUM} />}
          selected={selectedTokenId === gold.tokenId}
          onPress={() => onSelect(gold, 2)}
          testID="SendTokenGroups/Gold"
        />
      )}
      <Touchable onPress={onPressMore} style={styles.moreRow} testID="SendTokenGroups/More">
        <Text style={styles.moreText}>{t('sendFlow.token.more')}</Text>
      </Touchable>
    </View>
  )
}

// s2-56: one row per dollar token (zero balance disabled) plus other tokens.
export function SendOtherTokens({
  options,
  selectedTokenId,
  onSelect,
  onNavigateAway,
  dollarsOnly = false,
}: {
  options: SendTokenOptions
  selectedTokenId?: string
  onSelect(token: TokenBalance, index: number): void
  onNavigateAway?(): void
  // From the Dolares row: only the dollar tokens the user can send.
  dollarsOnly?: boolean
}) {
  const { t } = useTranslation()
  const localValue = useLocalValue()
  const tokenName = useSendTokenName()
  const canSwap = getFeatureGate(StatsigFeatureGates.SHOW_SWAP)
  const missing = dollarsOnly || !canSwap ? undefined : options.firstMissingDollar
  const rows = dollarsOnly ? options.dollars : options.sheet
  const pesosId = networkConfig.copmTokenId

  return (
    <View style={styles.list}>
      {rows.map((token, index) => {
        const enabled = hasSendableBalance(token)
        const isDollar = DOLLAR_IDS().has(token.tokenId)
        const local = localValue(token)
        const value = isDollar
          ? usdBalanceLabel(token.balance)
          : `${token.balance.toFormat(4, BigNumber.ROUND_DOWN)} ${token.symbol}`
        const sub = enabled
          ? local
            ? `≈ ${copBalanceLabel(local)}`
            : null
          : t('sendFlow.token.noBalance')
        return (
          <ChoiceRow
            key={token.tokenId}
            title={tokenName(token)}
            value={value}
            sub={sub}
            icon={<TokenIcon token={token} size={IconSize.MEDIUM} />}
            selected={selectedTokenId === token.tokenId}
            disabled={!enabled}
            onPress={() => onSelect(token, index)}
            testID={`SendOtherTokens/${token.symbol}`}
          />
        )
      })}
      {missing && (
        <InLineNotification
          variant={NotificationVariant.Info}
          description={
            <Text style={styles.notice}>
              <Trans i18nKey="sendFlow.token.getIt" values={{ symbol: missing.symbol }}>
                <Text
                  style={styles.link}
                  onPress={() => {
                    onNavigateAway?.()
                    navigate(Screens.SwapScreenWithBack, {
                      fromTokenId: pesosId,
                      toTokenId: missing.tokenId,
                    })
                  }}
                  testID="SendOtherTokens/GetIt"
                />
              </Trans>
            </Text>
          }
          testID="SendOtherTokens/Missing"
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  list: {
    gap: Spacing.Smallest8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 56,
    paddingVertical: Spacing.Small12,
    paddingHorizontal: Spacing.Regular16,
    borderRadius: 12,
    backgroundColor: Colors.gray1,
  },
  rowDisabled: {
    opacity: 0.6,
  },
  rowTitle: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    flex: 1,
  },
  rowRight: {
    alignItems: 'flex-end',
  },
  rowValue: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  rowSub: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  textDisabled: {
    color: Colors.gray4,
  },
  moreRow: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
  moreText: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.primary,
  },
  notice: {
    ...typeScale.bodySmall,
    color: Colors.black,
  },
  link: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
    textDecorationLine: 'underline',
  },
})
