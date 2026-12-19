import React, { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, StyleSheet, View } from 'react-native'
import * as AndroidOpenSettings from 'react-native-android-open-settings'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import { navigateBack } from 'src/navigator/NavigationService'
import colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import { navigateToURI } from 'src/utils/linking'

interface Props {
  onPasteAddress?: () => void
}

// Rendered by the QR scanner when camera permission is denied (s2-09). The
// background stays dark like the camera so the white close icon and the
// "Mi codigo | Escanear" switch on top remain readable.
export default function NotAuthorizedView({ onPasteAddress }: Props) {
  const { t } = useTranslation()
  const onPressSettings = useCallback(() => {
    if (Platform.OS === 'ios') {
      navigateToURI('app-settings:')
    } else if (Platform.OS === 'android') {
      AndroidOpenSettings.appDetailsSettings()
    }
  }, [])

  return (
    <View style={styles.container}>
      <StateCard
        variant="warning"
        title={t('cameraNotAuthorizedTitle')}
        subtitle={t('cameraNotAuthorizedDescription')}
        testID="NotAuthorizedView"
      >
        <View style={styles.actions}>
          <Button
            text={t('sendFlow.scan.openSettings')}
            onPress={onPressSettings}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="NotAuthorizedView/OpenSettings"
          />
          {onPasteAddress ? (
            <Button
              text={t('sendFlow.scan.pasteAddress')}
              onPress={onPasteAddress}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID="NotAuthorizedView/PasteAddress"
            />
          ) : (
            <Button
              text={t('goBack')}
              onPress={navigateBack}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID="NotAuthorizedView/GoBack"
            />
          )}
        </View>
      </StateCard>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.black,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
  actions: {
    // width 100% so the FULL buttons span the card (StateCard centers items).
    width: '100%',
    gap: Spacing.Small12,
  },
})
