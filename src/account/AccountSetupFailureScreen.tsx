import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { initializeAccount } from 'src/account/actions'
import { choseToRestoreAccountSelector } from 'src/account/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { noHeaderGestureDisabled } from 'src/navigator/Headers'
import { navigate, navigateClearingStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'

function AccountSetupFailureScreen() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const choseToRestoreAccount = useSelector(choseToRestoreAccountSelector)
  const [retrying, setRetrying] = useState(false)

  // getOrCreateAccount returns the account if it was already created, so retrying is safe.
  const onPressRetry = () => {
    if (choseToRestoreAccount) {
      // The restored wallet is already stored: finish the restore (WalletRestored) once the
      // account is initialized. On failure the saga brings the user back here.
      setRetrying(true)
      dispatch(initializeAccount({ finishRestore: true }))
      return
    }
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
          showLoading={retrying}
          disabled={retrying}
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
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
  secondary: {
    marginTop: Spacing.Smallest8,
  },
})

export default AccountSetupFailureScreen
