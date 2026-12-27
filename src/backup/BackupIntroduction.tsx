import Clipboard from '@react-native-clipboard/clipboard'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { PostHogMaskView } from 'posthog-react-native'
import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { backupCompletedSelector } from 'src/account/selectors'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import BackupHowToSheet from 'src/backup/BackupHowToSheet'
import BackupPhraseContainer, {
  BackupPhraseContainerMode,
  BackupPhraseType,
} from 'src/backup/BackupPhraseContainer'
import { useAccountKey } from 'src/backup/utils'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InfoPointRow from 'src/components/InfoPointRow'
import { showToast } from 'src/components/showToast'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Touchable from 'src/components/Touchable'
import CopyIcon from 'src/icons/actions/CopyIcon'
import HiddenEyeIcon from 'src/icons/auth/HiddenEyeIcon'
import Lock from 'src/icons/auth/Lock'
import Phone from 'src/icons/auth/Phone'
import Clipboard24 from 'src/icons/ui/Clipboard'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { BackupOrigin, StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { vibrateInformative } from 'src/styles/hapticFeedback'
import { Spacing } from 'src/styles/styles'

type Props = NativeStackScreenProps<StackParamList, Screens.BackupIntroduction>

/**
 * Entry to the recovery phrase from Ajustes, the Inicio card or keyless backup. With the backup
 * done it shows a privacy check and then the words; otherwise it explains the phrase and starts
 * the save flow.
 */
function BackupIntroduction({ route }: Props) {
  const backupCompleted = useSelector(backupCompletedSelector)
  const origin = route.params?.origin

  return (
    <View style={styles.container}>
      {backupCompleted ? <AccountKeyPostSetup /> : <AccountKeyIntro origin={origin} />}
    </View>
  )
}

function AccountKeyIntro({ origin }: { origin?: BackupOrigin }) {
  const { t } = useTranslation()

  const onPressStart = () => {
    AppAnalytics.track(OnboardingEvents.backup_start)
    navigate(Screens.BackupPhrase, { origin })
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <StepProgress step={1} totalSteps={3} />
        <Text style={styles.title}>{t('backupFlow.intro.title')}</Text>
        <View style={styles.rows}>
          <InfoPointRow
            icon={<Clipboard24 color={Colors.primary} size={20} />}
            title={t('backupFlow.intro.paper.title')}
            body={t('backupFlow.intro.paper.body')}
          />
          <InfoPointRow
            icon={<Phone color={Colors.primary} size={20} />}
            title={t('backupFlow.intro.recover.title')}
            body={t('backupFlow.intro.recover.body')}
          />
          <InfoPointRow
            icon={<Lock color={Colors.primary} />}
            title={t('backupFlow.intro.neverAsk.title')}
            body={t('backupFlow.intro.neverAsk.body')}
          />
        </View>
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('backupFlow.intro.cta')}
          onPress={onPressStart}
          size={BtnSizes.FULL}
          type={BtnTypes.PRIMARY}
          testID="SetUpAccountKey"
        />
        <Button
          text={t('backupFlow.intro.later')}
          onPress={navigateBack}
          size={BtnSizes.FULL}
          type={BtnTypes.TERTIARY}
          testID="BackupIntroduction/Later"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

function AccountKeyPostSetup() {
  const { t } = useTranslation()
  const [showWords, setShowWords] = useState(false)

  if (!showWords) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['bottom']}>
        <ScrollView contentContainerStyle={styles.content} testID="BackupIntroduction/Privacy">
          <Text style={styles.title}>{t('backupFlow.privacy.title')}</Text>
          <Text style={styles.subtitle}>{t('backupFlow.privacy.subtitle')}</Text>
          <View style={styles.rows}>
            <InfoPointRow
              icon={<HiddenEyeIcon color={Colors.primary} size={20} />}
              title={t('backupFlow.privacy.noOneLooks.title')}
              body={t('backupFlow.privacy.noOneLooks.body')}
            />
            <InfoPointRow
              icon={<Lock color={Colors.primary} />}
              title={t('backupFlow.privacy.neverAsk.title')}
              body={t('backupFlow.privacy.neverAsk.body')}
            />
          </View>
        </ScrollView>
        <StickyCtaBottom>
          <Button
            text={t('backupFlow.privacy.show')}
            onPress={() => setShowWords(true)}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            testID="BackupIntroduction/Show"
          />
          <Button
            text={t('cancel')}
            onPress={navigateBack}
            size={BtnSizes.FULL}
            type={BtnTypes.TERTIARY}
            testID="BackupIntroduction/Cancel"
          />
        </StickyCtaBottom>
      </SafeAreaView>
    )
  }

  return <AccountKeyWords />
}

function AccountKeyWords() {
  const accountKey = useAccountKey()
  const { t } = useTranslation()
  const howToRef = useRef<BottomSheetModalRefType>(null)

  const onPressCopy = () => {
    if (!accountKey) return
    Clipboard.setString(accountKey)
    showToast({ message: t('copied') })
    vibrateInformative()
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View testID="RecoveryPhraseContainer" style={styles.words}>
          <Text style={styles.title}>{t('recoveryPhrase.title')}</Text>
          <Text style={styles.subtitle}>{t('backupFlow.view.subtitle')}</Text>
          {/* The phrase is rendered as Text, so session replay needs an explicit mask. */}
          <PostHogMaskView>
            <BackupPhraseContainer
              value={accountKey}
              mode={BackupPhraseContainerMode.READONLY}
              type={BackupPhraseType.BACKUP_KEY}
              includeHeader={false}
            />
          </PostHogMaskView>
          <View style={styles.linksRow}>
            <Touchable borderless onPress={onPressCopy} testID="BackupPhrase/Copy">
              <View style={styles.link}>
                <CopyIcon color={Colors.primary} size={20} />
                <Text style={styles.linkText}>{t('copy')}</Text>
              </View>
            </Touchable>
            <Touchable
              borderless
              onPress={() => howToRef.current?.snapToIndex(0)}
              testID="BackupIntroduction/HowToSave"
            >
              <View style={styles.link}>
                <Text style={styles.linkText}>{t('backupFlow.howToSave')}</Text>
              </View>
            </Touchable>
          </View>
          <Text style={styles.hint}>{t('backupFlow.clipboardHint')}</Text>
        </View>
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('done')}
          onPress={navigateBack}
          size={BtnSizes.FULL}
          type={BtnTypes.PRIMARY}
          testID="BackupIntroduction/Done"
        />
      </StickyCtaBottom>
      <BackupHowToSheet forwardedRef={howToRef} />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  words: {
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  rows: {
    gap: Spacing.Smallest8,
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
  hint: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
})

export default BackupIntroduction
