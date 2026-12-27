import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { startStoreWipeRecovery } from 'src/account/actions'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { noHeaderGestureDisabled } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { firstOnboardingScreen } from 'src/onboarding/steps'
import { requestPincodeInput } from 'src/pincode/authentication'
import { setNextPinPrompt } from 'src/pincode/pinPrompt'
import { useDispatch } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'
import { getKeychainAccounts } from 'src/web3/contracts'

const TAG = 'StoreWipeRecoveryScreen'

function StoreWipeRecoveryScreen() {
  const { t } = useTranslation()
  const dispatch = useDispatch()

  const onPressGoToOnboarding = async () => {
    try {
      const accounts = await getKeychainAccounts()
      const account = accounts.getAccounts()[0]
      setNextPinPrompt({
        title: t('pincodeEnter.confirmTitleV5'),
        subtitle: t('pincodeEnter.reason.restore'),
      })
      await requestPincodeInput(true, false, account)
      dispatch(startStoreWipeRecovery(account))
      // The PIN was just verified, so recovery goes straight to the phrase.
      navigate(
        firstOnboardingScreen({
          recoveringFromStoreWipe: true,
          choseToRestoreAccount: true,
        })
      )
    } catch (error) {
      Logger.error(`${TAG}@goToOnboarding`, 'PIN error', error)
    } finally {
      setNextPinPrompt(null)
    }
  }

  const onPressHelp = () => {
    navigate(Screens.SupportContact)
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <StateCard
          variant="info"
          title={t('storeRecoveryV5.title')}
          subtitle={t('storeRecoveryV5.body')}
          testID="StoreWipeRecovery"
        />
      </ScrollView>
      <StickyCtaBottom showDivider={false}>
        <Button
          text={t('storeRecoveryV5.cta')}
          onPress={onPressGoToOnboarding}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="StoreWipeRecovery/Restore"
        />
        <Button
          text={t('help')}
          onPress={onPressHelp}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.secondary}
          testID="StoreWipeRecovery/Help"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

StoreWipeRecoveryScreen.navOptions = noHeaderGestureDisabled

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

export default StoreWipeRecoveryScreen
