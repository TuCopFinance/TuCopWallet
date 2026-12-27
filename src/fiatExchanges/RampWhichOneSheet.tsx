import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import TextButton from 'src/components/TextButton'
import { RampDirection } from 'src/fiatExchanges/rampProviders'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  forwardedRef: React.RefObject<BottomSheetModalRefType>
  direction: RampDirection
  // Only the services whose gate is on are described.
  p2pShown?: boolean
  directShown?: boolean
  onViewLevel?: () => void
}

const HOW_BY_DIRECTION = {
  onramp: {
    direct: 'rampProviders.v5.sheet.directHow',
    p2p: 'rampProviders.v5.sheet.p2pHow',
  },
  offramp: {
    direct: 'rampProviders.v5.sheet.directHowOfframp',
    p2p: 'rampProviders.v5.sheet.p2pHowOfframp',
  },
} as const

function ServiceCard({ title, lines, testID }: { title: string; lines: string[]; testID: string }) {
  return (
    <View style={styles.card} testID={testID}>
      <Text style={styles.heading}>{title}</Text>
      {lines.map((line) => (
        <Text key={line} style={styles.line}>
          {line}
        </Text>
      ))}
    </View>
  )
}

// "Cual me conviene?": a short comparison of the services that are on. Limits live on Tu nivel.
export default function RampWhichOneSheet({
  forwardedRef,
  direction,
  p2pShown = true,
  directShown = true,
  onViewLevel,
}: Props) {
  const { t } = useTranslation()
  const how = HOW_BY_DIRECTION[direction]

  return (
    <BottomSheet
      forwardedRef={forwardedRef}
      title={t('rampProviders.v5.whichOne')}
      testId="RampWhichOneSheet"
    >
      <View style={styles.content}>
        {directShown ? (
          <ServiceCard
            title={t('rampProviders.bridgeramp.name')}
            lines={[
              t('rampProviders.bridgeramp.timing'),
              t(how.direct),
              t('rampProviders.bridgeramp.cost'),
            ]}
            testID="RampWhichOne/Direct"
          />
        ) : null}
        {p2pShown ? (
          <ServiceCard
            title={t('rampProviders.tucopramp.name')}
            lines={[
              t('rampProviders.tucopramp.timing'),
              t(how.p2p),
              t('rampProviders.tucopramp.cost'),
            ]}
            testID="RampWhichOne/P2P"
          />
        ) : null}
        {onViewLevel && (p2pShown || directShown) ? (
          <TextButton
            onPress={onViewLevel}
            style={styles.link}
            containerStyle={styles.linkContainer}
            testID="RampWhichOne/ViewLevel"
          >
            {t('rampProviders.v5.viewLevel')}
          </TextButton>
        ) : null}
        <TextButton
          onPress={() => forwardedRef.current?.dismiss()}
          accessibilityLabel={t('close')}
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
    gap: Spacing.Small12,
  },
  card: {
    backgroundColor: Colors.gray1,
    borderRadius: Spacing.Small12,
    padding: Spacing.Regular16,
    gap: Spacing.Tiny4,
  },
  heading: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  line: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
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
})
