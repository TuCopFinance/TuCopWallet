import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Touchable from 'src/components/Touchable'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import Colors from 'src/styles/colors'
import { isCompactScreen } from 'src/styles/screenSize'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  title: string
  cta: string
  onPress: () => void
  testID: string
}

// A one-line notice that opens what it is about ("Tienes un retiro en curso  Ver"), so it
// does not push the step's own question down.
export default function RampNoticeRow({ title, cta, onPress, testID }: Props) {
  return (
    <Touchable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${cta}`}
      borderRadius={Spacing.Small12}
      testID={testID}
    >
      <View style={styles.row}>
        {isCompactScreen ? (
          // Too narrow for title and link side by side: the link goes under the title.
          <View style={styles.stack}>
            <Text style={styles.titleStacked}>{title}</Text>
            <Text style={styles.cta} numberOfLines={1}>
              {cta}
            </Text>
          </View>
        ) : (
          <>
            <Text style={styles.title} numberOfLines={2}>
              {title}
            </Text>
            {/* The link never breaks: on a narrow screen the title wraps instead. */}
            <Text style={styles.cta} numberOfLines={1}>
              {cta}
            </Text>
          </>
        )}
        <ForwardChevron height={12} color={Colors.primary} />
      </View>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Smallest8,
    borderRadius: Spacing.Small12,
    backgroundColor: Colors.primary10,
    gap: Spacing.Smallest8,
  },
  title: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
    flex: 1,
  },
  stack: {
    flex: 1,
    gap: Spacing.Tiny4,
  },
  titleStacked: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
  },
  cta: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
    flexShrink: 0,
  },
})
