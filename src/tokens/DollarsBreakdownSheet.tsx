import BigNumber from 'bignumber.js'
import React, { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { getDollarTokenTicker } from 'src/tokens/dollarGroup'
import { useDollarTokensWithBalance } from 'src/tokens/hooks'

export default function DollarsBreakdownSheet({
  forwardedRef,
  hideBalances,
}: {
  forwardedRef: RefObject<BottomSheetModalRefType>
  hideBalances: boolean
}) {
  const { t } = useTranslation()
  const rows = useDollarTokensWithBalance()
  const total = rows.reduce((sum, row) => sum.plus(row.usdValue), new BigNumber(0))
  const usd = (value: BigNumber) =>
    hideBalances ? '••••' : `US$${value.toFormat(2, BigNumber.ROUND_DOWN)}`

  return (
    <BottomSheet
      forwardedRef={forwardedRef}
      title={t('tokenDetails.details.title')}
      description={t('tokenDetails.details.description')}
      testId="DollarsBreakdownSheet"
    >
      <View style={styles.rows}>
        {rows.map(({ tokenInfo, usdValue }) => {
          const ticker = getDollarTokenTicker(tokenInfo.tokenId) ?? tokenInfo.symbol
          return (
            <View
              key={tokenInfo.tokenId}
              style={styles.row}
              accessible
              accessibilityLabel={`${ticker}, ${usd(usdValue)}`}
              testID={`DollarsBreakdownSheet/${ticker}`}
            >
              <TokenIcon token={tokenInfo} size={IconSize.SMALL} />
              <Text style={styles.ticker}>{ticker}</Text>
              <Text style={styles.amount}>{usd(usdValue)}</Text>
            </View>
          )
        })}
        <View style={styles.divider} />
        <View style={styles.row} testID="DollarsBreakdownSheet/Total">
          <Text style={[styles.ticker, styles.total]}>{t('tokenDetails.details.total')}</Text>
          <Text style={[styles.amount, styles.total]}>{usd(total)}</Text>
        </View>
      </View>
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  rows: {
    gap: Spacing.Small12,
    paddingBottom: Spacing.Regular16,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 40,
  },
  ticker: {
    ...typeScale.labelMedium,
    color: Colors.black,
    flex: 1,
  },
  amount: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  total: {
    ...typeScale.labelSemiBoldMedium,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.gray2,
  },
})
