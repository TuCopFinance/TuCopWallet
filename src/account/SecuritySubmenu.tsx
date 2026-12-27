import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text } from 'react-native'
import * as Keychain from 'react-native-keychain'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { clearStoredAccount, setPincodeSuccess } from 'src/account/actions'
import { PincodeType } from 'src/account/reducer'
import {
  backupCompletedSelector,
  cloudBackupCompletedSelector,
  pincodeTypeSelector,
} from 'src/account/selectors'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SettingsEvents } from 'src/analytics/Events'
import { setAnalyticsEnabled, setRequirePinOnAppOpen } from 'src/app/actions'
import {
  analyticsEnabledSelector,
  getRequirePinOnAppOpen,
  phoneNumberVerifiedSelector,
  supportedBiometryTypeSelector,
} from 'src/app/selectors'
import BackButton from 'src/components/BackButton'
import Dialog from 'src/components/Dialog'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import StatusPill from 'src/components/StatusPill'
import {
  SettingsExpandedItem,
  SettingsItemCta,
  SettingsItemSwitch,
  SettingsItemTextValue,
} from 'src/components/SettingsItem'
import Toast from 'src/components/Toast'
import CustomHeader from 'src/components/header/CustomHeader'
import { ONBOARDING_FEATURES_ENABLED } from 'src/config'
import Lock from 'src/icons/auth/Lock'
import Face from 'src/icons/biometry/Face'
import FaceID from 'src/icons/biometry/FaceID'
import Fingerprint from 'src/icons/biometry/Fingerprint'
import Iris from 'src/icons/biometry/Iris'
import TouchID from 'src/icons/biometry/TouchID'
import LoadingSpinner from 'src/icons/loading/LoadingSpinner'
import {
  deleteKeylessBackupStatusSelector,
  showDeleteKeylessBackupErrorSelector,
} from 'src/keylessBackup/selectors'
import { deleteKeylessBackupStarted, hideDeleteKeylessBackupError } from 'src/keylessBackup/slice'
import { KeylessBackupDeleteStatus } from 'src/keylessBackup/types'
import { ensurePincode, navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { ToggleableOnboardingFeatures } from 'src/onboarding/types'
import {
  removeStoredPin,
  requestPincodeInput,
  setPincodeWithBiometry,
} from 'src/pincode/authentication'
import { useDispatch, useSelector } from 'src/redux/hooks'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { isBiometryNotEnrolledError, isUserCancelledError } from 'src/storage/keychain'
import { ensureError } from 'src/utils/ensureError'
import Logger from 'src/utils/Logger'
import { walletAddressSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.SecuritySubmenu>

type SecurityNotice =
  | 'pinNotChanged'
  | 'backupSkipped'
  | 'biometryOn'
  | 'biometryNotEnrolled'
  | 'biometryOff'
  | 'pinOnOpenOn'

const NOTICE_VARIANT: Record<SecurityNotice, NotificationVariant> = {
  pinNotChanged: NotificationVariant.Info,
  backupSkipped: NotificationVariant.Warning,
  biometryOn: NotificationVariant.Success,
  biometryNotEnrolled: NotificationVariant.Warning,
  biometryOff: NotificationVariant.Success,
  pinOnOpenOn: NotificationVariant.Success,
}

const FINGERPRINT_TYPES = ['Fingerprint', 'TouchID']

const SecuritySubmenu = ({ route, navigation }: Props) => {
  const { t } = useTranslation()
  const dispatch = useDispatch()

  const promptConfirmRemovalModal = route.params?.promptConfirmRemovalModal
  const routeNotice = route.params?.notice
  // Only one notice at a time, the newest wins.
  const [notice, setNotice] = useState<SecurityNotice | null>(null)

  useEffect(() => {
    if (routeNotice) {
      setNotice(routeNotice)
      navigation.setParams({ notice: undefined })
    }
  }, [routeNotice])

  const backupCompleted = useSelector(backupCompletedSelector)

  const account = useSelector(walletAddressSelector)

  const showKeylessBackup = ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.CloudBackup]

  const deleteKeylessBackupStatus = useSelector(deleteKeylessBackupStatusSelector)
  const cloudBackupCompleted = useSelector(cloudBackupCompletedSelector)

  const supportedBiometryType = useSelector(supportedBiometryTypeSelector)
  // Borrar only differs from Restablecer by unlinking a verified number; without one,
  // the help never brings up a phone number.
  const numberVerified = useSelector(phoneNumberVerifiedSelector)

  const pincodeType = useSelector(pincodeTypeSelector)
  const requirePinOnAppOpen = useSelector(getRequirePinOnAppOpen)

  const analyticsEnabled = useSelector(analyticsEnabledSelector)

  const showDeleteKeylessBackupError = useSelector(showDeleteKeylessBackupErrorSelector)

  const insets = useSafeAreaInsets()
  const insetsStyle = { marginBottom: insets.bottom }

  const onDismissKeylessBackupError = () => {
    dispatch(hideDeleteKeylessBackupError())
  }
  const onRemoveAccountPress = () => {
    navigate(Screens.WalletRemovalIntro, { revokePhone: false })
  }

  const onDeleteAccountPress = () => {
    AppAnalytics.track(SettingsEvents.settings_delete_account)
    navigate(Screens.WalletRemovalIntro, { revokePhone: true })
  }

  const handleToggleAnalytics = (value: boolean) => {
    dispatch(setAnalyticsEnabled(value))
    AppAnalytics.track(SettingsEvents.settings_analytics, {
      enabled: value,
    })
  }

  // Turning a protection off needs the typed PIN (not biometry).
  const confirmWithTypedPin = async (subtitle: string) => {
    try {
      await requestPincodeInput(true, true, undefined, {
        title: t('securitySettings.confirmPinTitle'),
        subtitle,
      })
      return true
    } catch (error) {
      Logger.warn('SecuritySubmenu@confirmWithTypedPin', 'PIN not confirmed', error)
      return false
    }
  }

  const handleRequirePinToggle = async (value: boolean) => {
    if (!value && !(await confirmWithTypedPin(t('securitySettings.pinOnOpenOffSubtitle')))) {
      return
    }
    dispatch(setRequirePinOnAppOpen(value))
    AppAnalytics.track(SettingsEvents.pin_require_on_load, {
      enabled: value,
    })
    setNotice(value ? 'pinOnOpenOn' : null)
  }

  const handleUseBiometryToggle = async (turnBiometryOn: boolean) => {
    try {
      if (turnBiometryOn) {
        AppAnalytics.track(SettingsEvents.settings_biometry_opt_in_enable)
        await setPincodeWithBiometry()
        dispatch(setPincodeSuccess(PincodeType.PhoneAuth))
        AppAnalytics.track(SettingsEvents.settings_biometry_opt_in_complete)
        setNotice('biometryOn')
      } else {
        if (!(await confirmWithTypedPin(t('securitySettings.biometryOffSubtitle')))) {
          return
        }
        AppAnalytics.track(SettingsEvents.settings_biometry_opt_in_disable)
        await removeStoredPin()
        dispatch(setPincodeSuccess(PincodeType.CustomPin))
        setNotice('biometryOff')
      }
    } catch (err) {
      const error = ensureError(err)
      if (!isUserCancelledError(error)) {
        Logger.error('SettingsItem@onPress', 'Toggle use biometry error', error)
      }
      AppAnalytics.track(SettingsEvents.settings_biometry_opt_in_error)
      if (turnBiometryOn && isBiometryNotEnrolledError(error)) {
        setNotice('biometryNotEnrolled')
      }
    }
  }

  // The current PIN is typed as step 1 inside the flow, so biometry cannot skip it.
  const goToChangePin = () => {
    AppAnalytics.track(SettingsEvents.change_pin_start)
    setNotice(null)
    navigate(Screens.PincodeSet, { changePin: true })
  }

  const onPressDeleteKeylessBackup = () => {
    AppAnalytics.track(SettingsEvents.settings_delete_keyless_backup)
    dispatch(deleteKeylessBackupStarted())
  }

  const onPressSetUpKeylessBackup = async () => {
    try {
      const pinIsCorrect = await ensurePincode()
      if (pinIsCorrect) {
        AppAnalytics.track(SettingsEvents.settings_set_up_keyless_backup)
        navigate(Screens.WalletSecurityPrimer)
      }
    } catch (error) {
      Logger.error('SettingsItem@onPress', 'PIN ensure error - onPressSetUpKeylessBackup', error)
    }
  }

  const goToRecoveryPhrase = async () => {
    try {
      const pinIsCorrect = await ensurePincode({
        title: t('securitySettings.confirmPinTitle'),
        subtitle: t('backupFlow.pinSubtitle'),
      })
      if (pinIsCorrect) {
        AppAnalytics.track(SettingsEvents.settings_recovery_phrase)
        setNotice(null)
        navigate(Screens.BackupIntroduction, { origin: 'settings' })
      }
    } catch (error) {
      Logger.error('SecurityItem@onPress', 'PIN ensure error', error)
    }
  }

  const confirmAccountRemoval = () => {
    AppAnalytics.track(SettingsEvents.completed_account_removal)
    dispatch(clearStoredAccount(account ?? ''))
  }

  const hideConfirmRemovalModal = () => {
    navigation.setParams({ promptConfirmRemovalModal: false })
  }

  const biometryName = supportedBiometryType ? t(`biometryType.${supportedBiometryType}`) : ''
  const isFingerprint = FINGERPRINT_TYPES.includes(supportedBiometryType ?? '')

  const noticeText = (kind: SecurityNotice) => {
    switch (kind) {
      case 'biometryOn':
        return isFingerprint
          ? {
              title: t('securitySettings.notice.biometryOn.title'),
              body: t('securitySettings.notice.biometryOn.body'),
            }
          : {
              title: t('securitySettings.notice.biometryOn.titleOther', {
                biometryType: biometryName,
              }),
              body: t('securitySettings.notice.biometryOn.bodyOther', {
                biometryType: biometryName,
              }),
            }
      case 'biometryOff':
        return {
          title: isFingerprint
            ? t('securitySettings.notice.biometryOff.title')
            : t('securitySettings.notice.biometryOff.titleOther', { biometryType: biometryName }),
          body: t('securitySettings.notice.biometryOff.body'),
        }
      default:
        return {
          title: t(`securitySettings.notice.${kind}.title`),
          body: t(`securitySettings.notice.${kind}.body`),
        }
    }
  }

  const getKeylessBackupItem = () => {
    if (!showKeylessBackup) {
      return null
    }
    if (deleteKeylessBackupStatus === KeylessBackupDeleteStatus.InProgress) {
      return (
        <SettingsItemCta
          title={t('keylessBackupSettingsTitle')}
          onPress={() => {
            // do nothing
          }}
          testID="KeylessBackup"
          cta={
            <>
              <LoadingSpinner width={22} />
              <Text testID={`KeylessBackup/cta`} style={styles.value}>
                {t('pleaseWait')}
              </Text>
            </>
          }
        />
      )
    } else if (cloudBackupCompleted) {
      return (
        <SettingsItemCta
          title={t('keylessBackupSettingsTitle')}
          onPress={onPressDeleteKeylessBackup}
          testID="KeylessBackup"
          showChevron
          cta={
            <>
              <Text testID={`KeylessBackup/cta`} style={styles.value}>
                {t('delete')}
              </Text>
            </>
          }
        />
      )
    } else {
      return (
        <SettingsItemCta
          title={t('keylessBackupSettingsTitle')}
          onPress={onPressSetUpKeylessBackup}
          testID="KeylessBackup"
          showChevron
          cta={
            <>
              <Text testID={`KeylessBackup/cta`} style={styles.value}>
                {t('setup')}
              </Text>
            </>
          }
        />
      )
    }
  }

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <CustomHeader left={<BackButton />} title={t('security')} style={styles.header} />
      <ScrollView style={insetsStyle}>
        {notice && (
          <InLineNotification
            variant={NOTICE_VARIANT[notice]}
            title={noticeText(notice).title}
            description={noticeText(notice).body}
            style={styles.notice}
            testID={`SecuritySubmenu/Notice/${notice}`}
          />
        )}
        <SettingsItemTextValue
          icon={<Lock width={24} height={24} color={colors.black} />}
          title={t('securitySettings.phraseRow')}
          onPress={goToRecoveryPhrase}
          testID="RecoveryPhrase"
          badge={
            <StatusPill
              variant={backupCompleted ? 'success' : 'warning'}
              label={
                backupCompleted
                  ? t('securitySettings.phraseSaved')
                  : t('securitySettings.phraseUnsaved')
              }
              testID="RecoveryPhrase/Status"
            />
          }
          showChevron
        />
        {getKeylessBackupItem()}
        <SettingsItemTextValue
          icon={<Lock width={24} height={24} color={colors.black} />}
          title={t('changePin')}
          onPress={goToChangePin}
          testID="ChangePIN"
          showChevron
        />
        {supportedBiometryType && (
          <SettingsItemSwitch
            icon={biometryRowIcon(supportedBiometryType)}
            title={t(`securitySettings.biometryRow.${supportedBiometryType}`)}
            details={t('securitySettings.biometryDetails')}
            value={pincodeType === PincodeType.PhoneAuth}
            onValueChange={handleUseBiometryToggle}
            testID="useBiometryToggle"
          />
        )}
        <SettingsItemSwitch
          title={t('securitySettings.pinOnOpenRow')}
          details={t('securitySettings.pinOnOpenDetails')}
          value={requirePinOnAppOpen}
          onValueChange={handleRequirePinToggle}
          testID="requirePinOnAppOpenToggle"
        />
        <SettingsItemSwitch
          title={t('securitySettings.analyticsRow')}
          value={analyticsEnabled}
          onValueChange={handleToggleAnalytics}
          details={t('securitySettings.analyticsDetails')}
        />
        <SettingsExpandedItem
          title={t('removeAccountTitle')}
          details={t('securitySettings.resetDetails')}
          onPress={onRemoveAccountPress}
          testID="ResetAccount"
          danger
        />
        <SettingsExpandedItem
          title={t('deleteAccountTitle')}
          details={t(
            numberVerified ? 'securitySettings.deleteDetails' : 'securitySettings.resetDetails'
          )}
          onPress={onDeleteAccountPress}
          testID="DeleteAccount"
          danger
        />
        <Dialog
          isVisible={!!promptConfirmRemovalModal}
          title={t('promptConfirmRemovalModal.header')}
          actionText={t('promptConfirmRemovalModal.resetNow')}
          actionPress={confirmAccountRemoval}
          secondaryActionText={t('cancel')}
          secondaryActionPress={hideConfirmRemovalModal}
          testID="ConfirmAccountRemovalModal"
        >
          {t('promptConfirmRemovalModal.body')}
        </Dialog>
      </ScrollView>
      <Toast
        withBackdrop
        variant={NotificationVariant.Warning}
        description={t('keylessBackupSettingsDeleteError')}
        showToast={showDeleteKeylessBackupError}
        onPressCta={onDismissKeylessBackupError}
        onUnmount={onDismissKeylessBackupError}
        onDismiss={onDismissKeylessBackupError}
        ctaLabel={t('dismiss')}
        title={t('error')}
        testID="KeylessBackupDeleteError"
      />
    </SafeAreaView>
  )
}

function biometryRowIcon(type: Keychain.BIOMETRY_TYPE) {
  switch (type) {
    case Keychain.BIOMETRY_TYPE.FACE_ID:
      return <FaceID color={colors.black} />
    case Keychain.BIOMETRY_TYPE.TOUCH_ID:
      return <TouchID color={colors.black} />
    case Keychain.BIOMETRY_TYPE.FACE:
      return <Face color={colors.black} />
    case Keychain.BIOMETRY_TYPE.IRIS:
    case Keychain.BIOMETRY_TYPE.OPTIC_ID:
      return <Iris color={colors.black} />
    default:
      return <Fingerprint color={colors.black} />
  }
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: variables.contentPadding,
  },
  container: {
    flex: 1,
  },
  // InLineNotification is width 100%; with side margins it ran past the right edge.
  notice: {
    width: 'auto',
    marginHorizontal: Spacing.Regular16,
    marginVertical: Spacing.Smallest8,
  },
  value: {
    ...typeScale.bodyMedium,
    color: colors.gray4,
    marginRight: Spacing.Smallest8,
    marginLeft: Spacing.Tiny4,
  },
})

export default SecuritySubmenu
