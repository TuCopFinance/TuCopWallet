import React, { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { SettingsEvents } from 'src/analytics/Events'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { navigate } from 'src/navigator/NavigationService'
import { SettingsItemTextValue, SettingsExpandedItem } from 'src/components/SettingsItem'
import User from 'src/icons/user/User'
import { useSelector } from 'src/redux/hooks'
import { phoneNumberVerifiedSelector } from 'src/app/selectors'
import { nameSelector } from 'src/account/selectors'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import ContactCircleSelf from 'src/components/ContactCircleSelf'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import { useRouteNotice } from 'src/components/useRouteNotice'
import Phone from 'src/icons/auth/Phone'
import RevokePhoneNumber from 'src/RevokePhoneNumber'
import CustomHeader from 'src/components/header/CustomHeader'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import BackButton from 'src/components/BackButton'
import { isPhoneVerificationEnabled } from 'src/verify/phoneVerificationEnabled'

type Props = NativeStackScreenProps<StackParamList, Screens.ProfileSubmenu>

export default function ProfileSubmenu({ route, navigation }: Props) {
  const { t } = useTranslation()
  const numberVerified = useSelector(phoneNumberVerifiedSelector)
  const name = useSelector(nameSelector)
  const revokeBottomSheetRef = useRef<BottomSheetModalRefType>(null)
  const [notice] = useRouteNotice(route.params?.notice, () =>
    navigation.setParams({ notice: undefined })
  )

  const handleShowConfirmRevoke = () => {
    AppAnalytics.track(SettingsEvents.settings_revoke_phone_number)
    revokeBottomSheetRef.current?.snapToIndex(0)
  }

  const goToProfile = () => {
    AppAnalytics.track(SettingsEvents.settings_profile_edit)
    navigate(Screens.Profile)
  }

  const goToConfirmNumber = () => {
    AppAnalytics.track(SettingsEvents.settings_verify_number)
    navigate(Screens.VerificationStartScreen, { hasOnboarded: true })
  }

  const renderPhoneRow = () => {
    if (!isPhoneVerificationEnabled()) {
      return null
    }
    return numberVerified ? (
      <SettingsExpandedItem
        testID="ProfileSubmenu/Revoke"
        icon={<Phone />}
        title={t('revokePhoneNumber.title')}
        details={t('revokePhoneNumber.description')}
        onPress={handleShowConfirmRevoke}
        borderless
      />
    ) : (
      <SettingsItemTextValue
        testID="ProfileSubmenu/Verify"
        icon={<Phone />}
        title={t('confirmNumber')}
        onPress={goToConfirmNumber}
        borderless
        showChevron
      />
    )
  }

  return (
    <SafeAreaView style={styles.container}>
      <CustomHeader left={<BackButton />} title={t('profile')} style={styles.header} />
      <ScrollView>
        {notice === 'nameSaved' && (
          <InLineNotification
            variant={NotificationVariant.Success}
            title={t('profileScreen.savedTitle')}
            description={t('profileScreen.savedBody')}
            style={styles.notice}
            testID="ProfileSubmenu/NameSaved"
          />
        )}
        <View style={styles.identity}>
          <ContactCircleSelf size={72} />
          <Text style={styles.name} testID="ProfileSubmenu/Name">
            {name || t('unknown')}
          </Text>
        </View>
        <View>
          <SettingsItemTextValue
            testID="ProfileSubmenu/EditProfile"
            icon={<User />}
            title={t('editProfile')}
            onPress={goToProfile}
            showChevron
          />
          {renderPhoneRow()}
        </View>
      </ScrollView>
      <RevokePhoneNumber forwardedRef={revokeBottomSheetRef} />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: variables.contentPadding,
  },
  container: {
    flex: 1,
  },
  notice: {
    marginHorizontal: Spacing.Regular16,
    marginTop: Spacing.Smallest8,
  },
  identity: {
    alignItems: 'center',
    paddingVertical: Spacing.Thick24,
    gap: Spacing.Smallest8,
  },
  name: {
    ...typeScale.titleSmall,
    color: Colors.black,
    textAlign: 'center',
  },
})
