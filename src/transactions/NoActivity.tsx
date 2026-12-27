import { type SerializedError } from '@reduxjs/toolkit'
import { type FetchBaseQueryError } from '@reduxjs/toolkit/query'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import EmptyState from 'src/components/EmptyState'
import Activity from 'src/icons/features/Activity'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
interface Props {
  loading?: boolean
  error?: Error | FetchBaseQueryError | SerializedError | undefined
}

function NoActivity({ loading, error }: Props) {
  const { t } = useTranslation()

  if (error) {
    return (
      <View style={styles.container} testID="NoActivity/error">
        <Text style={styles.text}>{t('errorLoadingActivity.0')}</Text>
        <Text style={styles.text}>{t('errorLoadingActivity.1')}</Text>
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
      {loading && (
        <ActivityIndicator
          style={styles.icon}
          size="large"
          color={colors.accent}
          testID="NoActivity/loading"
        />
      )}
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
  text: {
    ...typeScale.bodyLarge,
    color: colors.gray3,
  },
})

export default NoActivity
