import React, { ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Touchable from 'src/components/Touchable'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface ProductProps {
  variant: 'product'
  icon: ReactNode
  title: string
  rate?: string
  // "By: <name>" after the rate; who offers the investment.
  provider?: string
  // "Tienes" column; only when the user has money there.
  holdingLabel?: string
  holdingAmount?: string
}

interface HoldingProps {
  variant: 'holding'
  icon?: ReactNode
  title: string
  amount: string
  detail?: string
  earned?: string
  pill?: string
  provider?: string
  // Extra content under the lines (term progress of a Pesos term).
  footer?: ReactNode
}

type Props = (ProductProps | HoldingProps) & {
  onPress?: () => void
  accessibilityLabel?: string
  testID?: string
}

// One row of the Invertir lists. "product" is a place to invest (term or
// dollar fund with its rate); "holding" is money the user already has there.
export default function InvestmentRow(props: Props) {
  const { onPress, accessibilityLabel, testID } = props
  const content =
    props.variant === 'product' ? (
      <>
        {props.icon}
        <View style={styles.middle}>
          <Text style={styles.title} numberOfLines={1}>
            {props.title}
          </Text>
          {(!!props.rate || !!props.provider) && (
            <Text style={styles.rate} testID={testID ? `${testID}/rate` : undefined}>
              {props.rate}
              {!!props.provider && (
                <Text style={styles.provider} testID={testID ? `${testID}/provider` : undefined}>
                  {props.rate ? ` · ${props.provider}` : props.provider}
                </Text>
              )}
            </Text>
          )}
        </View>
        {!!props.holdingAmount && (
          <View style={styles.right}>
            <Text style={styles.holdingLabel}>{props.holdingLabel}</Text>
            <Text style={styles.holdingAmount} testID={testID ? `${testID}/holding` : undefined}>
              {props.holdingAmount}
            </Text>
          </View>
        )}
      </>
    ) : (
      <>
        {props.icon}
        <View style={styles.middle}>
          <View style={styles.line}>
            <Text style={[styles.title, styles.shrink]} numberOfLines={1}>
              {props.title}
            </Text>
            <Text
              style={styles.amount}
              numberOfLines={1}
              testID={testID ? `${testID}/amount` : undefined}
            >
              {props.amount}
            </Text>
          </View>
          {(!!props.detail || !!props.earned || !!props.pill) && (
            <View style={styles.line}>
              {!!props.detail && (
                <Text style={[styles.detail, styles.shrink]} numberOfLines={1}>
                  {props.detail}
                </Text>
              )}
              {!!props.pill && (
                <View style={styles.pill} testID={testID ? `${testID}/pill` : undefined}>
                  <Text style={styles.pillText}>{props.pill}</Text>
                </View>
              )}
              {!props.pill && !!props.earned && (
                <Text style={styles.earned} testID={testID ? `${testID}/earned` : undefined}>
                  {props.earned}
                </Text>
              )}
            </View>
          )}
          {!!props.provider && (
            <Text
              style={styles.holdingProvider}
              numberOfLines={1}
              testID={testID ? `${testID}/provider` : undefined}
            >
              {props.provider}
            </Text>
          )}
          {props.footer}
        </View>
      </>
    )

  if (!onPress) {
    return (
      <View style={styles.row} testID={testID} accessibilityLabel={accessibilityLabel}>
        {content}
      </View>
    )
  }
  return (
    <Touchable
      onPress={onPress}
      style={styles.row}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
    >
      <>
        {content}
        <ForwardChevron color={Colors.gray4} height={14} />
      </>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 64,
    paddingVertical: Spacing.Small12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray2,
  },
  middle: {
    flex: 1,
    gap: Spacing.Tiny4,
  },
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  shrink: {
    flexShrink: 1,
  },
  title: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  rate: {
    ...typeScale.labelSmall,
    color: Colors.primary,
  },
  provider: {
    ...typeScale.labelSmall,
    color: Colors.gray4,
  },
  right: {
    alignItems: 'flex-end',
  },
  holdingLabel: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  holdingProvider: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
    marginTop: 2,
  },
  holdingAmount: {
    ...typeScale.labelSmall,
    color: Colors.black,
  },
  amount: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  detail: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  earned: {
    ...typeScale.labelSmall,
    color: Colors.successDark,
  },
  pill: {
    backgroundColor: Colors.warningLight,
    borderRadius: 100,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
  },
  pillText: {
    ...typeScale.labelSemiBoldXSmall,
    color: Colors.black,
  },
})
