import React, { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { hideWalletBalancesSelector } from 'src/app/selectors'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import TextButton from 'src/components/TextButton'
import TokenBottomSheet, { TokenPickerOrigin } from 'src/components/TokenBottomSheet'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import Touchable from 'src/components/Touchable'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { exchangeBalanceLabel } from 'src/swap/exchangeFormat'
import { exchangeTokenName } from 'src/swap/useSwapFlow'
import { TokenBalance } from 'src/tokens/slice'

// A token row of the exchange screens: logo, name, balance. Used by the pick
// boxes and the currency sheet.
export function ExchangeTokenRow({
  token,
  sub,
  onPress,
  testID,
  boxed = false,
  disabled = false,
}: {
  token: TokenBalance
  sub?: string
  onPress?(): void
  testID: string
  boxed?: boolean
  disabled?: boolean
}) {
  const hideBalances = useSelector(hideWalletBalancesSelector)
  const content = (
    <View style={[styles.row, boxed && styles.box, disabled && styles.disabled]}>
      <TokenIcon token={token} size={IconSize.MEDIUM} />
      <Text style={styles.name} testID={`${testID}/Name`}>
        {exchangeTokenName(token)}
      </Text>
      <View style={styles.balance}>
        <Text style={styles.amount} testID={`${testID}/Balance`}>
          {hideBalances ? '••••••' : exchangeBalanceLabel(token, token.balance)}
        </Text>
        {!!sub && <Text style={styles.sub}>{sub}</Text>}
      </View>
    </View>
  )
  if (!onPress) return <View testID={testID}>{content}</View>
  return (
    <Touchable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      borderRadius={12}
    >
      {content}
    </Touchable>
  )
}

interface Props {
  forwardedRef: React.RefObject<BottomSheetModalRefType>
  pesosToken: TokenBalance | undefined
  dolaresToken: TokenBalance
  otherTokens: TokenBalance[]
  origin: TokenPickerOrigin
  onSelect(token: TokenBalance): void
  areSwapTokensShuffled?: boolean
  dolaresDisabled?: boolean
}

// "Elige la moneda": Pesos and Dólares first, the rest behind "Ver otras
// monedas" (real tickers and logos there).
export default function ExchangeTokenSheet({
  forwardedRef,
  pesosToken,
  dolaresToken,
  otherTokens,
  origin,
  onSelect,
  areSwapTokensShuffled,
  dolaresDisabled = false,
}: Props) {
  const { t } = useTranslation()
  const othersRef = useRef<BottomSheetModalRefType>(null)

  const select = (token: TokenBalance) => {
    forwardedRef.current?.close()
    othersRef.current?.close()
    onSelect(token)
  }

  return (
    <>
      <BottomSheet
        forwardedRef={forwardedRef}
        title={t('swapFlow.picker.title')}
        testId="ExchangeTokenSheet"
      >
        <View style={styles.list}>
          {pesosToken && (
            <ExchangeTokenRow
              token={pesosToken}
              onPress={() => select(pesosToken)}
              testID="ExchangeTokenSheet/Pesos"
            />
          )}
          <ExchangeTokenRow
            token={dolaresToken}
            onPress={() => select(dolaresToken)}
            disabled={dolaresDisabled}
            testID="ExchangeTokenSheet/Dolares"
          />
          {otherTokens.length > 0 && (
            <TextButton
              style={styles.more}
              onPress={() => {
                forwardedRef.current?.close()
                othersRef.current?.snapToIndex(0)
              }}
              testID="ExchangeTokenSheet/More"
            >
              {t('swapFlow.picker.more')}
            </TextButton>
          )}
        </View>
      </BottomSheet>
      <TokenBottomSheet
        forwardedRef={othersRef}
        tokens={otherTokens}
        title={t('swapFlow.picker.moreTitle')}
        origin={origin}
        snapPoints={['90%']}
        onTokenSelected={(token) => select(token)}
        searchEnabled={true}
        showPriceUsdUnavailableWarning={true}
        areSwapTokensShuffled={areSwapTokensShuffled}
      />
    </>
  )
}

const styles = StyleSheet.create({
  disabled: {
    opacity: 0.5,
  },
  list: {
    gap: Spacing.Smallest8,
    paddingBottom: Spacing.Regular16,
  },
  // The currency name keeps its full width; when name and balance don't fit on one
  // line (large text, small phone) the balance moves to the next line, right aligned.
  row: {
    minHeight: 56,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.Small12,
    paddingVertical: Spacing.Smallest8,
  },
  box: {
    backgroundColor: Colors.gray1,
    borderColor: Colors.gray2,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: Spacing.Regular16,
  },
  name: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    flexShrink: 0,
  },
  balance: {
    alignItems: 'flex-end',
    marginLeft: 'auto',
  },
  amount: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
  },
  sub: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  more: {
    minHeight: 44,
    paddingVertical: Spacing.Small12,
    alignSelf: 'flex-start',
    color: Colors.primary,
  },
})
