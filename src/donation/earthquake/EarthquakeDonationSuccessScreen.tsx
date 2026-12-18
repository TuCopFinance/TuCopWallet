import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { copLabel } from 'src/bridgeramp/display'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import DonationLinks from 'src/donation/earthquake/DonationLinks'
import { matchFor, useDonationConfig } from 'src/donation/earthquake/useDonationPrepare'
import { goToActivity, useResultBackGuard } from 'src/earn/resultNavigation'
import { noHeaderGestureDisabled } from 'src/navigator/Headers'
import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { Spacing } from 'src/styles/styles'

type Props = NativeStackScreenProps<StackParamList, Screens.EarthquakeDonationSuccessScreen>

// Donar: gracias (redesign v5 s7-14). amountWhole is what was actually sent,
// after any decrease for the network fee.
function EarthquakeDonationSuccessScreen({ route }: Props) {
  const { amountWhole } = route.params
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const config = useDonationConfig()
  const amount = new BigNumber(amountWhole)
  const total = amount.isFinite() ? amount.plus(matchFor(amount, config.matchPercentage)) : amount
  const onDone = useResultBackGuard({ inProgress: false, finished: true, onLeave: navigateHome })

  return (
    <Screen padding={0}>
      <View style={styles.content}>
        <StateCard
          variant="success"
          title={t('earthquakeDonationSuccess.title', { amount: copLabel(amount) })}
          subtitle={t('earthquakeDonationSuccess.subtitle', { total: copLabel(total) })}
          testID="EarthquakeDonationSuccess"
        >
          <DonationLinks config={config} testID="EarthquakeDonationSuccess/Links" />
        </StateCard>
      </View>
      <View style={{ paddingBottom: insets.bottom }}>
        <StickyCtaBottom>
          <Button
            size={BtnSizes.FULL}
            text={t('done')}
            onPress={onDone}
            testID="EarthquakeDonationSuccess/Done"
          />
          <Button
            size={BtnSizes.FULL}
            type={BtnTypes.SECONDARY}
            text={t('statusStep.viewActivity')}
            onPress={goToActivity}
            style={styles.secondButton}
            testID="EarthquakeDonationSuccess/ViewActivity"
          />
        </StickyCtaBottom>
      </View>
    </Screen>
  )
}

EarthquakeDonationSuccessScreen.navigationOptions = () => ({
  ...noHeaderGestureDisabled,
})

const styles = StyleSheet.create({
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
  secondButton: { marginTop: Spacing.Smallest8 },
})

export default EarthquakeDonationSuccessScreen
