import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import TextButton from 'src/components/TextButton'
import { RampDirection } from 'src/fiatExchanges/rampProviders'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { ClientLimitsState, ClientServiceLimits } from 'src/tucopramp/clientLimits'

export type RampLimitsService = 'p2p' | 'direct'

interface Props {
  forwardedRef: React.RefObject<BottomSheetModalRefType>
  direction: RampDirection
  p2pLimits: ClientLimitsState
  directLimits: ClientLimitsState
  // Only the services whose gate is on are described.
  p2pShown?: boolean
  directShown?: boolean
  onViewLevel?: (service: RampLimitsService) => void
}

const BODY_BY_DIRECTION = {
  onramp: {
    direct: 'rampProviders.v5.sheet.directBody',
    p2p: 'rampProviders.v5.sheet.p2pBody',
  },
  offramp: {
    direct: 'rampProviders.v5.sheet.directBodyOfframp',
    p2p: 'rampProviders.v5.sheet.p2pBodyOfframp',
  },
} as const

const SERVICE_BY_DIRECTION = {
  onramp: { p2p: 'p2p_onramp', direct: 'deposit' },
  offramp: { p2p: 'p2p_offramp', direct: 'withdraw' },
} as const

function amountLabel(service: ClientServiceLimits, amount: string | null | undefined) {
  if (amount === null || amount === undefined) return null
  return service.currency === 'USDC' ? usdLabel(amount) : copLabel(amount)
}

function LimitRow({ label, value, testID }: { label: string; value: string; testID: string }) {
  return (
    <View style={styles.limitRow}>
      <Text style={styles.limitLabel}>{label}</Text>
      <Text style={styles.limitValue} numberOfLines={1} testID={testID}>
        {value}
      </Text>
    </View>
  )
}

function LimitsBlock({
  service,
  name,
  limits,
  onViewLevel,
}: {
  service: RampLimitsService
  name: string
  limits: ClientServiceLimits
  onViewLevel?: () => void
}) {
  const { t } = useTranslation()
  const rows = [
    { key: 'min', value: amountLabel(limits, limits.min_per_operation) },
    { key: 'max', value: amountLabel(limits, limits.max_per_operation) },
    { key: 'day', value: amountLabel(limits, limits.day?.remaining) },
    { key: 'month', value: amountLabel(limits, limits.month?.remaining) },
  ].filter((row): row is { key: string; value: string } => row.value !== null)
  if (rows.length === 0) return null
  return (
    <View style={styles.block} testID={`RampWhichOne/Limits/${service}`}>
      <Text style={styles.heading}>
        {t('rampProviders.v5.sheet.limitsTitle', { service: name })}
      </Text>
      {rows.map((row) => (
        <LimitRow
          key={row.key}
          label={t(`rampCommon.limits.${row.key}`)}
          value={row.value}
          testID={`RampWhichOne/Limits/${service}/${row.key}`}
        />
      ))}
      {onViewLevel ? (
        <TextButton
          onPress={onViewLevel}
          style={styles.link}
          containerStyle={styles.linkContainer}
          testID={`RampWhichOne/ViewLevel/${service}`}
        >
          {t('rampCommon.limits.viewLevel')}
        </TextButton>
      ) : null}
    </View>
  )
}

// "Cual me conviene?" (redesign v5, s3-03a): how the two services differ and, when the
// backend returns them, the client's own limits. Never the hardcoded fallback limits.
export default function RampWhichOneSheet({
  forwardedRef,
  direction,
  p2pLimits,
  directLimits,
  p2pShown = true,
  directShown = true,
  onViewLevel,
}: Props) {
  const { t } = useTranslation()
  const serviceNames = SERVICE_BY_DIRECTION[direction]
  const bodies = BODY_BY_DIRECTION[direction]
  const p2pService = p2pShown ? p2pLimits.limits?.services[serviceNames.p2p] : undefined
  const directService = directShown ? directLimits.limits?.services[serviceNames.direct] : undefined
  const loading =
    (p2pShown && p2pLimits.status === 'loading') ||
    (directShown && directLimits.status === 'loading')

  return (
    <BottomSheet
      forwardedRef={forwardedRef}
      title={t('rampProviders.v5.whichOne')}
      testId="RampWhichOneSheet"
    >
      <View style={styles.content}>
        {directShown ? (
          <View style={styles.block} testID="RampWhichOne/Direct">
            <Text style={styles.heading}>{t('rampProviders.v5.sheet.directTitle')}</Text>
            <Text style={styles.body}>{t(bodies.direct)}</Text>
          </View>
        ) : null}
        {p2pShown ? (
          <View style={styles.block} testID="RampWhichOne/P2P">
            <Text style={styles.heading}>{t('rampProviders.v5.sheet.p2pTitle')}</Text>
            <Text style={styles.body}>{t(bodies.p2p)}</Text>
          </View>
        ) : null}
        <Text style={styles.body}>{t('rampProviders.v5.sheet.feeNote')}</Text>
        {loading ? (
          <SkeletonPlaceholder>
            <View style={styles.skeleton} />
          </SkeletonPlaceholder>
        ) : null}
        {p2pService?.available ? (
          <LimitsBlock
            service="p2p"
            name={t('rampProviders.tucopramp.name')}
            limits={p2pService}
            onViewLevel={onViewLevel ? () => onViewLevel('p2p') : undefined}
          />
        ) : null}
        {directService?.available ? (
          <LimitsBlock
            service="direct"
            name={t('rampProviders.bridgeramp.name')}
            limits={directService}
            onViewLevel={onViewLevel ? () => onViewLevel('direct') : undefined}
          />
        ) : null}
        <TextButton
          onPress={() => forwardedRef.current?.dismiss()}
          accessibilityLabel={t('cancel')}
          style={styles.link}
          containerStyle={styles.closeContainer}
          testID="RampWhichOneSheet/Close"
        >
          {t('close')}
        </TextButton>
      </View>
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  content: {
    gap: Spacing.Regular16,
  },
  block: {
    gap: Spacing.Smallest8,
  },
  heading: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  body: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  limitRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.Small12,
  },
  limitLabel: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    flexShrink: 1,
  },
  limitValue: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  link: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  linkContainer: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
  },
  closeContainer: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  skeleton: {
    height: 96,
    borderRadius: Spacing.Small12,
  },
})
