import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import * as Keychain from 'react-native-keychain'
import { SafeAreaView } from 'react-native-safe-area-context'
import { setPincodeSuccess } from 'src/account/actions'
import { PincodeType } from 'src/account/reducer'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import { supportedBiometryTypeSelector } from 'src/app/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Face from 'src/icons/biometry/Face'
import FaceID from 'src/icons/biometry/FaceID'
import Fingerprint from 'src/icons/biometry/Fingerprint'
import { Iris } from 'src/icons/biometry/Iris'
import TouchID from 'src/icons/biometry/TouchID'
import { HeaderTitleWithSubtitle, nuxNavigationOptionsOnboarding } from 'src/navigator/Headers'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import {
  getRegistrationStep,
  goToNextOnboardingScreen,
  onboardingPropsSelector,
} from 'src/onboarding/steps'
import { setPincodeWithBiometry } from 'src/pincode/authentication'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { isUserCancelledError } from 'src/storage/keychain'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'
import { ensureError } from 'src/utils/ensureError'
import { settingsPath } from 'src/utils/settingsPath'
import { useStackHeaderHeight } from 'src/navigator/StackHeader'

const TAG = 'EnableBiometry'

type Props = NativeStackScreenProps<StackParamList, Screens.EnableBiometry>

const biometryIconMap: { [key in Keychain.BIOMETRY_TYPE]: JSX.Element } = {
  [Keychain.BIOMETRY_TYPE.FACE_ID]: <FaceID />,
  [Keychain.BIOMETRY_TYPE.TOUCH_ID]: <TouchID />,
  [Keychain.BIOMETRY_TYPE.FINGERPRINT]: <Fingerprint />,
  [Keychain.BIOMETRY_TYPE.FACE]: <Face />,
  [Keychain.BIOMETRY_TYPE.IRIS]: <Iris />,
  [Keychain.BIOMETRY_TYPE.OPTIC_ID]: <Iris />,
}

// Copy suffix for enableBiometry.v5.name.* and enableBiometry.v5.cta.*
const biometryCopyKey: { [key in Keychain.BIOMETRY_TYPE]: string } = {
  [Keychain.BIOMETRY_TYPE.FACE_ID]: 'FaceID',
  [Keychain.BIOMETRY_TYPE.TOUCH_ID]: 'TouchID',
  [Keychain.BIOMETRY_TYPE.FINGERPRINT]: 'Fingerprint',
  [Keychain.BIOMETRY_TYPE.FACE]: 'Face',
  [Keychain.BIOMETRY_TYPE.IRIS]: 'Iris',
  [Keychain.BIOMETRY_TYPE.OPTIC_ID]: 'Iris',
}

export default function EnableBiometry({ navigation }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const [biometryError, setBiometryError] = useState(false)
  const headerHeight = useStackHeaderHeight()

  // This screen would not be displayed if supportedBiometryType were null
  const supportedBiometryType = useSelector(supportedBiometryTypeSelector)
  const onboardingProps = useSelector(onboardingPropsSelector)

  const registrationStep = getRegistrationStep(Screens.EnableBiometry, onboardingProps)
  const copyKey = biometryCopyKey[supportedBiometryType ?? Keychain.BIOMETRY_TYPE.FINGERPRINT]
  const name = t(`enableBiometry.v5.name.${copyKey}`)
  const headerTitle = onboardingProps.choseToRestoreAccount
    ? t('importExistingKey.v5.header')
    : t('createWallet.headerV5')

  useEffect(() => {
    AppAnalytics.track(OnboardingEvents.biometry_opt_in_start)
  }, [])

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => <HeaderTitleWithSubtitle title={headerTitle} />,
    })
  }, [navigation, headerTitle])

  const handleNavigateToNextScreen = () => {
    goToNextOnboardingScreen({
      firstScreenInCurrentStep: Screens.EnableBiometry,
      onboardingProps,
    })
  }

  const onPressSkip = () => {
    AppAnalytics.track(OnboardingEvents.biometry_opt_in_cancel)
    handleNavigateToNextScreen()
  }

  const onPressUseBiometry = async () => {
    try {
      AppAnalytics.track(OnboardingEvents.biometry_opt_in_approve)
      await setPincodeWithBiometry()
      dispatch(setPincodeSuccess(PincodeType.PhoneAuth))
      AppAnalytics.track(OnboardingEvents.biometry_opt_in_complete)
      handleNavigateToNextScreen()
    } catch (err) {
      const error = ensureError(err)
      AppAnalytics.track(OnboardingEvents.biometry_opt_in_error)
      setBiometryError(true)
      if (!isUserCancelledError(error)) {
        Logger.error(TAG, 'Error enabling biometry', error)
      }
    }
  }

  return (
    <SafeAreaView style={[styles.container, { paddingTop: headerHeight }]} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        {registrationStep && (
          <StepProgress step={registrationStep.step} totalSteps={registrationStep.totalSteps} />
        )}
        <View style={styles.hero}>
          {supportedBiometryType && (
            <View style={styles.heroCircle} testID="EnableBiometry/Icon">
              {biometryIconMap[supportedBiometryType]}
            </View>
          )}
          <Text style={styles.title}>{t('enableBiometry.v5.title', { name })}</Text>
          <Text style={styles.body}>{t('enableBiometry.v5.body', { name })}</Text>
        </View>
      </ScrollView>
      <StickyCtaBottom showDivider={false}>
        {biometryError && (
          <InLineNotification
            variant={NotificationVariant.Error}
            title={t('enableBiometry.v5.errorTitle', { name })}
            description={t('enableBiometry.v5.errorBody', settingsPath(t))}
            style={styles.error}
            testID="EnableBiometry/Error"
          />
        )}
        <View style={styles.buttons}>
          <Button
            onPress={onPressUseBiometry}
            text={biometryError ? t('common.retry') : t(`enableBiometry.v5.cta.${copyKey}`)}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            testID="EnableBiometryButton"
          />
          <Button
            onPress={onPressSkip}
            text={
              biometryError ? t('enableBiometry.v5.continueWithPin') : t('enableBiometry.v5.notNow')
            }
            size={BtnSizes.FULL}
            type={biometryError ? BtnTypes.SECONDARY : BtnTypes.TERTIARY}
            testID="EnableBiometrySkip"
          />
        </View>
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

EnableBiometry.navigationOptions = nuxNavigationOptionsOnboarding

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
  hero: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
  heroCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
    textAlign: 'center',
  },
  body: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    textAlign: 'center',
  },
  error: {
    marginBottom: Spacing.Regular16,
  },
  buttons: {
    gap: Spacing.Smallest8,
  },
})
