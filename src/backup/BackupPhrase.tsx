import Clipboard from '@react-native-clipboard/clipboard'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { PostHogMaskView } from 'posthog-react-native'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { backupCompletedSelector } from 'src/account/selectors'
import { hideAlert, showError } from 'src/alert/actions'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import BackupHowToSheet from 'src/backup/BackupHowToSheet'
import BackupPhraseContainer, {
  BackupPhraseContainerMode,
  BackupPhraseType,
} from 'src/backup/BackupPhraseContainer'
import CancelConfirm from 'src/backup/CancelConfirm'
import { getStoredMnemonic, onGetMnemonicFail } from 'src/backup/utils'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import CancelButton from 'src/components/CancelButton'
import CustomHeader from 'src/components/header/CustomHeader'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import { showToast } from 'src/components/showToast'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Touchable from 'src/components/Touchable'
import CopyIcon from 'src/icons/actions/CopyIcon'
import CheckBox from 'src/icons/ui/CheckBox'
import { noHeader } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { vibrateInformative } from 'src/styles/hapticFeedback'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { useResumedFromBackground } from 'src/utils/useResumedFromBackground'
import { currentAccountSelector } from 'src/web3/selectors'

const TAG = 'backup/BackupPhrase'

type Props = NativeStackScreenProps<StackParamList, Screens.BackupPhrase>

function BackupPhrase({ route }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const account = useSelector(currentAccountSelector)
  const backupCompleted = useSelector(backupCompletedSelector)
  const [mnemonic, setMnemonic] = useState('')
  const [isConfirmChecked, setIsConfirmChecked] = useState(false)
  const howToRef = useRef<BottomSheetModalRefType>(null)
  const resumed = useResumedFromBackground()

  const isAccountRemoval = route.params?.isAccountRemoval ?? false
  const origin = route.params?.origin
  const revokePhone = route.params?.revokePhone
  const showSaveFlow = isAccountRemoval || !backupCompleted

  useEffect(() => {
    let cancelled = false
    void getStoredMnemonic(account)
      .then((stored) => {
        if (cancelled) return
        if (stored) {
          setMnemonic(stored)
        } else {
          onGetMnemonicFail((error) => dispatch(showError(error)), 'BackupPhrase')
        }
      })
      .catch(() => {
        if (!cancelled) {
          onGetMnemonicFail((error) => dispatch(showError(error)), 'BackupPhrase')
        }
      })
    return () => {
      cancelled = true
      dispatch(hideAlert())
    }
  }, [])

  const onPressContinue = () => {
    AppAnalytics.track(OnboardingEvents.backup_continue)
    navigate(Screens.BackupQuiz, { isAccountRemoval, origin, revokePhone })
  }

  const onPressCopy = () => {
    if (!mnemonic) return
    Clipboard.setString(mnemonic)
    showToast({ message: t('copied') })
    vibrateInformative()
  }

  const onPressCancelRemoval = () => navigate(Screens.SecuritySubmenu)

  return (
    <SafeAreaView style={styles.container}>
      <CustomHeader
        style={{ paddingHorizontal: variables.contentPadding }}
        left={
          isAccountRemoval ? (
            <CancelButton onCancel={onPressCancelRemoval} style={styles.cancelButton} />
          ) : (
            <CancelConfirm screen={TAG} origin={origin} />
          )
        }
      />
      <ScrollView contentContainerStyle={styles.scrollContainer}>
        {resumed && showSaveFlow && (
          <InLineNotification
            variant={NotificationVariant.Info}
            title={isAccountRemoval ? t('walletRemoval.resumed.title') : undefined}
            description={
              isAccountRemoval ? t('walletRemoval.resumed.body') : t('backupFlow.write.resumed')
            }
            testID="BackupPhrase/Resumed"
          />
        )}
        {showSaveFlow && <StepProgress step={2} totalSteps={isAccountRemoval ? 4 : 3} />}
        <Text style={styles.title}>
          {isAccountRemoval ? t('walletRemoval.compare.title') : t('backupFlow.write.title')}
        </Text>
        <Text style={styles.subtitle}>
          {isAccountRemoval ? t('walletRemoval.compare.subtitle') : t('backupFlow.write.subtitle')}
        </Text>
        {/* The phrase is rendered as Text, so session replay needs an explicit mask. */}
        <PostHogMaskView>
          <BackupPhraseContainer
            value={mnemonic}
            mode={BackupPhraseContainerMode.READONLY}
            type={BackupPhraseType.BACKUP_KEY}
            includeHeader={false}
          />
        </PostHogMaskView>
        {!isAccountRemoval && (
          <View style={styles.linksRow}>
            <Touchable borderless onPress={onPressCopy} testID="BackupPhrase/Copy">
              <View style={styles.link}>
                <CopyIcon color={Colors.primary} size={20} />
                <Text style={styles.linkText}>{t('copy')}</Text>
              </View>
            </Touchable>
            <Touchable
              borderless
              onPress={() => {
                AppAnalytics.track(OnboardingEvents.backup_more_info)
                howToRef.current?.snapToIndex(0)
              }}
              testID="BackupPhrase/HowToSave"
            >
              <View style={styles.link}>
                <Text style={styles.linkText}>{t('backupFlow.howToSave')}</Text>
              </View>
            </Touchable>
          </View>
        )}
      </ScrollView>
      {showSaveFlow && (
        <StickyCtaBottom>
          {isAccountRemoval ? (
            <>
              <Button
                onPress={onPressContinue}
                disabled={!mnemonic}
                text={t('walletRemoval.compare.cta')}
                size={BtnSizes.FULL}
                type={BtnTypes.PRIMARY}
                testID="backupKeyContinue"
              />
              <Button
                onPress={onPressCancelRemoval}
                text={t('cancel')}
                size={BtnSizes.FULL}
                type={BtnTypes.TERTIARY}
                testID="BackupPhrase/CancelRemoval"
              />
            </>
          ) : (
            <>
              <Touchable
                onPress={() => setIsConfirmChecked(!isConfirmChecked)}
                testID="backupKeySavedSwitch"
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isConfirmChecked }}
              >
                <View style={styles.checkRow}>
                  <CheckBox
                    checked={isConfirmChecked}
                    checkedColor={Colors.primary}
                    testID="BackupPhrase/CheckBox"
                  />
                  <Text style={styles.checkLabel}>{t('savedConfirmation')}</Text>
                </View>
              </Touchable>
              {!isConfirmChecked && (
                <Text style={styles.checkHint}>{t('backupFlow.write.checkHint')}</Text>
              )}
              <Button
                disabled={!isConfirmChecked || !mnemonic}
                onPress={onPressContinue}
                text={t('continue')}
                size={BtnSizes.FULL}
                type={BtnTypes.PRIMARY}
                testID="backupKeyContinue"
              />
            </>
          )}
        </StickyCtaBottom>
      )}
      <BackupHowToSheet forwardedRef={howToRef} />
    </SafeAreaView>
  )
}

export const navOptionsForBackupPhrase = {
  ...noHeader,
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'space-between',
    backgroundColor: Colors.white,
  },
  scrollContainer: {
    flexGrow: 1,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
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
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 44,
  },
  checkLabel: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    flex: 1,
  },
  checkHint: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  cancelButton: {
    color: Colors.gray4,
  },
})

export default BackupPhrase
