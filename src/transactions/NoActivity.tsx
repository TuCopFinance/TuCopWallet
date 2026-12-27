import { type SerializedError } from '@reduxjs/toolkit'
import { type FetchBaseQueryError } from '@reduxjs/toolkit/query'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import EmptyState from 'src/components/EmptyState'
import TextButton from 'src/components/TextButton'
import Activity from 'src/icons/features/Activity'
import ErrorIcon from 'src/icons/status/Error'
import colors from 'src/styles/colors'
interface Props {
  loading?: boolean
  error?: Error | FetchBaseQueryError | SerializedError | undefined
  onRetry?: () => void
}

function NoActivity({ loading, error, onRetry }: Props) {
  const { t } = useTranslation()

  if (error) {
    return (
      <View style={styles.container} testID="NoActivity/error">
        <EmptyState
          icon={<ErrorIcon width={32} color={colors.errorDark} />}
          title={t('errorLoadingActivity.0')}
          body={t('errorLoadingActivity.1')}
          testID="NoActivity/Error"
        >
          {!!onRetry && (
            <TextButton onPress={onRetry} testID="NoActivity/Retry">
              {t('activityTab.retry')}
            </TextButton>
          )}
        </EmptyState>
      </View>
    )
  }

  if (loading) {
    return (
      <View style={styles.container}>
        <ActivityIndicator
          style={styles.icon}
          size="large"
          color={colors.accent}
          testID="NoActivity/loading"
        />
      </View>
    )
  }

  return (
    <View style={styles.container}>
      <EmptyState
        icon={<Activity color={colors.primary} />}
        title={t('transactionFeed.noTransactionsTitle')}
        body={t('transactionFeed.noTransactions')}
        testID="NoActivity/Empty"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
    paddingHorizontal: 16,
    marginTop: 32,
  },
  icon: {
    marginVertical: 20,
    height: 108,
    width: 108,
  },
})

export default NoActivity
