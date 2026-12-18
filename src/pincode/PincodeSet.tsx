/**
 * This is a reactnavigation SCREEN, which we use to set a PIN.
 */
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import * as React from 'react'
import { WithTranslation } from 'react-i18next'
import { StyleSheet } from 'react-native'
import { BIOMETRY_TYPE } from 'react-native-keychain'
import { SafeAreaView } from 'react-native-safe-area-context'
import { connect } from 'react-redux'
import { chooseRestoreAccount, initializeAccount, setPincodeSuccess } from 'src/account/actions'
import { PincodeType } from 'src/account/reducer'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents, SettingsEvents } from 'src/analytics/Events'
import { supportedBiometryTypeSelector } from 'src/app/selectors'
import DevSkipButton from 'src/components/DevSkipButton'
import i18n, { withTranslation } from 'src/i18n'
import {
  HeaderTitleWithSubtitle,
  nuxNavigationOptions,
  nuxNavigationOptionsOnboarding,
} from 'src/navigator/Headers'
import { navigateBack, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import {
  getOnboardingStepValues,
  goToNextOnboardingScreen,
  OnboardingProps,
  onboardingPropsSelector,
} from 'src/onboarding/steps'
import {
  DEFAULT_CACHE_ACCOUNT,
  isPinValid,
  PinBlocklist,
  updatePin,
} from 'src/pincode/authentication'
import { getCachedPin, setCachedPin } from 'src/pincode/PasswordCache'
import Pincode from 'src/pincode/Pincode'
import { RootState } from 'src/redux/reducers'
import Colors from 'src/styles/colors'
import { NotificationVariant } from 'src/components/InLineNotification'
import { showToast } from 'src/components/showToast'
import { currentAccountSelector } from 'src/web3/selectors'

interface StateProps {
  choseToRestoreAccount: boolean | undefined
  useExpandedBlocklist: boolean
  account: string
  registrationStep: { step: number; totalSteps: number }
  onboardingProps: OnboardingProps
  supportedBiometryType: BIOMETRY_TYPE | null
}

interface DispatchProps {
  initializeAccount: typeof initializeAccount
  setPincodeSuccess: typeof setPincodeSuccess
  chooseRestoreAccount: typeof chooseRestoreAccount
}

interface State {
  oldPin: string
  pin1: string
  pin2: string
  errorText: string | null
  errorSubtext: string | null
  blocklist: PinBlocklist | undefined
  isVerifying: boolean
}

type ScreenProps = NativeStackScreenProps<StackParamList, Screens.PincodeSet>

type Props = ScreenProps & StateProps & DispatchProps & WithTranslation

function mapStateToProps(state: RootState): StateProps {
  return {
    choseToRestoreAccount: state.account.choseToRestoreAccount,
    onboardingProps: onboardingPropsSelector(state),
    registrationStep: getOnboardingStepValues(Screens.PincodeSet, onboardingPropsSelector(state)),
    useExpandedBlocklist: state.app.pincodeUseExpandedBlocklist,
    account: currentAccountSelector(state) ?? '',
    supportedBiometryType: supportedBiometryTypeSelector(state),
  }
}

const mapDispatchToProps = {
  initializeAccount,
  setPincodeSuccess,
  chooseRestoreAccount,
}

export class PincodeSet extends React.Component<Props, State> {
  static navigationOptions = ({ route }: ScreenProps) => {
    const changePin = route.params?.changePin
    if (!changePin) {
      // Onboarding: no title or step count, the close X lives in the PIN view.
      return { ...nuxNavigationOptionsOnboarding, headerShown: false }
    }
    return {
      ...(changePin ? nuxNavigationOptions : nuxNavigationOptionsOnboarding),
      headerTitle: () => (
        <HeaderTitleWithSubtitle
          title={changePin ? '' : i18n.t('pincodeSet.pin')}
          subTitle={
            changePin || route.params?.choseToRestoreAccount
              ? undefined
              : i18n.t('registrationSteps', {
                  step: route.params?.registrationStep?.step,
                  totalSteps: route.params?.registrationStep?.totalSteps,
                })
          }
        />
      ),
    }
  }

  state: State = {
    oldPin: '',
    pin1: '',
    pin2: '',
    errorText: null,
    errorSubtext: null,
    blocklist: undefined,
    isVerifying: false,
  }

  componentDidMount = () => {
    if (this.isChangingPin()) {
      // We're storing the PIN on the state because it will definitely be in the cache now
      // but it might expire by the time the user enters their new PIN if they take more
      // than 5 minutes to do so.
      this.setState({ oldPin: getCachedPin(DEFAULT_CACHE_ACCOUNT) ?? '' })
    }
    // Load the PIN blocklist from the bundle into the component state.
    if (this.props.useExpandedBlocklist) {
      this.setState({ blocklist: new PinBlocklist() })
    }

    // Setting choseToRestoreAccount on route param for navigationOptions
    this.props.navigation.setParams({
      choseToRestoreAccount: this.props.choseToRestoreAccount,
      registrationStep: this.props.registrationStep,
    })
  }

  componentDidUpdate(prevProps: Props) {
    if (prevProps.registrationStep.step !== this.props.registrationStep.step) {
      this.props.navigation.setParams({
        registrationStep: this.props.registrationStep,
      })
    }
  }

  isChangingPin() {
    return this.props.route.params?.changePin
  }

  isImportFlow() {
    return !!this.props.route.params?.importFlow || !!this.props.choseToRestoreAccount
  }

  resetToFirstPin = () => {
    this.setState({ isVerifying: false, pin1: '', pin2: '', errorText: null, errorSubtext: null })
  }

  onClose = () => {
    if (this.state.isVerifying) {
      this.resetToFirstPin()
    } else {
      navigateBack()
    }
  }

  // Nothing is stored before the second PIN, so switching to restore needs no cleanup.
  onPressHasWallet = () => {
    AppAnalytics.track(OnboardingEvents.restore_account_start)
    this.props.chooseRestoreAccount()
    replace(Screens.ImportWallet)
  }

  navigateToNextScreen = () => {
    if (this.isChangingPin()) {
      navigateBack()
    } else {
      goToNextOnboardingScreen({
        firstScreenInCurrentStep: Screens.PincodeSet,
        onboardingProps: this.props.onboardingProps,
      })
    }
  }

  onChangePin1 = (pin1: string) => {
    this.setState({ pin1, errorText: null, errorSubtext: null })
  }

  onChangePin2 = (pin2: string) => {
    if (pin2.length > 0 && this.state.errorText) {
      this.setState({ pin2, errorText: null, errorSubtext: null })
    } else {
      this.setState({ pin2 })
    }
  }

  isPin1Valid = (pin: string) => {
    return (
      isPinValid(pin) &&
      (!this.props.useExpandedBlocklist || this.state.blocklist?.contains(pin) === false)
    )
  }

  isPin2Valid = (pin: string) => {
    return this.state.pin1 === pin
  }

  onCompletePin1 = () => {
    if (this.isPin1Valid(this.state.pin1)) {
      this.setState({ isVerifying: true })
      if (this.isChangingPin()) {
        AppAnalytics.track(SettingsEvents.change_pin_new_pin_entered)
      }
    } else {
      AppAnalytics.track(OnboardingEvents.pin_invalid, { error: 'Pin is invalid' })
      if (this.isChangingPin()) {
        AppAnalytics.track(SettingsEvents.change_pin_new_pin_error)
      }

      this.setState({
        pin1: '',
        pin2: '',
        errorText: this.isChangingPin()
          ? this.props.t('pincodeSet.invalidPin')
          : this.props.t('pincodeSet.weakPinV5'),
        errorSubtext: null,
      })
    }
  }

  onCompletePin2 = async (pin2: string) => {
    const { pin1 } = this.state
    if (this.isPin1Valid(pin1) && this.isPin2Valid(pin2)) {
      if (this.isChangingPin()) {
        const updated = await updatePin(this.props.account, this.state.oldPin, pin2)
        if (updated) {
          AppAnalytics.track(SettingsEvents.change_pin_new_pin_confirmed)
          showToast({ message: this.props.t('pinChanged') })
        } else {
          AppAnalytics.track(SettingsEvents.change_pin_new_pin_error)
          showToast({
            message: this.props.t('pinChangeFailed'),
            variant: NotificationVariant.Error,
          })
        }
      } else {
        this.props.setPincodeSuccess(PincodeType.CustomPin)
        setCachedPin(DEFAULT_CACHE_ACCOUNT, pin1)
        AppAnalytics.track(OnboardingEvents.pin_set)
      }
      this.navigateToNextScreen()
    } else {
      if (this.isChangingPin()) {
        AppAnalytics.track(SettingsEvents.change_pin_new_pin_error)
      }
      AppAnalytics.track(OnboardingEvents.pin_invalid, { error: 'Pins do not match' })
      if (this.isChangingPin()) {
        this.setState({
          isVerifying: false,
          pin1: '',
          pin2: '',
          errorText: this.props.t('pincodeSet.pinsDontMatch'),
        })
      } else {
        // Stay on the repeat step; "Elegir otro PIN" goes back to the first one.
        this.setState({
          pin2: '',
          errorText: this.props.t('pincodeSet.mismatchV5'),
          errorSubtext: this.props.t('pincodeSet.mismatchRetryV5'),
        })
      }
    }
  }

  renderOnboarding() {
    const { t } = this.props
    const { errorText, errorSubtext, isVerifying, pin1, pin2 } = this.state
    const importFlow = this.isImportFlow()
    if (isVerifying) {
      return (
        <Pincode
          title={t('pincodeSet.confirmTitleV5')}
          subtitle={t('pincodeSet.confirmSubtitleV5')}
          errorText={errorText}
          errorSubtext={errorSubtext}
          pin={pin2}
          onChangePin={this.onChangePin2}
          onCompletePin={this.onCompletePin2}
          linkLabel={errorText ? t('pincodeSet.chooseOtherV5') : null}
          onPressLink={this.resetToFirstPin}
          onClose={this.onClose}
        />
      )
    }
    return (
      <Pincode
        title={t('pincodeSet.titleV5')}
        subtitle={importFlow ? t('pincodeSet.subtitleImportV5') : t('pincodeSet.subtitleCreateV5')}
        errorText={errorText}
        pin={pin1}
        onChangePin={this.onChangePin1}
        onCompletePin={this.onCompletePin1}
        linkLabel={importFlow ? null : t('welcome.hasWallet')}
        onPressLink={this.onPressHasWallet}
        onClose={this.onClose}
      />
    )
  }

  render() {
    const { t } = this.props
    const changingPin = this.isChangingPin()
    const { errorText, isVerifying, pin1, pin2 } = this.state

    if (!changingPin) {
      return (
        <SafeAreaView style={styles.container}>
          <DevSkipButton onSkip={this.navigateToNextScreen} />
          {this.renderOnboarding()}
        </SafeAreaView>
      )
    }

    return (
      <SafeAreaView style={styles.changePinContainer}>
        <DevSkipButton onSkip={this.navigateToNextScreen} />
        {isVerifying ? (
          <Pincode
            subtitle={t('pincodeSet.verify')}
            errorText={errorText}
            pin={pin2}
            onChangePin={this.onChangePin2}
            onCompletePin={this.onCompletePin2}
          />
        ) : (
          <Pincode
            subtitle={t('pincodeSet.createNew')}
            errorText={errorText}
            pin={pin1}
            onChangePin={this.onChangePin1}
            onCompletePin={this.onCompletePin1}
          />
        )}
      </SafeAreaView>
    )
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'space-between',
    backgroundColor: Colors.white,
  },
  changePinContainer: {
    flex: 1,
    backgroundColor: Colors.white,
    justifyContent: 'space-between',
  },
})

export default connect<StateProps, DispatchProps, {}, RootState>(
  mapStateToProps,
  mapDispatchToProps
)(withTranslation<Props>()(PincodeSet))
