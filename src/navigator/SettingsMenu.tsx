import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { SafeAreaView, StyleSheet, Text, TouchableWithoutFeedback, View } from 'react-native'
import deviceInfoModule from 'react-native-device-info'
import { ScrollView } from 'react-native-gesture-handler'
import { devModeTriggerClicked } from 'src/account/actions'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { setSessionId } from 'src/app/actions'
import { sessionIdSelector, walletConnectEnabledSelector } from 'src/app/selectors'
import { nameSelector, backupCompletedSelector } from 'src/account/selectors'
import { SettingsEvents } from 'src/analytics/Events'
import DataFieldWithCopy from 'src/components/DataFieldWithCopy'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import { SettingsItemTextValue } from 'src/components/SettingsItem'
import StatusPill from 'src/components/StatusPill'
import Clipboard from 'src/icons/ui/Clipboard'
import Lock from 'src/icons/auth/Lock'
import Preferences from 'src/icons/settings/Preferences'
import Stack from 'src/icons/features/Stack'
import Trophy from 'src/icons/features/Trophy'
import User from 'src/icons/user/User'
import Help from 'src/icons/navigator/Help'
import i18n from 'src/i18n'
import { headerWithBackButton } from 'src/navigator/Headers'
import { ensurePincode, navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import Logger from 'src/utils/Logger'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { selectSessions } from 'src/walletConnect/selectors'
import { walletAddressSelector } from 'src/web3/selectors'

export default function SettingsMenu() {
  const { t } = useTranslation()
  const dispatch = useDispatch()

  const appVersion = deviceInfoModule.getVersion()
  const buildNumber = deviceInfoModule.getBuildNumber()

  const { v2 } = useSelector(walletConnectEnabledSelector)
  const { sessions } = useSelector(selectSessions)
  const walletConnectEnabled = v2
  const connectedDapps = sessions?.length

  const sessionId = useSelector(sessionIdSelector)
  const name = useSelector(nameSelector)
  const address = useSelector(walletAddressSelector)
  const backupCompleted = useSelector(backupCompletedSelector)
  const rampLevelShown =
    getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP) ||
    getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP) ||
    getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP) ||
    getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP)

  useEffect(() => {
    if (AppAnalytics.getSessionId() !== sessionId) {
      dispatch(setSessionId(AppAnalytics.getSessionId()))
    }
  }, [])

  const goToSaveBackup = async () => {
    try {
      const pinIsCorrect = await ensurePincode({
        title: t('securitySettings.confirmPinTitle'),
        subtitle: t('backupFlow.pinSubtitle'),
      })
      if (pinIsCorrect) {
        AppAnalytics.track(SettingsEvents.settings_recovery_phrase)
        navigate(Screens.BackupIntroduction, { origin: 'settings' })
      }
    } catch (error) {
      Logger.error('SettingsMenu@goToSaveBackup', 'PIN ensure error', error)
    }
  }

  const goToAddressQR = () =>
    navigate(Screens.QRNavigator, {
      screen: Screens.QRCode,
      params: { showSecureSendStyling: true },
    })

  const onDevSettingsTriggerPress = () => {
    dispatch(devModeTriggerClicked())
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContainer}>
        {!backupCompleted && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('settingsMenu.backupNotice.title')}
            description={t('settingsMenu.backupNotice.body')}
            ctaLabel={t('settingsMenu.backupNotice.cta')}
            onPressCta={goToSaveBackup}
            style={styles.notice}
            testID="SettingsMenu/BackupNotice"
          />
        )}
        <SettingsItemTextValue
          icon={<User size={24} color={Colors.black} />}
          title={t('profile')}
          value={name || undefined}
          onPress={() => navigate(Screens.ProfileSubmenu)}
          testID="SettingsMenu/Profile"
          showChevron
        />
        {!!address && (
          <DataFieldWithCopy
            label={t('settingsMenu.walletAddress')}
            value={address}
            copySuccessMessage={t('addressCopied')}
            onPress={goToAddressQR}
            fullAddress
            style={styles.addressField}
            testID="SettingsMenu/Address"
          />
        )}
        {rampLevelShown && (
          <SettingsItemTextValue
            icon={<Trophy color={Colors.black} />}
            title={t('rampLevel.title')}
            details={t('settingsMenu.levelDetails')}
            onPress={() => navigate(Screens.RampLevelScreen)}
            testID="SettingsMenu/Level"
            showChevron
          />
        )}
        <SettingsItemTextValue
          icon={<Preferences size={24} />}
          title={t('preferences')}
          details={t('settingsMenu.preferencesDetails')}
          testID="SettingsMenu/Preferences"
          onPress={() => navigate(Screens.PreferencesSubmenu)}
          showChevron
        />
        <SettingsItemTextValue
          icon={<Lock width={24} height={24} color={Colors.black} />}
          title={t('security')}
          details={t('settingsMenu.securityDetails')}
          badge={
            backupCompleted ? undefined : (
              <StatusPill
                variant="warning"
                label={t('securitySettings.phraseUnsaved')}
                testID="SettingsMenu/Security/Unsaved"
              />
            )
          }
          testID="SettingsMenu/Security"
          onPress={() => navigate(Screens.SecuritySubmenu)}
          showChevron
        />
        {walletConnectEnabled && (
          <SettingsItemTextValue
            icon={<Stack size={24} color={Colors.black} />}
            title={t('settingsMenu.connectedApps')}
            testID="SettingsMenu/ConnectedDapps"
            value={connectedDapps.toString()}
            onPress={() => navigate(Screens.WalletConnectSessions)}
            showChevron
          />
        )}
        <SettingsItemTextValue
          icon={<Help size={24} color={Colors.black} />}
          title={t('help')}
          onPress={() => navigate(Screens.SupportContact)}
          testID="SettingsMenu/Help"
          showChevron
        />
        <SettingsItemTextValue
          icon={<Clipboard size={24} color={Colors.black} />}
          title={t('legal')}
          testID="SettingsMenu/Legal"
          onPress={() => navigate(Screens.LegalSubmenu)}
          showChevron
        />
        <TouchableWithoutFeedback onPress={onDevSettingsTriggerPress}>
          <View style={styles.appVersionContainer} testID="SettingsMenu/Version">
            <Text style={styles.appVersionText}>{t('appVersion')}</Text>
            <Text style={styles.appVersionText}>{`${appVersion} (${buildNumber})`}</Text>
          </View>
        </TouchableWithoutFeedback>
        {/* {getDevSettingsComp()} */}
      </ScrollView>
    </SafeAreaView>
  )
}

SettingsMenu.navigationOptions = () => ({
  ...headerWithBackButton,
  headerTitle: i18n.t('settingsMenu.title'),
})

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContainer: {
    paddingTop: Spacing.Thick24,
    flexGrow: 1,
  },
  appVersionContainer: {
    flexDirection: 'row',
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingVertical: Spacing.Regular16,
    paddingHorizontal: variables.contentPadding,
  },
  appVersionText: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  // InLineNotification is width 100%; with side margins it ran past the right edge.
  notice: {
    width: 'auto',
    marginHorizontal: Spacing.Regular16,
    marginBottom: Spacing.Smallest8,
  },
  addressField: {
    marginHorizontal: Spacing.Regular16,
    marginBottom: Spacing.Smallest8,
    borderRadius: Spacing.Smallest8,
  },
  // devSettings: {
  //   padding: Spacing.Regular16,
  // },
  // devSettingsItem: {
  //   alignSelf: 'stretch',
  //   marginVertical: Spacing.Smallest8,
  // },
})
