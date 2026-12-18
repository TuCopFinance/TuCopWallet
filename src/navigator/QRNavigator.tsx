import { BottomTabBarProps, createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { MaterialTopTabBarProps } from '@react-navigation/material-top-tabs'
import { useIsFocused } from '@react-navigation/native'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useRef, useState } from 'react'
import { useAsync } from 'react-async-hook'
import { useTranslation } from 'react-i18next'
import { AppState, Platform, StatusBar, StyleSheet, View } from 'react-native'
import { PERMISSIONS, RESULTS, check } from 'react-native-permissions'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { QrScreenEvents } from 'src/analytics/Events'
import { navigate } from 'src/navigator/NavigationService'
import { noHeader } from 'src/navigator/Headers'
import { Screens } from 'src/navigator/Screens'
import { QRTabParamList, StackParamList } from 'src/navigator/types'
import QRCode from 'src/qrcode/QRCode'
import QRScanner from 'src/qrcode/QRScanner'
import QRTabBar, { QR_TAB_BAR_HEIGHT } from 'src/qrcode/QRTabBar'
import { onInvalidQrCode } from 'src/qrcode/invalidQrCode'
import { useDispatch } from 'src/redux/hooks'
import { SVG, handleQRCodeDetected } from 'src/send/actions'
import { QrCode } from 'src/send/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'

const Tab = createBottomTabNavigator()

const INVALID_NOTICE_MS = 4000

const CAMERA_PERMISSION = Platform.select({
  ios: PERMISSIONS.IOS.CAMERA,
  default: PERMISSIONS.ANDROID.CAMERA,
})

export type QRCodeProps = NativeStackScreenProps<QRTabParamList, Screens.QRCode> & {
  qrSvgRef: React.MutableRefObject<SVG>
}

export function QRCodePicker({ route, qrSvgRef, ...props }: QRCodeProps) {
  const insets = useSafeAreaInsets()
  const onPressCopy = () => {
    AppAnalytics.track(QrScreenEvents.qr_screen_copy_address)
  }
  return (
    <View style={[styles.codeContainer, { paddingTop: insets.top + QR_TAB_BAR_HEIGHT }]}>
      <QRCode {...props} qrSvgRef={qrSvgRef} onPressCopy={onPressCopy} />
    </View>
  )
}

type ScannerSceneProps = NativeStackScreenProps<QRTabParamList, Screens.QRScanner>

function ScannerScene({ route }: ScannerSceneProps) {
  const lastScannedQR = useRef('')
  const dispatch = useDispatch()
  const defaultOnQRCodeDetected = (qrCode: QrCode) =>
    dispatch(
      handleQRCodeDetected({
        qrCode,
        defaultTokenIdOverride: route?.params?.defaultTokenIdOverride,
      })
    )
  const customOnQRCodeDetected = route.params?.onQRCodeDetected
  const onQRCodeDetectedParam = customOnQRCodeDetected ?? defaultOnQRCodeDetected
  const isFocused = useIsFocused()
  const [wasFocused, setWasFocused] = useState(isFocused)
  const cameraPermission = useAsync(check, [CAMERA_PERMISSION])
  // DENIED means the permission has not been requested / is denied but requestable
  const hasAskedCameraPermission =
    cameraPermission.result !== undefined && cameraPermission.result !== RESULTS.DENIED
  const [cameraKey, setCameraKey] = useState(0)
  const [invalidCode, setInvalidCode] = useState(false)

  useEffect(() => {
    if (isFocused && !wasFocused) {
      setWasFocused(true)
    }
  }, [isFocused])

  // Back from the phone settings: check again and remount the camera so a
  // permission granted there takes effect without leaving the screen.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        return
      }
      const granted =
        cameraPermission.result === RESULTS.GRANTED || cameraPermission.result === RESULTS.LIMITED
      if (!granted) {
        void cameraPermission.execute(CAMERA_PERMISSION)
        setCameraKey((key) => key + 1)
      }
    })
    return () => subscription.remove()
  }, [cameraPermission.result])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = onInvalidQrCode(() => {
      setInvalidCode(true)
      if (timer) {
        clearTimeout(timer)
      }
      timer = setTimeout(() => {
        setInvalidCode(false)
        // Let the same bad code show the notice again when read again.
        lastScannedQR.current = ''
      }, INVALID_NOTICE_MS)
    })
    return () => {
      unsubscribe()
      if (timer) {
        clearTimeout(timer)
      }
    }
  }, [])

  // Only enable the camera when necessary. When camera permission has not
  // been asked yet, wait for the screen to be focused so the prompt does not
  // show up in the middle of the slide animation.
  const enableCamera = isFocused || hasAskedCameraPermission || wasFocused

  const onQRCodeDetectedWrapper = (qrCode: QrCode) => {
    if (lastScannedQR.current === qrCode.data) {
      return
    }
    Logger.debug('QRScanner', 'Bar code detected')
    setInvalidCode(false)
    onQRCodeDetectedParam(qrCode)
    lastScannedQR.current = qrCode.data
  }

  // Only the plain send scanner offers typing an address instead.
  const onPasteAddress = customOnQRCodeDetected
    ? undefined
    : () =>
        navigate(Screens.SendEnterAddress, {
          defaultTokenIdOverride: route.params?.defaultTokenIdOverride,
        })

  return (
    <View style={styles.viewContainer}>
      {isFocused && <StatusBar barStyle="light-content" />}
      {enableCamera && (
        <QRScanner
          key={cameraKey}
          onQRCodeDetected={onQRCodeDetectedWrapper}
          invalidCode={invalidCode}
          onPasteAddress={onPasteAddress}
        />
      )}
    </View>
  )
}

type Props = NativeStackScreenProps<StackParamList, Screens.QRNavigator>

export default function QRNavigator({ route }: Props) {
  const qrSvgRef = useRef<SVG>()
  const { t } = useTranslation()

  return (
    <Tab.Navigator
      // The tab bar floats over the top of both tabs (no Inicio header here).
      tabBar={(props: BottomTabBarProps) => (
        <QRTabBar
          {...(props as unknown as MaterialTopTabBarProps)}
          qrSvgRef={qrSvgRef}
          canSwitch={!route.params?.params?.showSecureSendStyling}
          leftIcon={route.params?.params?.showSecureSendStyling ? 'back' : 'times'}
        />
      )}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: Colors.black,
        tabBarInactiveTintColor: Colors.gray3,
        tabBarLabelStyle: styles.label,
        tabBarItemStyle: styles.tabBarItem,
        tabBarAllowFontScaling: false,
        tabBarLabelPosition: 'beside-icon',
      }}
    >
      <Tab.Screen name={Screens.QRCode} options={{ title: t('myCode') ?? undefined }}>
        {({ route, navigation }) => (
          <QRCodePicker
            navigation={navigation}
            route={{
              ...route,
              params: { ...route.params },
            }}
            qrSvgRef={qrSvgRef}
          />
        )}
      </Tab.Screen>
      <Tab.Screen name={Screens.QRScanner} options={{ title: t('scanCode') ?? undefined }}>
        {(props) => <ScannerScene {...props} />}
      </Tab.Screen>
    </Tab.Navigator>
  )
}

QRNavigator.navigationOptions = {
  ...noHeader,
}

const styles = StyleSheet.create({
  label: {
    ...typeScale.labelSemiBoldSmall,
  },
  tabBarItem: {
    paddingVertical: Spacing.Smallest8,
    margin: 20,
  },
  codeContainer: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  viewContainer: {
    // MUST NOT center the child: the camera has flex:1 and needs a parent
    // that lets it stretch to the full area.
    flex: 1,
  },
})
