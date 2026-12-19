import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import { useAppUpdateInfo } from 'src/app/AppUpdateContext'
import { useOldestUnresolvedFlow } from 'src/app/DeepLinkRecovery'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import { retryConnection } from 'src/components/OfflineState'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { networkConnectedSelector } from 'src/networkInfo/selectors'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'
import { navigateToAppStore } from 'src/utils/appUpdateChecker'

export type HomeNotice = 'invalidLink' | 'rampFailed'

interface Props {
  notice?: HomeNotice
  onDismissNotice: () => void
}

/**
 * System notices at the top of Inicio, in priority order: a send stuck for more than a day,
 * no connection, a one-shot notice from a link or a ramp return, and an optional update.
 */
export default function SystemNotices({ notice, onDismissNotice }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const flow = useOldestUnresolvedFlow()
  const isConnected = useSelector(networkConnectedSelector)
  const updateInfo = useAppUpdateInfo()

  const seeActivity = () => navigate(Screens.TabActivity)
  const notices: React.ReactNode[] = []

  if (flow?.isStale) {
    notices.push(
      <InLineNotification
        key="staleSend"
        variant={NotificationVariant.Error}
        title={t('systemNotices.staleSend.title')}
        description={t('systemNotices.staleSend.body')}
        ctaLabel={t('systemNotices.seeActivity')}
        onPressCta={seeActivity}
        testID="SystemNotices/StaleSend"
      />
    )
  }
  if (!isConnected) {
    notices.push(
      <InLineNotification
        key="offline"
        variant={NotificationVariant.Warning}
        title={t('systemNotices.offline.title')}
        description={t('systemNotices.offline.body')}
        ctaLabel={t('common.retry')}
        onPressCta={() => retryConnection(dispatch)}
        testID="SystemNotices/Offline"
      />
    )
  }
  if (notice === 'invalidLink') {
    notices.push(
      <InLineNotification
        key="invalidLink"
        variant={NotificationVariant.Warning}
        title={t('systemNotices.invalidLink.title')}
        description={t('systemNotices.invalidLink.body')}
        ctaLabel={t('close')}
        onPressCta={onDismissNotice}
        testID="SystemNotices/InvalidLink"
      />
    )
  }
  if (notice === 'rampFailed') {
    notices.push(
      <InLineNotification
        key="rampFailed"
        variant={NotificationVariant.Error}
        title={t('systemNotices.rampFailed.title')}
        description={t('systemNotices.rampFailed.body')}
        ctaLabel={t('systemNotices.seeActivity')}
        onPressCta={seeActivity}
        testID="SystemNotices/RampFailed"
      />
    )
  }
  if (updateInfo?.hasUpdate && !updateInfo.isForced) {
    notices.push(
      <InLineNotification
        key="update"
        variant={NotificationVariant.Info}
        title={t('systemNotices.update.title')}
        description={t('systemNotices.update.body')}
        ctaLabel={t('update')}
        onPressCta={() => {
          navigateToAppStore().catch((error) =>
            Logger.warn('SystemNotices', 'Could not open the app store', error)
          )
        }}
        testID="SystemNotices/Update"
      />
    )
  }

  if (notices.length === 0) {
    return null
  }
  return (
    <View style={styles.container} testID="SystemNotices">
      {notices}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.Smallest8,
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Smallest8,
  },
})
