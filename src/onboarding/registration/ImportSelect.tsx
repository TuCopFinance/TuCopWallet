import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useLayoutEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { cancelCreateOrRestoreAccount } from 'src/account/actions'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import ChooserRow from 'src/fiatExchanges/ChooserRow'
import Clipboard from 'src/icons/ui/Clipboard'
// Keyless backup imports disabled while the feature is hidden from users.
// import { KeylessBackupFlow, KeylessBackupOrigin } from 'src/keylessBackup/types'
import { HeaderTitleWithSubtitle, nuxNavigationOptions } from 'src/navigator/Headers'
import { navigate, navigateClearingStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import TopBarTextButtonOnboarding from 'src/onboarding/TopBarTextButtonOnboarding'
import { useDispatch } from 'src/redux/hooks'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useStackHeaderHeight } from 'src/navigator/StackHeader'
// import EnvelopeIcon from './envelope.svg' // hidden with keyless backup option

type Props = NativeStackScreenProps<StackParamList, Screens.ImportSelect>

export default function ImportSelect({ navigation }: Props) {
  const dispatch = useDispatch()
  const headerHeight = useStackHeaderHeight()
  const { t } = useTranslation()

  const handleNavigateBack = () => {
    dispatch(cancelCreateOrRestoreAccount())
    AppAnalytics.track(OnboardingEvents.restore_account_cancel)
    navigateClearingStack(Screens.Welcome)
  }

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => <HeaderTitleWithSubtitle title={t('importExistingKey.header')} />,
      headerLeft: () => (
        <TopBarTextButtonOnboarding
          title={t('cancel')}
          onPress={handleNavigateBack}
          titleStyle={{ color: colors.gray5 }}
        />
      ),
      headerStyle: {
        backgroundColor: 'transparent',
      },
    })
  }, [navigation])

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <ScrollView style={[headerHeight ? { marginTop: headerHeight } : undefined]}>
        <View style={styles.viewContainer}>
          <View style={styles.screenTextContainer}>
            <Text style={styles.screenTitle}>{t('importSelect.title')}</Text>
            <Text style={styles.screenDescription}>{t('importSelect.description')}</Text>
          </View>
          {/* Keyless backup (email + phone) restore option is hidden until known bugs are fixed.
            Restore via recovery phrase remains available below. */}
          {/* <ChooserRow
            headline={t('importSelect.emailAndPhone.title')}
            body={t('importSelect.emailAndPhone.description')}
            icon={<EnvelopeIcon />}
            onPress={() =>
              navigate(Screens.SignInWithEmail, {
                keylessBackupFlow: KeylessBackupFlow.Restore,
                origin: KeylessBackupOrigin.Onboarding,
              })
            }
            testID="ImportSelect/CloudBackup"
          /> */}
          <ChooserRow
            headline={t('importSelect.recoveryPhrase.title')}
            body={t('importSelect.recoveryPhrase.description')}
            icon={<Clipboard color={colors.primary} size={20} />}
            onPress={() => navigate(Screens.ImportWallet, { clean: true })}
            testID="ImportSelect/Mnemonic"
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

ImportSelect.navigationOptions = {
  ...nuxNavigationOptions,
  // Prevent swipe back on iOS, users have to explicitly press cancel
  gestureEnabled: false,
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  screenDescription: {
    ...typeScale.bodyMedium,
    textAlign: 'left',
    marginBottom: Spacing.Thick24,
  },
  screenTitle: {
    ...typeScale.titleSmall,
    color: colors.black,
    textAlign: 'left',
  },
  screenTextContainer: {
    gap: Spacing.Thick24,
  },
  viewContainer: {
    gap: Spacing.Thick24,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
})
