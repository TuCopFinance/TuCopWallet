import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { saveName } from 'src/account/actions'
import { nameSelector } from 'src/account/selectors'
import { SettingsEvents } from 'src/analytics/Events'
import AppAnalytics from 'src/analytics/AppAnalytics'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import KeyboardAwareScrollView from 'src/components/KeyboardAwareScrollView'
import KeyboardSpacer from 'src/components/KeyboardSpacer'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextInput from 'src/components/TextInput'
import { generateRandomUsername } from 'src/nameGenerator'
import i18n from 'src/i18n'
import { emptyHeader } from 'src/navigator/Headers'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import BackButton from 'src/components/BackButton'
import TextButton from 'src/components/TextButton'

type Props = NativeStackScreenProps<StackParamList, Screens.Profile>

function Profile({ navigation }: Props) {
  const { t } = useTranslation()
  const [newName, setNewName] = useState(useSelector(nameSelector) ?? '')
  const isEmpty = newName.trim().length === 0

  const dispatch = useDispatch()

  const onSave = () => {
    if (isEmpty) {
      return
    }
    AppAnalytics.track(SettingsEvents.profile_save)
    dispatch(saveName(newName.trim()))
    navigation.navigate(Screens.ProfileSubmenu, { notice: 'nameSaved' })
  }

  const generateName = () => {
    AppAnalytics.track(SettingsEvents.profile_generate_name)
    setNewName(generateRandomUsername())
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <KeyboardAwareScrollView testID="ProfileScrollView" contentContainerStyle={styles.content}>
        <Text style={styles.title}>{t('profileScreen.editTitle')}</Text>
        <Text style={styles.subtitle}>{t('profileScreen.editSubtitle')}</Text>
        <Text style={styles.nameLabel}>{t('yourName')}</Text>
        <View style={[styles.inputContainer, isEmpty && styles.inputError]}>
          <TextInput
            placeholder={t('profileScreen.namePlaceholderV5') ?? undefined}
            placeholderTextColor={colors.gray3}
            testID="ProfileEditName"
            onChangeText={setNewName}
            value={newName}
            accessibilityLabel={t('yourName') ?? undefined}
          />
        </View>
        {isEmpty && (
          <Text style={styles.errorText} testID="ProfileEditName/Error">
            {t('profileScreen.nameEmptyError')}
          </Text>
        )}
        <View style={styles.ctaContainer}>
          <TextButton
            style={styles.generateButton}
            onPress={generateName}
            testID="GenerateNameButton"
          >
            {t('profileScreen.generateName')}
          </TextButton>
        </View>
      </KeyboardAwareScrollView>
      <StickyCtaBottom>
        <Button
          onPress={onSave}
          text={t('save')}
          testID="SaveButton"
          size={BtnSizes.FULL}
          type={BtnTypes.PRIMARY}
          disabled={isEmpty}
        />
      </StickyCtaBottom>
      <KeyboardSpacer />
    </SafeAreaView>
  )
}

Profile.navigationOptions = ({ navigation }: Props) => {
  const onBack = () => {
    AppAnalytics.track(SettingsEvents.profile_cancel)
    navigation.goBack()
  }
  return {
    ...emptyHeader,
    headerTitle: i18n.t('profile'),
    headerLeft: () => <BackButton onPress={onBack} testID="BackButton" />,
  }
}

export default Profile

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleSmall,
    color: colors.black,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: colors.gray4,
    marginTop: Spacing.Smallest8,
    marginBottom: Spacing.Thick24,
  },
  inputContainer: {
    height: Spacing.XLarge48,
    paddingHorizontal: Spacing.Small12,
    borderWidth: 1,
    borderRadius: Spacing.Smallest8,
    borderColor: colors.gray2,
  },
  inputError: {
    borderColor: colors.errorDark,
  },
  errorText: {
    ...typeScale.bodyXSmall,
    color: colors.errorDark,
    marginTop: Spacing.Smallest8,
  },
  ctaContainer: {
    alignItems: 'center',
  },
  generateButton: {
    ...typeScale.labelSemiBoldSmall,
    color: colors.black,
    marginTop: Spacing.Thick24,
  },
  nameLabel: {
    ...typeScale.labelSemiBoldSmall,
    color: colors.black,
    paddingBottom: Spacing.Smallest8,
  },
})
