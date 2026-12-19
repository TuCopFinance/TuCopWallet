import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet } from 'react-native'
import { OnboardingEvents } from 'src/analytics/Events'
import AppAnalytics from 'src/analytics/AppAnalytics'
import CancelButton from 'src/components/CancelButton'
import Dialog from 'src/components/Dialog'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { BackupOrigin } from 'src/navigator/types'
import colors from 'src/styles/colors'

interface Props {
  screen: string
  origin?: BackupOrigin
}

export default function CancelConfirm({ screen, origin }: Props) {
  const [isOpen, setOpenState] = React.useState(false)
  const { t } = useTranslation()

  const actionText = t('backupFlow.leave.stay')
  const secondaryText = t('backupFlow.leave.later')

  const onCancel = React.useCallback(() => {
    setOpenState(true)
    AppAnalytics.track(OnboardingEvents.backup_cancel)
  }, [screen])

  const onComplete = React.useCallback(() => {
    setOpenState(false)
    AppAnalytics.track(OnboardingEvents.backup_delay_cancel)
  }, [screen, actionText])

  const onProcrastinate = React.useCallback(() => {
    setOpenState(false)
    if (origin === 'settings') {
      navigate(Screens.SecuritySubmenu)
    } else {
      // Specify fromModal to avoid app crash
      navigateHome(true)
    }
    AppAnalytics.track(OnboardingEvents.backup_delay_confirm)
  }, [screen, secondaryText, origin])

  return (
    <>
      <Dialog
        title={t('backupFlow.leave.title')}
        isVisible={isOpen}
        actionText={actionText}
        isActionHighlighted
        actionPress={onComplete}
        secondaryActionPress={onProcrastinate}
        secondaryActionText={secondaryText}
      >
        {t('backupFlow.leave.body')}
      </Dialog>
      <CancelButton onCancel={onCancel} style={styles.button} />
    </>
  )
}

const styles = StyleSheet.create({
  button: {
    color: colors.gray4,
  },
})
