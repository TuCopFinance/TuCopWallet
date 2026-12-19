import * as React from 'react'
import { useTranslation } from 'react-i18next'
import RNShake from 'react-native-shake'
import { AppState } from 'src/app/actions'
import { appStateSelector, getAppLocked } from 'src/app/selectors'
import Dialog from 'src/components/Dialog'
import { navigate, navigationRef } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import Logger from 'src/utils/Logger'

// Screens where a shake must never cover what the user is doing (PIN entry, money confirmation,
// dapp requests).
const BLOCKED_ROUTES: string[] = [
  Screens.PincodeEnter,
  Screens.PincodeSet,
  Screens.SendConfirmation,
  Screens.SendConfirmationModal,
  Screens.WalletConnectRequest,
]

export function canShowShakeForSupport(appLocked: boolean) {
  if (appLocked) {
    return false
  }
  const routeName = navigationRef.isReady() ? navigationRef.getCurrentRoute()?.name : undefined
  return !routeName || !BLOCKED_ROUTES.includes(routeName)
}

export default function ShakeForSupport() {
  const { t } = useTranslation()
  const appState = useSelector(appStateSelector)
  const appLocked = useSelector(getAppLocked)
  const [isVisible, setIsVisible] = React.useState(false)

  React.useEffect(() => {
    if (appState !== AppState.Active) {
      // Don't listen to the shake event if the app is not in the foreground
      return
    }

    const subscription = RNShake.addListener(() => {
      Logger.info('NavigatorWrapper', 'Shake Event')
      if (canShowShakeForSupport(appLocked)) {
        setIsVisible(true)
      }
    })

    return () => {
      subscription?.remove()
    }
  }, [appState, appLocked])

  const onCancelSupport = () => {
    setIsVisible(false)
  }

  const onContactSupport = () => {
    setIsVisible(false)
    navigate(Screens.SupportContact)
  }

  return (
    <Dialog
      isVisible={isVisible}
      title={t('havingTrouble')}
      actionText={t('help')}
      actionPress={onContactSupport}
      isActionHighlighted
      secondaryActionText={t('close')}
      secondaryActionPress={onCancelSupport}
      onBackgroundPress={onCancelSupport}
      testID="ShakeForSupport"
    >
      {t('shakeForSupport')}
    </Dialog>
  )
}
