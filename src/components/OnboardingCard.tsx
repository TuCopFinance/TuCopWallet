import React, { ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Touchable from 'src/components/Touchable'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  onPress?: () => void
  title: string
  subtitle: string
  icon?: ReactNode
  testId?: string
}

function OnboardingCard({ testId, onPress, title, subtitle, icon }: Props) {
  return (
    <Touchable style={styles.card} onPress={onPress} testID={testId}>
      <>
        {icon ? <View style={styles.iconCircle}>{icon}</View> : null}
        <View style={styles.texts}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
        </View>
        <ForwardChevron color={Colors.gray4} />
      </>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Regular16,
    minHeight: 72,
    padding: Spacing.Regular16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.gray2,
    backgroundColor: Colors.white,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Colors.primary10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  texts: {
    flex: 1,
    gap: Spacing.Tiny4,
  },
  title: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
})

export default OnboardingCard
