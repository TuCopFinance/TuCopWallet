import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { PlazoState } from 'src/earn/neeru/plazoState'
import i18n from 'src/i18n'
import Checkmark from 'src/icons/status/Checkmark'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { formatHourMinute } from 'src/utils/time'

// Above this many days one square per day gets too thin on a 320 pt phone,
// so the window is drawn as one segment that empties instead.
const MAX_WINDOW_SQUARES = 10

// Term progress: the running term fills the track, the marker turns green at
// term end, and the squares are the free-withdraw days left before renewal.
export function PlazoBar({
  state,
  size,
  testID,
}: {
  state: PlazoState
  size: 'big' | 'small'
  testID?: string
}) {
  const { t } = useTranslation()
  const big = size === 'big'
  const matured = state.phase === 'free' || state.phase === 'renewing'
  const markerSize = big ? 20 : 14
  const percent = Math.round(state.elapsed * 100)
  return (
    <View
      style={styles.bar}
      accessible
      accessibilityLabel={t('earnFlow.plazo.barLabel', { percent })}
      testID={testID}
    >
      <View style={[styles.track, { height: big ? 8 : 6 }]}>
        <View
          style={[styles.fill, { width: `${percent}%` }]}
          testID={testID ? `${testID}/fill` : undefined}
        />
      </View>
      <View
        style={[
          styles.marker,
          { width: markerSize, height: markerSize, borderRadius: markerSize / 2 },
          matured ? styles.markerDone : styles.markerOpen,
        ]}
        testID={testID ? `${testID}/marker` : undefined}
      >
        {matured && (
          <Checkmark width={markerSize - 6} height={markerSize - 6} color={Colors.white} />
        )}
      </View>
      {state.windowDays !== null && state.windowDays <= MAX_WINDOW_SQUARES && (
        <View style={styles.squares} testID={testID ? `${testID}/squares` : undefined}>
          {Array.from({ length: state.windowDays }, (_, i) => (
            <View
              key={i}
              style={[
                styles.square,
                { height: big ? 8 : 6 },
                i < state.windowDaysLeft ? styles.squareOpen : styles.squareOff,
              ]}
            />
          ))}
        </View>
      )}
      {state.windowDays !== null && state.windowDays > MAX_WINDOW_SQUARES && (
        <View
          style={[styles.squares, styles.windowTrack, { height: big ? 8 : 6 }]}
          testID={testID ? `${testID}/window` : undefined}
        >
          <View
            style={[
              styles.windowFill,
              { width: `${Math.round((state.windowDaysLeft / state.windowDays) * 100)}%` },
            ]}
          />
        </View>
      )}
    </View>
  )
}

export function MaturedPill({ label, testID }: { label: string; testID?: string }) {
  return (
    <View style={styles.maturedPill} testID={testID}>
      <Checkmark width={12} height={12} color={Colors.successDark} />
      <Text style={styles.maturedPillText}>{label}</Text>
    </View>
  )
}

// One-line status for a fixed-term row in the Invertir lists.
export function PlazoRowStatus({ state, testID }: { state: PlazoState; testID?: string }) {
  const { t } = useTranslation()
  let line: React.ReactNode
  if (state.phase === 'running') {
    line = (
      <Text style={styles.rowRunning} numberOfLines={1}>
        {t('earnFlow.plazo.rowRunning', { count: state.daysToEnd })}
      </Text>
    )
  } else if (state.phase === 'free') {
    line = (
      <View style={styles.rowLine}>
        <MaturedPill label={t('earnFlow.plazo.matured')} />
        <Text style={styles.rowRenews} numberOfLines={1}>
          {state.lastDay && state.freeUntilTs !== null
            ? t('earnFlow.plazo.rowRenewsToday', {
                time: formatHourMinute(state.freeUntilTs * 1000, i18n),
              })
            : state.daysToRenew !== null
              ? t('earnFlow.plazo.renewsIn', { count: state.daysToRenew })
              : t('earnFlow.plazo.noCostForNow')}
        </Text>
      </View>
    )
  } else {
    line = (
      <Text style={styles.rowRenews} numberOfLines={1}>
        {t('earnFlow.plazo.renewing')}
      </Text>
    )
  }
  return (
    <View style={styles.rowStatus} testID={testID}>
      <PlazoBar state={state} size="small" />
      {line}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  track: {
    flex: 6,
    backgroundColor: Colors.gray2,
    borderRadius: 4,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    backgroundColor: Colors.primary,
  },
  marker: {
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: -2,
    zIndex: 1,
  },
  markerOpen: {
    backgroundColor: Colors.white,
    borderWidth: 2,
    borderColor: Colors.gray2,
  },
  markerDone: {
    backgroundColor: Colors.successDark,
  },
  squares: {
    flex: 2.4,
    flexDirection: 'row',
    gap: 2,
    marginLeft: Spacing.Tiny4,
  },
  square: {
    flex: 1,
    borderRadius: 2,
  },
  squareOpen: {
    backgroundColor: Colors.warningDark,
  },
  squareOff: {
    backgroundColor: Colors.gray2,
  },
  windowTrack: {
    backgroundColor: Colors.gray2,
    borderRadius: 2,
    overflow: 'hidden',
  },
  windowFill: {
    height: '100%',
    backgroundColor: Colors.warningDark,
  },
  maturedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
    backgroundColor: Colors.successLight,
    borderRadius: 100,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
  },
  maturedPillText: {
    ...typeScale.labelSemiBoldXSmall,
    color: Colors.successDark,
  },
  rowStatus: {
    gap: Spacing.Smallest8,
    marginTop: Spacing.Tiny4,
  },
  rowLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  rowRunning: {
    ...typeScale.labelXSmall,
    color: Colors.primary,
  },
  rowRenews: {
    ...typeScale.labelXSmall,
    color: Colors.warningDark,
    flexShrink: 1,
  },
})
