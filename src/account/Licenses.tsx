import * as React from 'react'
import { WithTranslation } from 'react-i18next'
import { Platform, StyleSheet, Text, View } from 'react-native'
import WebView from 'src/components/WebView'
import i18n, { withTranslation } from 'src/i18n'
import { headerWithBackButton } from 'src/navigator/Headers'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

type Props = {} & WithTranslation

const LICENSE_SOURCE = Platform.select({
  // `require` only works on iOS with WebView, it breaks on Android when using a release bundle
  // See https://github.com/react-native-community/react-native-webview/issues/428
  ios: require('./LicenseDisclaimer.txt'),
  // Hence on Android we directly reference the asset (copied during postinstall)
  android: { uri: 'file:///android_asset/custom/LicenseDisclaimer.txt' },
})

class Licenses extends React.Component<Props> {
  static navigationOptions = () => ({
    ...headerWithBackButton,
    headerTitle: i18n.t('licenses'),
  })

  render() {
    const { t } = this.props
    return (
      <View style={styles.container}>
        <Text style={styles.intro} testID="Licenses/Intro">
          {t('legalScreen.licensesIntro')}
        </Text>
        <WebView style={styles.licensesWebView} source={LICENSE_SOURCE} originWhitelist={['*']} />
      </View>
    )
  }
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    flex: 1,
  },
  intro: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginHorizontal: Spacing.Regular16,
    marginVertical: Spacing.Regular16,
  },
  licensesWebView: {
    marginHorizontal: Spacing.Regular16,
  },
})

export default withTranslation<Props>()(Licenses)
