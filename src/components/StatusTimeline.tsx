import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Checkmark from 'src/icons/status/Checkmark'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

export type StatusTimelineStepState = 'done' | 'current' | 'pending'

export interface StatusTimelineStep {
  title: string
  subtitle?: string | null
  state: StatusTimelineStepState
}

const DOT_SIZE = 24

// Vertical list of the steps of an operation (redesign v5 status timeline): done steps carry a
// check, the current one is filled, pending ones are outlined.
export default function StatusTimeline({
  steps,
  testID,
}: {
  steps: StatusTimelineStep[]
  testID?: string
}) {
  return (
    <View testID={testID}>
      {steps.map((step, index) => {
        const last = index === steps.length - 1
        return (
          <View
            key={`${index}-${step.title}`}
            style={styles.step}
            accessible
            accessibilityLabel={[step.title, step.subtitle].filter(Boolean).join('. ')}
            accessibilityState={{ selected: step.state === 'current' }}
            testID={testID ? `${testID}/${index}/${step.state}` : undefined}
          >
            <View style={styles.rail}>
              <View
                style={[
                  styles.dot,
                  step.state === 'done' && styles.dotDone,
                  step.state === 'current' && styles.dotCurrent,
                ]}
              >
                {step.state === 'done' ? (
                  <Checkmark color={Colors.white} width={14} height={14} />
                ) : null}
              </View>
              {!last && <View style={[styles.line, step.state === 'done' && styles.lineDone]} />}
            </View>
            <View style={[styles.texts, !last && styles.textsSpaced]}>
              <Text style={[styles.title, step.state === 'pending' && styles.titlePending]}>
                {step.title}
              </Text>
              {!!step.subtitle && <Text style={styles.subtitle}>{step.subtitle}</Text>}
            </View>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  step: { flexDirection: 'row' },
  rail: { alignItems: 'center', width: DOT_SIZE, marginRight: Spacing.Small12 },
  dot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    borderWidth: 2,
    borderColor: Colors.gray3,
    backgroundColor: Colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotDone: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dotCurrent: { borderColor: Colors.primary, borderWidth: 7 },
  line: { flex: 1, width: 2, minHeight: Spacing.Regular16, backgroundColor: Colors.gray2 },
  lineDone: { backgroundColor: Colors.primary },
  texts: { flex: 1, paddingTop: 2 },
  textsSpaced: { paddingBottom: Spacing.Regular16 },
  title: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  titlePending: { color: Colors.gray4 },
  subtitle: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
})
