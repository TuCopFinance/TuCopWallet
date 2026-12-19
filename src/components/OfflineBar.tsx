import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native'
import TextButton from 'src/components/TextButton'
import { refreshAllBalances } from 'src/home/actions'
import { networkConnectedSelector } from 'src/networkInfo/selectors'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { tokenFetchErrorSelector } from 'src/tokens/selectors'

interface Props {
  // Prefix for the bar and retry testIDs, e.g. "TabHome" -> "TabHome/OfflineBar".
  testID: string
  style?: StyleProp<ViewStyle>
}

/** Shown while offline or when balances failed to load: the screen shows the last saved balance. */
export default function OfflineBar({ testID, style }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const isConnected = useSelector(networkConnectedSelector)
  const tokenFetchError = useSelector(tokenFetchErrorSelector)

  if (isConnected && !tokenFetchError) {
    return null
  }

  return (
    <View style={[styles.bar, style]} accessibilityRole="alert" testID={`${testID}/OfflineBar`}>
      <Text style={styles.text}>{t('tabHome.offlineBalance')}</Text>
      <TextButton
        onPress={() => dispatch(refreshAllBalances())}
        style={styles.retry}
        testID={`${testID}/OfflineRetry`}
      >
        {t('tabHome.retry')}
      </TextButton>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.warningLight,
    paddingLeft: Spacing.Regular16,
  },
  text: {
    ...typeScale.bodySmall,
    color: Colors.warningDark,
    flex: 1,
  },
  retry: {
    ...typeScale.labelSmall,
    color: Colors.warningDark,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Small12,
  },
})
