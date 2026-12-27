import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActionSheetIOS,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { DappExplorerEvents, WebViewEvents } from 'src/analytics/Events'
import { openDeepLink } from 'src/app/actions'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import KeyboardSpacer from 'src/components/KeyboardSpacer'
import OfflineState from 'src/components/OfflineState'
import StateCard from 'src/components/StateCard'
import Touchable from 'src/components/Touchable'
import WebView, { WebViewRef } from 'src/components/WebView'
import { DEEP_LINK_URL_SCHEME } from 'src/config'
import { activeDappSelector } from 'src/dapps/selectors'
import { dappSessionEnded } from 'src/dapps/slice'
import BackChevron from 'src/icons/navigation/BackChevron'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import Refresh from 'src/icons/actions/Refresh'
import Times from 'src/icons/navigation/Times'
import TripleDotVertical from 'src/icons/ui/TripleDotVertical'
import { navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { networkConnectedSelector } from 'src/networkInfo/selectors'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { getDynamicConfigParams } from 'src/statsig'
import { DynamicConfigs } from 'src/statsig/constants'
import { StatsigDynamicConfigs } from 'src/statsig/types'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { iconHitslop } from 'src/styles/variables'
import Logger from 'src/utils/Logger'
import { navigateToURI } from 'src/utils/linking'
import useBackHandler from 'src/utils/useBackHandler'
import { isWalletConnectDeepLink } from 'src/walletConnect/walletConnect'
import { WebViewAndroidBottomSheet } from 'src/webview/WebViewAndroidBottomSheet'
import { parse } from 'url'
import { useStackHeaderHeight } from 'src/navigator/StackHeader'

type RouteProps = NativeStackScreenProps<StackParamList, Screens.WebViewScreen>
type Props = RouteProps

function WebViewScreen({ route, navigation }: Props) {
  const { uri } = route.params

  const dispatch = useDispatch()
  const { t } = useTranslation()
  const headerHeight = useStackHeaderHeight()
  const activeDapp = useSelector(activeDappSelector)

  const disabledMediaPlaybackRequiresUserActionOrigins = getDynamicConfigParams(
    DynamicConfigs[StatsigDynamicConfigs.DAPP_WEBVIEW_CONFIG]
  ).disabledMediaPlaybackRequiresUserActionOrigins

  const webViewRef = useRef<WebViewRef>(null)
  const [canGoBack, setCanGoBack] = useState(false)
  const [canGoForward, setCanGoForward] = useState(false)
  const [showingBottomSheet, setShowingBottomSheet] = useState(false)
  const [currentUrl, setCurrentUrl] = useState('')
  const [progress, setProgress] = useState(0)
  const isConnected = useSelector(networkConnectedSelector)

  const setHeaderTitle = useCallback(
    (url: string) => {
      let hostname = ' '
      try {
        hostname = parse(url).hostname ?? ' '
      } catch (error) {
        Logger.error(
          'WebViewScreen',
          `could not parse url for screen header, with url ${url}`,
          error
        )
      }
      navigation.setOptions({
        headerTitle: () => (
          <Text style={styles.headerTitle} numberOfLines={1} testID="WebViewTitle">
            {hostname}
          </Text>
        ),
      })
    },
    [navigation]
  )

  const handleNavigationStateChange = useCallback(
    (url: string) => {
      setCurrentUrl(url)
      setHeaderTitle(url)
    },
    [setHeaderTitle]
  )

  useLayoutEffect(() => {
    setHeaderTitle(uri)
    navigation.setOptions({
      headerLeft: () => (
        <Touchable
          onPress={navigateBack}
          hitSlop={iconHitslop}
          borderless
          accessibilityLabel={t('close')}
          testID="WebViewScreen/CloseButton"
        >
          <Times />
        </Touchable>
      ),
    })
  }, [navigation])

  useEffect(() => {
    return () => {
      // end the active dapp session when the screen is unmounted (e.g. screen
      // dismissed via header close button or via gesture/device back button)
      // note that the dependency array is empty so the values used here are
      // captured on screen mount, which works for now but may need to be
      // refreshed in the future
      if (activeDapp) {
        dispatch(dappSessionEnded())
        AppAnalytics.track(DappExplorerEvents.dapp_close, {
          categories: activeDapp.categories,
          dappId: activeDapp.id,
          dappName: activeDapp.name,
          section: activeDapp.openedFrom,
        })
      }
    }
  }, [])

  useBackHandler(() => {
    // android hardware back button functions as either browser back button or
    // app back button
    if (canGoBack) {
      handleGoBack()
    } else {
      navigateBack()
    }
    return true
  }, [canGoBack, webViewRef.current, navigation])

  const handleLoadRequest = (event: ShouldStartLoadRequest): boolean => {
    if (event.url.startsWith(`${DEEP_LINK_URL_SCHEME}://`) || isWalletConnectDeepLink(event.url)) {
      dispatch(openDeepLink(event.url))
      return false
    }
    return true
  }

  const handleRefresh = () => {
    webViewRef.current?.reload()
  }

  const handleGoForward = () => {
    webViewRef.current?.goForward()
  }

  const handleGoBack = () => {
    webViewRef.current?.goBack()
  }

  const openActionSheet = () => {
    Platform.OS === 'ios' ? openActionSheetiOS() : toggleBottomSheet()
    AppAnalytics.track(WebViewEvents.webview_more_options, { currentUrl })
  }

  // iOS Action sheet
  const openActionSheetiOS = () => {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [t('webView.openInBrowser'), t('cancel')],
        cancelButtonIndex: 1,
      },
      (buttonIndex: number) => {
        switch (buttonIndex) {
          case 0:
            navigateToURI(currentUrl)
            AppAnalytics.track(WebViewEvents.webview_open_in_browser, { currentUrl })
            break
          default:
          case 1:
            break
        }
      }
    )
  }

  // Toggle for Android Bottom Sheet - passed to WebViewAndroidBottomSheet
  const toggleBottomSheet = () => setShowingBottomSheet((value: boolean) => !value)

  const { origin } = new URL(uri)
  const mediaPlaybackRequiresUserAction =
    !disabledMediaPlaybackRequiresUserActionOrigins.includes(origin)

  const renderError = () => (
    <View style={styles.errorContainer} testID="WebViewScreen/Error">
      <StateCard variant="error" title={t('webView.errorTitle')} subtitle={t('webView.errorBody')}>
        <Button
          text={t('common.retry')}
          onPress={handleRefresh}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="WebViewScreen/Retry"
        />
        <Button
          text={t('webView.openInBrowser')}
          onPress={() => navigateToURI(currentUrl || uri)}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.errorSecondary}
          testID="WebViewScreen/OpenInBrowser"
        />
      </StateCard>
    </View>
  )

  if (!isConnected) {
    return <OfflineState testID="WebViewScreen/Offline" />
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={headerHeight}
        testID="WebViewScreen/KeyboardAwareView"
      >
        {progress < 1 && (
          <View style={styles.progressTrack} testID="WebViewScreen/Progress">
            <View style={[styles.progressBar, { width: `${Math.max(progress, 0.05) * 100}%` }]} />
          </View>
        )}
        <View style={styles.webViewContainer}>
          <WebView
            ref={webViewRef}
            originWhitelist={['https://*', `${DEEP_LINK_URL_SCHEME}://*`]}
            onShouldStartLoadWithRequest={handleLoadRequest}
            source={{ uri }}
            startInLoadingState={true}
            renderLoading={() => <ActivityIndicator style={styles.loading} size="large" />}
            onNavigationStateChange={(navState) => {
              setCanGoBack(navState.canGoBack)
              setCanGoForward(navState.canGoForward)
              handleNavigationStateChange(navState.url)
            }}
            onLoadProgress={({ nativeEvent }) => setProgress(nativeEvent.progress)}
            renderError={renderError}
            mediaPlaybackRequiresUserAction={mediaPlaybackRequiresUserAction}
            testID={activeDapp ? `WebViewScreen/${activeDapp.name}` : 'RNWebView'}
            style={styles.webView}
          />
        </View>
        <KeyboardSpacer />
      </KeyboardAvoidingView>
      {Platform.OS === 'android' && (
        <WebViewAndroidBottomSheet
          currentUrl={currentUrl}
          isVisible={showingBottomSheet}
          onClose={() => setShowingBottomSheet(false)}
          toggleBottomSheet={toggleBottomSheet}
        />
      )}
      <View style={styles.navBar}>
        <Touchable
          onPress={handleGoBack}
          hitSlop={iconHitslop}
          disabled={!canGoBack}
          style={styles.navCell}
          accessibilityLabel={t('webView.back')}
          testID="WebViewScreen/GoBack"
        >
          <BackChevron color={canGoBack ? colors.black : colors.gray3} />
        </Touchable>
        <Touchable
          onPress={handleGoForward}
          hitSlop={iconHitslop}
          disabled={!canGoForward}
          style={styles.navCell}
          accessibilityLabel={t('webView.forward')}
          testID="WebViewScreen/GoForward"
        >
          <ForwardChevron color={canGoForward ? colors.black : colors.gray3} />
        </Touchable>
        <Touchable
          onPress={handleRefresh}
          hitSlop={iconHitslop}
          style={styles.navCell}
          accessibilityLabel={t('webView.reload')}
          testID="WebViewScreen/Refresh"
        >
          <Refresh height={20} color={colors.black} />
        </Touchable>
        <Touchable
          onPress={openActionSheet}
          hitSlop={iconHitslop}
          style={styles.navCell}
          accessibilityLabel={t('webView.more')}
          testID="WebViewScreen/OpenBottomSheet"
        >
          <TripleDotVertical color={colors.black} />
        </Touchable>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerTitle: {
    ...typeScale.labelSemiBoldMedium,
    color: colors.black,
  },
  progressTrack: {
    height: 4,
    backgroundColor: colors.gray1,
  },
  progressBar: {
    height: 4,
    backgroundColor: colors.primary,
  },
  navCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: 52,
  },
  errorContainer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    padding: Spacing.Thick24,
    backgroundColor: colors.white,
  },
  errorSecondary: {
    marginTop: Spacing.Smallest8,
  },
  keyboardView: {
    flexGrow: 1,
  },
  webViewContainer: {
    flex: 1,
    marginBottom: 52, // Altura de la barra de navegación
  },
  webView: {
    flex: 1,
  },
  loading: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 52, // Ajustado para no cubrir la barra de navegación
    top: 0,
  },
  navBar: {
    position: 'absolute',
    bottom: 0,
    height: 52,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderColor: colors.gray2,
    backgroundColor: colors.white,
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 4,
  },
})

export default WebViewScreen
