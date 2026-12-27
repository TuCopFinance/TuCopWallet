import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import Touchable from 'src/components/Touchable'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

const HIT_SLOP = { top: 12, bottom: 12, left: 12, right: 12 }

// Small "Max" next to the available balance, for amount screens that hide the
// 25/50/75/Max row on small phones. Each screen passes the same handler its Max
// chip uses, so the amount and any fee reserve come out exactly the same.
export default function MaxAmountButton({ onPress, testID }: { onPress(): void; testID?: string }) {
  const { t } = useTranslation()
  return (
    <Touchable
      borderRadius={100}
      onPress={onPress}
      hitSlop={HIT_SLOP}
      accessibilityRole="button"
      testID={testID}
    >
      <View style={styles.pill}>
        <Text style={styles.text}>{t('maxSymbol')}</Text>
      </View>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  pill: {
    borderWidth: 1,
    borderRadius: 100,
    borderColor: Colors.black,
    paddingVertical: 2,
    paddingHorizontal: Spacing.Smallest8,
  },
  text: {
    ...typeScale.labelSemiBoldXSmall,
    color: Colors.black,
  },
})
