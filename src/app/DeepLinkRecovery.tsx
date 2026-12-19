import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppState, AppStateStatus, StyleSheet, Text } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Touchable from 'src/components/Touchable'
import { allInFlightSelector } from 'src/lib/useTransactionInFlight'
import type { InFlightDescriptor } from 'src/lib/useTransactionInFlight'
import { navigateClearingStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'

const MIN_AGE_MS = 60 * 1000 // 1 minute
const STALE_AGE_MS = 24 * 60 * 60 * 1000 // 24 hours

// Statuses considered unresolved (still recoverable) when surfacing the banner.
const UNRESOLVED_STATUSES: ReadonlyArray<InFlightDescriptor['status']> = [
  'idle',
  'preparing',
  'awaiting-pin',
  'submitting',
  'pending-confirmation',
  'progress',
  'partial-failure',
]

// Oldest unresolved money flow that has been running for at least a minute, and whether it has
// been running for more than a day.
export function useOldestUnresolvedFlow() {
  const all = useSelector(allInFlightSelector)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const refresh = () => setNow(Date.now())
    const sub = AppState.addEventListener('change', (status: AppStateStatus) => {
      if (status === 'active') refresh()
    })
    return () => sub.remove()
  }, [])

  const candidates = Object.values(all).filter(
    (flow) => UNRESOLVED_STATUSES.includes(flow.status) && now - flow.startedAt >= MIN_AGE_MS
  )
  if (candidates.length === 0) {
    return null
  }
  const oldest = candidates.reduce((a, b) => (a.startedAt < b.startedAt ? a : b))
  return { oldest, isStale: now - oldest.startedAt >= STALE_AGE_MS }
}

function DeepLinkRecovery() {
  const { t } = useTranslation()
  const flow = useOldestUnresolvedFlow()

  // A flow older than a day is shown as a notice at the top of Inicio instead (SystemNotices).
  if (!flow || flow.isStale) {
    return null
  }

  const onPress = () => {
    navigateClearingStack(Screens.TabNavigator, { initialScreen: Screens.TabActivity })
  }

  return (
    <SafeAreaView
      style={[styles.container, styles.containerStandard]}
      edges={['top']}
      testID="DeepLinkRecovery"
    >
      <Touchable
        onPress={onPress}
        hitSlop={{ top: 10, right: 10, bottom: 10, left: 10 }}
        testID="DeepLinkRecovery/Open"
      >
        <Text style={styles.text} numberOfLines={2}>
          {t('recovery.banner')}
        </Text>
      </Touchable>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 5,
  },
  containerStandard: {
    backgroundColor: colors.warningDark,
  },
  text: {
    ...typeScale.labelXSmall,
    color: colors.white,
    textAlign: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
})

export default DeepLinkRecovery
