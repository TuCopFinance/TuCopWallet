import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { backupCompletedSelector } from 'src/account/selectors'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { navigate, navigateHome, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import useBackHandler from 'src/utils/useBackHandler'

type Props = NativeStackScreenProps<StackParamList, Screens.BackupComplete>

function BackupComplete({ route }: Props) {
  const isAccountRemoval = route.params?.isAccountRemoval ?? false
  const origin = route.params?.origin
  const backupCompleted = useSelector(backupCompletedSelector)
  const { t } = useTranslation()

  useEffect(() => {
    // The removal flow goes straight to its confirm step; this keeps older callers working.
    if (isAccountRemoval) {
      replace(Screens.WalletRemovalConfirm, { revokePhone: false })
    }
  }, [])

  const onPressDone = () => {
    AppAnalytics.track(OnboardingEvents.backup_complete)
    if (origin === 'settings') {
      navigate(Screens.SecuritySubmenu)
    } else {
      navigateHome()
    }
  }

  useBackHandler(() => {
    onPressDone()
    return true
  }, [origin])

  if (!backupCompleted || isAccountRemoval) {
    return <SafeAreaView style={styles.container} edges={['top', 'bottom']} />
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View testID="BackupComplete">
          <StateCard
            variant="success"
            title={t('backupFlow.done.title')}
            subtitle={t('backupFlow.done.body')}
          />
        </View>
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('done')}
          onPress={onPressDone}
          size={BtnSizes.FULL}
          type={BtnTypes.PRIMARY}
          testID="BackupComplete/Done"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
})

export default BackupComplete
