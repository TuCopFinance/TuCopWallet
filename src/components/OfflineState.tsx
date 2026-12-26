import NetInfo from '@react-native-community/netinfo'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import { refreshAllBalances } from 'src/home/actions'
import { useDispatch } from 'src/redux/hooks'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'

interface Props {
  onRetry?: () => void
  testID?: string
}

export function retryConnection(dispatch: ReturnType<typeof useDispatch>) {
  NetInfo.fetch()
    .then(() => dispatch(refreshAllBalances()))
    .catch((error) => Logger.warn('OfflineState', 'NetInfo.fetch failed', error))
}

/** Full-screen state for screens that cannot work without internet. */
export default function OfflineState({ onRetry, testID = 'OfflineState' }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  return (
    <View style={styles.container} testID={testID}>
      <StateCard
        variant="warning"
        title={t('systemNotices.offline.title')}
        subtitle={t('systemNotices.offline.body')}
      >
        <Button
          text={t('common.retry')}
          onPress={() => {
            retryConnection(dispatch)
            onRetry?.()
          }}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID={`${testID}/Retry`}
        />
      </StateCard>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
})
