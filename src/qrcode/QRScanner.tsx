import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LayoutChangeEvent, StyleSheet, Text, View } from 'react-native'
import { RNCamera } from 'react-native-camera'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Defs, Mask, Rect, Svg } from 'react-native-svg'
import Touchable from 'src/components/Touchable'
import NotAuthorizedView from 'src/qrcode/NotAuthorizedView'
import { QrCode } from 'src/send/types'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface QRScannerProps {
  onQRCodeDetected: (qrCode: QrCode) => void
  // Shown in place of the help text when the last code could not be used.
  invalidCode?: boolean
  onPasteAddress?: () => void
}

const SeeThroughOverlay = () => {
  // Measures the actual camera viewport via onLayout so the scan cutout is
  // centered relative to what the user sees.
  const [layout, setLayout] = useState<{ width: number; height: number }>({ width: 0, height: 0 })
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    setLayout({ width, height })
  }

  const { width, height } = layout
  const margin = 40
  const centerBoxSize = Math.max(0, width - margin * 2)
  const centerBoxBorderRadius = 8
  const cutoutY = (height - centerBoxSize) / 2

  return (
    <View style={StyleSheet.absoluteFill} onLayout={onLayout} pointerEvents="none">
      {width > 0 && height > 0 && (
        <Svg height={height} width={width} viewBox={`0 0 ${width} ${height}`}>
          <Defs>
            <Mask id="mask" x="0" y="0" height="100%" width="100%">
              <Rect height="100%" width="100%" fill={colors.white} />
              <Rect
                x={margin}
                y={cutoutY}
                rx={centerBoxBorderRadius}
                ry={centerBoxBorderRadius}
                width={centerBoxSize}
                height={centerBoxSize}
                fill={colors.black}
              />
            </Mask>
          </Defs>
          <Rect height="100%" width="100%" fill={`${colors.black}80`} mask="url(#mask)" />
        </Svg>
      )}
    </View>
  )
}

export default function QRScanner({
  onQRCodeDetected,
  invalidCode,
  onPasteAddress,
}: QRScannerProps) {
  const { t } = useTranslation()
  const inset = useSafeAreaInsets()

  return (
    <RNCamera
      style={styles.camera}
      type={RNCamera.Constants.Type.back}
      onBarCodeRead={onQRCodeDetected}
      barCodeTypes={[RNCamera.Constants.BarCodeType.qr]}
      flashMode={RNCamera.Constants.FlashMode.auto}
      captureAudio={false}
      autoFocus={RNCamera.Constants.AutoFocus.on}
      // Passing null here since we want the default system message
      // @ts-ignore
      androidCameraPermissionOptions={null}
      notAuthorizedView={<NotAuthorizedView onPasteAddress={onPasteAddress} />}
      testID={'Camera'}
    >
      <SeeThroughOverlay />

      <View style={[styles.bottom, { paddingBottom: inset.bottom + Spacing.Regular16 }]}>
        {invalidCode ? (
          <View style={styles.notice} testID="QRScanner/Invalid" accessibilityLiveRegion="polite">
            <Text style={styles.noticeTitle}>{t('sendFlow.scan.invalidTitle')}</Text>
            <Text style={styles.noticeBody}>{t('sendFlow.scan.invalidBody')}</Text>
          </View>
        ) : (
          <Text testID="CameraScanInfo" style={styles.infoText}>
            {t('cameraScanInfo')}
          </Text>
        )}
        {!!onPasteAddress && (
          <Touchable
            onPress={onPasteAddress}
            style={styles.pasteButton}
            testID="QRScanner/PasteAddress"
            accessibilityRole="button"
          >
            <Text style={styles.pasteText}>{t('sendFlow.scan.pasteAddress')}</Text>
          </Touchable>
        )}
      </View>
    </RNCamera>
  )
}

const styles = StyleSheet.create({
  camera: {
    flex: 1,
    overflow: 'hidden',
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    paddingHorizontal: Spacing.Regular16,
    gap: Spacing.Small12,
  },
  infoText: {
    ...typeScale.labelSemiBoldSmall,
    lineHeight: undefined,
    color: colors.white,
    textAlign: 'center',
  },
  notice: {
    backgroundColor: colors.black,
    borderRadius: 12,
    paddingVertical: Spacing.Small12,
    paddingHorizontal: Spacing.Regular16,
    gap: Spacing.Tiny4,
  },
  noticeTitle: {
    ...typeScale.labelSemiBoldMedium,
    color: colors.white,
    textAlign: 'center',
  },
  noticeBody: {
    ...typeScale.bodySmall,
    color: colors.white,
    textAlign: 'center',
  },
  pasteButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
  pasteText: {
    ...typeScale.labelSemiBoldMedium,
    color: colors.white,
    textDecorationLine: 'underline',
  },
})
