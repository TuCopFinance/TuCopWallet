import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import {
  recoveryPhraseInOnboardingCompleted,
  recoveryPhraseInOnboardingStarted,
} from 'src/account/actions'
import { RecoveryPhraseInOnboardingStatus } from 'src/account/reducer'
import { recoveryPhraseInOnboardingStatusSelector } from 'src/account/selectors'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InfoPointRow from 'src/components/InfoPointRow'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import HiddenEyeIcon from 'src/icons/auth/HiddenEyeIcon'
import Lock from 'src/icons/auth/Lock'
import Clipboard from 'src/icons/ui/Clipboard'
import { HeaderTitleWithSubtitle, nuxNavigationOptionsOnboarding } from 'src/navigator/Headers'
import { ensurePincode, navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import {
  getRegistrationStep,
  goToNextOnboardingScreen,
  onboardingPropsSelector,
} from 'src/onboarding/steps'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'
import { walletAddressSelector } from 'src/web3/selectors'
import { useStackHeaderHeight } from 'src/navigator/StackHeader'

const TAG = 'ProtectWallet'

type Props = NativeStackScreenProps<StackParamList, Screens.ProtectWallet>

function ProtectWallet({ navigation }: Props) {
  const onboardingProps = useSelector(onboardingPropsSelector)
  const registrationStep = getRegistrationStep(Screens.ProtectWallet, onboardingProps)
  const address = useSelector(walletAddressSelector)
  const { t } = useTranslation()
  const headerHeight = useStackHeaderHeight()
  const dispatch = useDispatch()
  const recoveryPhraseInOnboardingStatus = useSelector(recoveryPhraseInOnboardingStatusSelector)
  // Captured once: the started dispatch below must not turn a fresh run into a resume.
  const isResume = useRef(
    recoveryPhraseInOnboardingStatus === RecoveryPhraseInOnboardingStatus.InProgress
  ).current

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => <HeaderTitleWithSubtitle title={t('createWallet.headerV5')} />,
      headerLeft: undefined,
    })
  }, [navigation, t])

  useEffect(() => {
    if (recoveryPhraseInOnboardingStatus === RecoveryPhraseInOnboardingStatus.NotStarted) {
      dispatch(recoveryPhraseInOnboardingStarted())
    }
  })

  const onPressRecoveryPhrase = () => {
    AppAnalytics.track(OnboardingEvents.protect_wallet_use_recovery)
    ensurePincode()
      .then((pinIsCorrect) => {
        if (pinIsCorrect) {
          navigate(Screens.OnboardingRecoveryPhrase)
        }
      })
      .catch((error) => {
        Logger.error(TAG, 'PIN ensure error', error)
      })
  }

  const onPressLater = () => {
    AppAnalytics.track(OnboardingEvents.protect_wallet_later)
    dispatch(recoveryPhraseInOnboardingCompleted())
    goToNextOnboardingScreen({ firstScreenInCurrentStep: Screens.ProtectWallet, onboardingProps })
  }

  if (!address) {
    return (
      <SafeAreaView style={styles.loadingContainer} edges={['bottom']}>
        <StateCard
          variant="loading"
          title={t('createWallet.creatingTitleV5')}
          subtitle={t('common.doNotCloseAppV5')}
          testID="ProtectWallet/Creating"
        />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={[styles.contentContainer, { paddingTop: headerHeight }]}>
        {registrationStep && (
          <StepProgress step={registrationStep.step} totalSteps={registrationStep.totalSteps} />
        )}
        <Text style={styles.title} testID="ProtectWallet/Title">
          {isResume ? t('protectWallet.v5.resumeTitle') : t('protectWallet.v5.title')}
        </Text>
        <Text style={styles.body}>
          {isResume ? t('protectWallet.v5.resumeBody') : t('protectWallet.v5.body')}
        </Text>
        <View style={styles.points}>
          <InfoPointRow
            icon={<Clipboard />}
            title={t('protectWallet.v5.paperTitle')}
            body={t('protectWallet.v5.paperBody')}
            testID="ProtectWallet/Paper"
          />
          <InfoPointRow
            icon={<HiddenEyeIcon color={Colors.primary} />}
            title={t('protectWallet.v5.privateTitle')}
            body={t('protectWallet.v5.privateBody')}
            testID="ProtectWallet/Private"
          />
          <InfoPointRow
            icon={<Lock color={Colors.primary} />}
            title={t('protectWallet.v5.neverAskTitle')}
            body={t('protectWallet.v5.neverAskBody')}
            testID="ProtectWallet/NeverAsk"
          />
        </View>
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('protectWallet.v5.seePhrase')}
          onPress={onPressRecoveryPhrase}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="ProtectWallet/SeePhrase"
        />
        <Button
          text={t('protectWallet.v5.later')}
          onPress={onPressLater}
          type={BtnTypes.TERTIARY}
          size={BtnSizes.FULL}
          testID="ProtectWallet/Later"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

ProtectWallet.navOptions = nuxNavigationOptionsOnboarding

export default ProtectWallet

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
  container: {
    flex: 1,
  },
  contentContainer: {
    flexGrow: 1,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
    marginTop: Spacing.Small12,
  },
  body: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  points: {
    gap: Spacing.Thick24,
    marginTop: Spacing.Regular16,
  },
})
