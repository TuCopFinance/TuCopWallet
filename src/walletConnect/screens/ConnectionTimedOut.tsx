import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { navigateBack } from 'src/navigator/NavigationService'
import { Spacing } from 'src/styles/styles'
import SheetStatus from 'src/walletConnect/screens/SheetStatus'
import { openScanner } from 'src/walletConnect/screens/Sessions'

function ConnectionTimedOut() {
  const { t } = useTranslation()
  const scanAgain = () => {
    navigateBack()
    openScanner()
  }
  return (
    <View style={styles.container}>
      <SheetStatus
        title={t('connectedApps.timeout.title')}
        body={t('connectedApps.timeout.body')}
        testID="WalletConnectRequest/TimeOut"
      />
      <Button
        onPress={scanAgain}
        text={t('connectedApps.scanAgain')}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        testID="WalletConnectRequest/ScanAgain"
      />
      <Button
        onPress={navigateBack}
        text={t('cancel')}
        type={BtnTypes.TERTIARY}
        size={BtnSizes.FULL}
        style={styles.cancel}
        testID="WalletConnectRequest/TimeOutCancel"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  cancel: {
    marginTop: Spacing.Smallest8,
  },
})

export default ConnectionTimedOut
