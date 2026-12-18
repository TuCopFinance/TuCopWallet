import { RouteProp } from '@react-navigation/native'
import * as React from 'react'
import { WithTranslation } from 'react-i18next'
import { ScrollView, StyleSheet } from 'react-native'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { withTranslation } from 'src/i18n'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { Spacing } from 'src/styles/styles'
import { restartApp } from 'src/utils/AppRestart'
import Logger from 'src/utils/Logger'

interface OwnProps {
  errorMessage?: string
  route?: RouteProp<StackParamList, Screens.ErrorScreen>
}

type Props = OwnProps & WithTranslation

class ErrorScreen extends React.Component<Props> {
  static navigationOptions = { header: null }

  componentDidMount() {
    // The raw message (an i18n key such as appInitFailed) is for logs only, never shown.
    Logger.warn('ErrorScreen', `Shown with error: ${this.getErrorMessage()}`)
  }

  getErrorMessage = () => {
    return this.props.errorMessage || this.props.route?.params.errorMessage || 'unknown'
  }

  onPressHelp = () => {
    navigate(Screens.SupportContact)
  }

  render() {
    const { t } = this.props
    return (
      <Screen padding={0}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <StateCard
            variant="error"
            title={t('appInitError.titleV5')}
            subtitle={t('appInitError.bodyV5')}
          />
        </ScrollView>
        <StickyCtaBottom>
          <Button
            text={t('common.retry')}
            onPress={restartApp}
            size={BtnSizes.FULL}
            testID="ErrorContinueButton"
          />
          <Button
            style={styles.secondButton}
            text={t('help')}
            onPress={this.onPressHelp}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="ErrorScreen/Help"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
  secondButton: {
    marginTop: Spacing.Smallest8,
  },
})

export default withTranslation<Props>()(ErrorScreen)
