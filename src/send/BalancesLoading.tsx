import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import Button, { BtnSizes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import { refreshAllBalances } from 'src/home/actions'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import { tokenFetchErrorSelector } from 'src/tokens/selectors'

// Shown while no balance has been stored yet. If the first fetch fails (for
// example offline on a fresh install) it offers a retry instead of spinning.
// tokens.error is only cleared on success, so a retry shows the spinner for a
// short while; otherwise a quick second failure would look like nothing happened.
const RETRY_SPINNER_MS = 3000

export default function BalancesLoading({ testID }: { testID: string }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const failed = useSelector(tokenFetchErrorSelector)
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    if (!retrying) return
    const timer = setTimeout(() => setRetrying(false), RETRY_SPINNER_MS)
    return () => clearTimeout(timer)
  }, [retrying])

  const onRetry = () => {
    setRetrying(true)
    dispatch(refreshAllBalances())
  }

  if (failed && !retrying) {
    return (
      <View style={styles.error}>
        <StateCard
          variant="error"
          title={t('sendFlow.balancesError.title')}
          subtitle={t('sendFlow.balancesError.body')}
          testID={`${testID}/Error`}
        />
        <Button
          text={t('sendFlow.balancesError.retry')}
          onPress={onRetry}
          size={BtnSizes.FULL}
          testID={`${testID}/Retry`}
        />
      </View>
    )
  }

  return (
    <View style={styles.loading}>
      <ActivityIndicator color={Colors.primary} testID={testID} />
    </View>
  )
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  error: {
    padding: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
})
