import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { initializeAccount } from 'src/account/actions'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { noHeaderGestureDisabled } from 'src/navigator/Headers'
import { navigate, navigateClearingStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useDispatch } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'

function AccountSetupFailureScreen() {
  const { t } = useTranslation()
  const dispatch = useDispatch()

  // getOrCreateAccount returns the account if it was already created, so retrying is safe.
  const onPressRetry = () => {
    dispatch(initializeAccount())
    navigateClearingStack(Screens.ProtectWallet)
  }

  const onPressContactSupport = () => {
    navigate(Screens.SupportContact)
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <StateCard
          variant="error"
          title={t('accountSetupFailedV5.title')}
          subtitle={t('accountSetupFailedV5.body')}
          testID="AccountSetupFailure"
        />
      </ScrollView>
      <StickyCtaBottom showDivider={false}>
        <Button
          text={t('common.retry')}
          onPress={onPressRetry}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="AccountSetupFailure/Retry"
        />
        <Button
          text={t('help')}
          onPress={onPressContactSupport}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.secondary}
          testID="AccountSetupFailure/Help"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

AccountSetupFailureScreen.navOptions = noHeaderGestureDisabled

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: Spacing.Thick24,
  },
  secondary: {
    marginTop: Spacing.Smallest8,
  },
})

export default AccountSetupFailureScreen
