import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import RampPinCancelled from 'src/fiatExchanges/RampPinCancelled'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import ClientLevelCard from 'src/tucopramp/ClientLevelCard'
import { ClientLimitService } from 'src/tucopramp/clientLimitErrors'
import { ClientLimitsState, useClientLimitsState } from 'src/tucopramp/clientLimits'

const P2P_SERVICES: ClientLimitService[] = ['p2p_onramp', 'p2p_offramp']
const DIRECT_SERVICES: ClientLimitService[] = ['deposit', 'withdraw']

function LevelSection({
  name,
  state,
  services,
  onRetry,
  missingText,
  testID,
}: {
  name: string
  state: ClientLimitsState
  services: ClientLimitService[]
  onRetry: () => void
  missingText: string
  testID: string
}) {
  const { t } = useTranslation()
  if (state.status === 'loading' || state.status === 'idle') {
    if (state.status === 'idle' && missingText) {
      return (
        <Text style={styles.body} testID={`${testID}-missing`}>
          {missingText}
        </Text>
      )
    }
    return (
      <View
        accessible
        accessibilityLabel={t('rampLevel.loading')}
        accessibilityLiveRegion="polite"
        testID={`${testID}-loading`}
      >
        <SkeletonPlaceholder>
          <View style={styles.skeleton} />
        </SkeletonPlaceholder>
      </View>
    )
  }
  if (state.status === 'unreachable') {
    return (
      <View style={styles.section} testID={`${testID}-error`}>
        <Text style={styles.error}>{t('rampLevel.error', { service: name })}</Text>
        <Button
          text={t('common.retry')}
          onPress={onRetry}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.MEDIUM}
          testID={`${testID}-retry`}
        />
      </View>
    )
  }
  if (!state.limits) {
    return (
      <Text style={styles.body} testID={`${testID}-empty`}>
        {t('rampLevel.empty', { service: name })}
      </Text>
    )
  }
  return <ClientLevelCard limits={state.limits} services={services} testID={testID} />
}

// "Tu nivel": the client's level and limits for each service that is on, outside any flow, so
// a failed read inside a flow still has a place to be seen. Both reads are signed: PIN first.
export default function RampLevelScreen() {
  const { t } = useTranslation()
  const { status: unlockStatus, retry: retryUnlock } = useRampUnlock(
    'rampProviders.pinReason.level'
  )
  const unlocked = unlockStatus === 'unlocked'
  const [p2pAttempt, setP2pAttempt] = useState(0)
  const [directAttempt, setDirectAttempt] = useState(0)

  const p2pShown =
    getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP) ||
    getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
  const directShown =
    getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP) ||
    getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP)

  const p2pLimits = useClientLimitsState('p2p', unlocked && p2pShown, p2pAttempt)
  const directLimits = useClientLimitsState('direct', unlocked && directShown, directAttempt)

  if (unlockStatus === 'cancelled') {
    return (
      <RampPinCancelled
        title={t('rampLevel.pinCancelled.title')}
        body={t('rampLevel.pinCancelled.body')}
        onRetry={retryUnlock}
        testID="ramp-level-pin-cancelled"
      />
    )
  }

  return (
    <Screen edges={['bottom']} padding="Thick24" scroll testID="RampLevelScreen">
      <Text style={styles.title}>{t('rampLevel.title')}</Text>
      <Text style={styles.body}>{t('rampLevel.body')}</Text>
      {!unlocked ? (
        <View
          accessible
          accessibilityLabel={t('rampLevel.loading')}
          testID="ramp-level-unlocking"
          style={styles.section}
        >
          <SkeletonPlaceholder>
            <View style={styles.skeleton} />
          </SkeletonPlaceholder>
        </View>
      ) : (
        <>
          {p2pShown ? (
            <View style={styles.section}>
              <Text style={styles.heading}>{t('rampProviders.tucopramp.name')}</Text>
              <LevelSection
                name={t('rampProviders.tucopramp.name')}
                state={p2pLimits}
                services={P2P_SERVICES}
                onRetry={() => setP2pAttempt((value) => value + 1)}
                missingText=""
                testID="ramp-level-p2p"
              />
            </View>
          ) : null}
          {directShown ? (
            <View style={styles.section}>
              <Text style={styles.heading}>{t('rampProviders.bridgeramp.name')}</Text>
              {/* The direct half is read with the Rampa Externa session, which only exists
                  after that service was opened in this run. */}
              <LevelSection
                name={t('rampProviders.bridgeramp.name')}
                state={directLimits}
                services={DIRECT_SERVICES}
                onRetry={() => setDirectAttempt((value) => value + 1)}
                missingText={t('rampLevel.directNoSession')}
                testID="ramp-level-direct"
              />
            </View>
          ) : null}
        </>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  heading: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  body: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  error: {
    ...typeScale.bodySmall,
    color: Colors.errorDark,
  },
  section: {
    marginTop: Spacing.Thick24,
    gap: Spacing.Smallest8,
  },
  skeleton: {
    height: 96,
    borderRadius: Spacing.Small12,
  },
})
