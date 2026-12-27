import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Keyboard, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { cancelCreateOrRestoreAccount } from 'src/account/actions'
import { accountToRecoverSelector, recoveringFromStoreWipeSelector } from 'src/account/selectors'
import { hideAlert } from 'src/alert/actions'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import {
  countMnemonicWords,
  formatBackupPhraseOnEdit,
  getStoredMnemonic,
  isValidBackupPhrase,
} from 'src/backup/utils'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import KeyboardAwareScrollView from 'src/components/KeyboardAwareScrollView'
import KeyboardSpacer from 'src/components/KeyboardSpacer'
import RecoveryPhraseInput, { RecoveryPhraseInputStatus } from 'src/components/RecoveryPhraseInput'
import StepProgress from 'src/components/StepProgress'
import { importPhraseCheck } from 'src/import/actions'
import { pendingImport } from 'src/import/pendingImport'
import { importStatusSelector } from 'src/import/selectors'
import { HeaderTitleWithSubtitle, nuxNavigationOptions } from 'src/navigator/Headers'
import { navigate, navigateClearingStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import TopBarTextButtonOnboarding from 'src/onboarding/TopBarTextButtonOnboarding'
import { getRegistrationStep, onboardingPropsSelector } from 'src/onboarding/steps'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { isAppConnected } from 'src/redux/selectors'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import Logger from 'src/utils/Logger'
import { normalizeMnemonic } from 'src/utils/account'
import useBackHandler from 'src/utils/useBackHandler'
import { ONBOARDING_FEATURES_ENABLED } from 'src/config'
import { ToggleableOnboardingFeatures } from 'src/onboarding/types'
import { useStackHeaderHeight } from 'src/navigator/StackHeader'

type Props = NativeStackScreenProps<StackParamList, Screens.ImportWallet>

/**
 * Component shown to users when they are onboarding to the application through the import / recover
 * wallet flow. Allows the user to input their mnemonic phrase to instantiate the account.
 */
function ImportWallet({ navigation, route }: Props) {
  const [backupPhrase, setBackupPhrase] = useState('')
  const [keyboardVisible, setKeyboardVisible] = useState(false)
  const headerHeight = useStackHeaderHeight()
  const insets = useSafeAreaInsets()
  const insetsStyle = {
    paddingBottom: Math.max(0, 40 - insets.bottom),
  }

  const importStatus = useSelector(importStatusSelector)
  const isImportingWallet = importStatus === 'checking' || importStatus === 'restoring'
  // Set when the phrase is handed to the next step, so unmounting keeps it.
  const movingForward = useRef(false)
  const appConnected = useSelector(isAppConnected)
  const isRecoveringFromStoreWipe = useSelector(recoveringFromStoreWipeSelector)
  const accountToRecoverFromStoreWipe = useSelector(accountToRecoverSelector)
  const onboardingProps = useSelector(onboardingPropsSelector)
  const registrationStep = getRegistrationStep(Screens.ImportWallet, onboardingProps)
  const cloudAccountBackupEnabled =
    ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.CloudBackup]

  const dispatch = useDispatch()
  const { t } = useTranslation()

  async function autocompleteSavedMnemonic() {
    if (!accountToRecoverFromStoreWipe) {
      return
    }
    const mnemonic = await getStoredMnemonic(accountToRecoverFromStoreWipe)
    if (mnemonic) {
      // Same wallet as the one kept on this phone: restore it without a balance lookup.
      pendingImport.set(normalizeMnemonic(mnemonic))
      movingForward.current = true
      navigation.replace(Screens.ImportWalletProgress, { phase: 'restoring' })
    }
  }

  const handleNavigateBack = () => {
    pendingImport.clear()
    if (cloudAccountBackupEnabled) {
      navigate(Screens.ImportSelect)
    } else {
      dispatch(cancelCreateOrRestoreAccount())
      navigateClearingStack(Screens.Welcome)
    }
    AppAnalytics.track(OnboardingEvents.restore_account_cancel)
  }

  useBackHandler(() => {
    const { routes } = navigation.getState()
    if (routes.length === 1) {
      // this screen is the only one on the stack from an app restart, let android back button handle the action
      return false
    }

    handleNavigateBack()
    return true
  }, [navigation])

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => <HeaderTitleWithSubtitle title={t('importExistingKey.header')} />,
      headerLeft: () => (
        <TopBarTextButtonOnboarding title={t('cancel')} onPress={handleNavigateBack} />
      ),
      headerStyle: {
        backgroundColor: 'transparent',
      },
    })
  }, [navigation])

  useEffect(() => {
    AppAnalytics.track(OnboardingEvents.wallet_import_start)
    navigation.addListener('focus', checkCleanBackupPhrase)

    if (isRecoveringFromStoreWipe) {
      autocompleteSavedMnemonic().catch((error) =>
        Logger.error(
          'ImportWallet',
          'Error while trying to recover account from store wipe:',
          error
        )
      )
    }

    return () => {
      navigation.removeListener('focus', checkCleanBackupPhrase)
      if (!movingForward.current) {
        pendingImport.clear()
      }
    }
  }, [])

  const checkCleanBackupPhrase = () => {
    if (route.params?.clean) {
      setBackupPhrase('')
      navigation.setParams({ clean: false })
    }
  }

  const formatAndSetBackupPhrase = (input: string) => {
    // Hide the alert banner if one is displayed.
    dispatch(hideAlert())

    const updatedPhrase = formatBackupPhraseOnEdit(input)

    const currentWordCount = countMnemonicWords(backupPhrase)
    const updatedWordCount = countMnemonicWords(updatedPhrase)
    if (updatedWordCount !== currentWordCount) {
      AppAnalytics.track(OnboardingEvents.wallet_import_phrase_updated, {
        wordCount: updatedWordCount,
        wordCountChange: updatedWordCount - currentWordCount,
      })
    }

    setBackupPhrase(updatedPhrase)
  }

  const onToggleKeyboard = (visible: boolean) => {
    setKeyboardVisible(visible)
  }

  const onPressRestore = () => {
    Keyboard.dismiss()
    dispatch(hideAlert())

    const formattedPhrase = normalizeMnemonic(backupPhrase)
    setBackupPhrase(formattedPhrase)

    AppAnalytics.track(OnboardingEvents.wallet_import_submit, {
      useEmptyWallet: false,
      recoveryPhraseWordCount: countMnemonicWords(formattedPhrase),
    })
    // The phrase stays in memory only; the next screen looks up its wallet.
    pendingImport.set(formattedPhrase)
    dispatch(importPhraseCheck())
    navigate(Screens.ImportWalletProgress, { phase: 'checking' })
  }

  const shouldShowClipboard = (clipboardContent: string): boolean => {
    return isValidBackupPhrase(clipboardContent)
  }

  let codeStatus = RecoveryPhraseInputStatus.Inputting
  if (isImportingWallet) {
    codeStatus = RecoveryPhraseInputStatus.Processing
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <KeyboardAwareScrollView
        style={headerHeight ? { marginTop: headerHeight } : undefined}
        contentContainerStyle={[
          styles.scrollContainer,
          !keyboardVisible && insets && { marginBottom: insets.bottom },
        ]}
        keyboardShouldPersistTaps={'always'}
        testID="ImportWalletKeyboardAwareScrollView"
      >
        {registrationStep ? (
          <StepProgress step={registrationStep.step} totalSteps={registrationStep.totalSteps} />
        ) : null}
        <Text style={styles.title}>{t('importExistingKey.title')}</Text>
        <RecoveryPhraseInput
          status={codeStatus}
          inputValue={backupPhrase}
          inputPlaceholder={t('importExistingKey.keyPlaceholder')}
          onInputChange={formatAndSetBackupPhrase}
          shouldShowClipboard={shouldShowClipboard}
        />
        <Text style={styles.description}>{t('importExistingKey.descriptionV1_90')}</Text>
        <KeyboardSpacer />
      </KeyboardAwareScrollView>
      <View style={[styles.buttonContainer, !keyboardVisible && insets && insetsStyle]}>
        <Button
          testID="ImportWalletButton"
          onPress={onPressRestore}
          text={t('restore')}
          size={BtnSizes.FULL}
          type={BtnTypes.PRIMARY}
          disabled={isImportingWallet || !isValidBackupPhrase(backupPhrase) || !appConnected}
        />
      </View>
      <KeyboardSpacer onToggle={onToggleKeyboard} />
    </SafeAreaView>
  )
}

ImportWallet.navigationOptions = {
  ...nuxNavigationOptions,
  // Prevent swipe back on iOS, users have to explicitly press cancel
  gestureEnabled: false,
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContainer: {
    paddingVertical: Spacing.Regular16,
    paddingHorizontal: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
    paddingBottom: Spacing.Thick24,
  },
  description: {
    paddingTop: Spacing.Thick24,
    paddingBottom: Spacing.Thick24,
    ...typeScale.bodySmall,
  },
  buttonContainer: { padding: variables.contentPadding },
})

export default ImportWallet
