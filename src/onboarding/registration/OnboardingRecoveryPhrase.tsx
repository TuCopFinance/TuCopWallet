import Clipboard from '@react-native-clipboard/clipboard'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { recoveryPhraseInOnboardingCompleted } from 'src/account/actions'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import BackupPhraseContainer, {
  BackupPhraseContainerMode,
  BackupPhraseType,
} from 'src/backup/BackupPhraseContainer'
import { useAccountKey } from 'src/backup/utils'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InfoPointRow from 'src/components/InfoPointRow'
import { showToast } from 'src/components/showToast'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Touchable from 'src/components/Touchable'
import CopyIcon from 'src/icons/actions/CopyIcon'
import Lock from 'src/icons/auth/Lock'
import Clipboard24 from 'src/icons/ui/Clipboard'
import { HeaderTitleWithSubtitle, nuxNavigationOptionsOnboarding } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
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
import { useStackHeaderHeight } from 'src/navigator/StackHeader'

type Props = NativeStackScreenProps<StackParamList, Screens.OnboardingRecoveryPhrase>

function OnboardingRecoveryPhrase({ navigation, route }: Props) {
  const onboardingProps = useSelector(onboardingPropsSelector)
  const isCabOnboarding = route.params?.origin === 'cabOnboarding'
  const registrationStep = isCabOnboarding
    ? null
    : getRegistrationStep(Screens.OnboardingRecoveryPhrase, onboardingProps)
  const accountKey = useAccountKey()
  const helpSheetRef = useRef<BottomSheetModalRefType>(null)
  const copySheetRef = useRef<BottomSheetModalRefType>(null)
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const headerHeight = useStackHeaderHeight()

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => <HeaderTitleWithSubtitle title={t('createWallet.headerV5')} />,
    })
  }, [navigation, t])

  const onPressHelp = () => {
    AppAnalytics.track(OnboardingEvents.protect_wallet_help)
    helpSheetRef.current?.snapToIndex(0)
  }
  const onPressDismissHelp = () => {
    AppAnalytics.track(OnboardingEvents.protect_wallet_help_dismiss)
    helpSheetRef.current?.close()
  }
  const onPressCopy = () => {
    copySheetRef.current?.snapToIndex(0)
  }
  const onPressWriteInstead = () => {
    copySheetRef.current?.close()
  }
  const onPressCopyAnyway = () => {
    AppAnalytics.track(OnboardingEvents.protect_wallet_copy_phrase)
    Clipboard.setString(accountKey ?? '')
    showToast({ message: t('recoveryPhrase.mnemonicCopied') })
    copySheetRef.current?.close()
  }

  const finishPhraseStep = () => {
    dispatch(recoveryPhraseInOnboardingCompleted())
    goToNextOnboardingScreen({ firstScreenInCurrentStep: Screens.ProtectWallet, onboardingProps })
  }

  const onPressWrittenDown = () => {
    AppAnalytics.track(OnboardingEvents.protect_wallet_complete)
    if (isCabOnboarding) {
      finishPhraseStep()
      return
    }
    navigate(Screens.BackupQuiz, { origin: 'onboarding' })
  }

  const onPressLater = () => {
    AppAnalytics.track(OnboardingEvents.protect_wallet_later)
    finishPhraseStep()
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={[styles.contentContainer, { paddingTop: headerHeight }]}>
        {registrationStep && (
          <StepProgress step={registrationStep.step} totalSteps={registrationStep.totalSteps} />
        )}
        <Text style={styles.title}>{t('recoveryPhrase.v5.title')}</Text>
        <Text style={styles.body}>{t('recoveryPhrase.v5.body')}</Text>
        <BackupPhraseContainer
          value={accountKey}
          mode={BackupPhraseContainerMode.READONLY}
          type={BackupPhraseType.BACKUP_KEY}
          includeHeader={false}
        />
        <View style={styles.linksRow}>
          <Touchable borderless onPress={onPressCopy} testID="protectWalletCopy">
            <View style={styles.link}>
              <CopyIcon color={Colors.primary} size={20} />
              <Text style={styles.linkText}>{t('copy')}</Text>
            </View>
          </Touchable>
          <Touchable borderless onPress={onPressHelp} testID="helpButton">
            <View style={styles.link}>
              <Text style={styles.linkText}>{t('recoveryPhrase.v5.howToSave')}</Text>
            </View>
          </Touchable>
        </View>
      </ScrollView>
      <StickyCtaBottom>
        <Button
          onPress={onPressWrittenDown}
          text={t('recoveryPhrase.v5.writtenDown')}
          size={BtnSizes.FULL}
          type={BtnTypes.PRIMARY}
          testID="protectWalletBottomSheetContinue"
        />
        {!isCabOnboarding && (
          <Button
            onPress={onPressLater}
            text={t('protectWallet.v5.later')}
            size={BtnSizes.FULL}
            type={BtnTypes.TERTIARY}
            testID="OnboardingRecoveryPhrase/Later"
          />
        )}
      </StickyCtaBottom>

      <BottomSheet
        forwardedRef={helpSheetRef}
        title={t('recoveryPhrase.v5.sheetTitle')}
        testId="OnboardingRecoveryPhraseBottomSheet"
      >
        <View style={styles.sheetRows}>
          <InfoPointRow
            icon={<Clipboard24 />}
            title={t('recoveryPhrase.v5.sheetPaperTitle')}
            body={t('recoveryPhrase.v5.sheetPaperBody')}
          />
          <InfoPointRow
            icon={<Lock color={Colors.primary} />}
            title={t('recoveryPhrase.v5.sheetPlaceTitle')}
            body={t('recoveryPhrase.v5.sheetPlaceBody')}
          />
        </View>
        <Button
          onPress={onPressDismissHelp}
          text={t('common.gotItV5')}
          size={BtnSizes.FULL}
          type={BtnTypes.SECONDARY}
          testID="ProtectWalletBottomSheetContinue"
        />
      </BottomSheet>

      <BottomSheet
        forwardedRef={copySheetRef}
        title={t('recoveryPhrase.v5.copyTitle')}
        description={t('recoveryPhrase.v5.copyBody')}
        testId="OnboardingRecoveryPhraseCopySheet"
      >
        <View style={styles.sheetButtons}>
          <Button
            onPress={onPressWriteInstead}
            text={t('recoveryPhrase.v5.writeInstead')}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            testID="OnboardingRecoveryPhraseCopySheet/WriteInstead"
          />
          <Button
            onPress={onPressCopyAnyway}
            text={t('recoveryPhrase.v5.copyAnyway')}
            size={BtnSizes.FULL}
            type={BtnTypes.SECONDARY}
            testID="OnboardingRecoveryPhraseCopySheet/CopyAnyway"
          />
        </View>
      </BottomSheet>
    </SafeAreaView>
  )
}

OnboardingRecoveryPhrase.navOptions = nuxNavigationOptionsOnboarding

export default OnboardingRecoveryPhrase

const styles = StyleSheet.create({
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
  linksRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
    minHeight: 44,
  },
  linkText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  sheetRows: {
    gap: Spacing.Thick24,
    marginVertical: Spacing.Thick24,
  },
  sheetButtons: {
    gap: Spacing.Smallest8,
    marginTop: Spacing.Thick24,
  },
})
