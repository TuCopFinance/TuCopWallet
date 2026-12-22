/**
 * This is a reactnavigation SCREEN, which we use to set a PIN.
 */
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import * as React from 'react'
import { WithTranslation } from 'react-i18next'
import { AppState, AppStateStatus, NativeEventSubscription, StyleSheet, View } from 'react-native'
import { BIOMETRY_TYPE } from 'react-native-keychain'
import { SafeAreaView } from 'react-native-safe-area-context'
import { connect } from 'react-redux'
import { chooseRestoreAccount, initializeAccount, setPincodeSuccess } from 'src/account/actions'
import { PincodeType } from 'src/account/reducer'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents, SettingsEvents } from 'src/analytics/Events'
import { supportedBiometryTypeSelector } from 'src/app/selectors'
import DevSkipButton from 'src/components/DevSkipButton'
import { withTranslation } from 'src/i18n'
import { nuxNavigationOptionsOnboarding } from 'src/navigator/Headers'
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
import { setCachedPin } from 'src/pincode/PasswordCache'
import {
  checkPinWithLimit,
  FREE_PIN_ATTEMPTS,
  PinCheckResult,
  resetPinAttempts,
} from 'src/pincode/pinAttempts'
import Pincode from 'src/pincode/Pincode'
import { RootState } from 'src/redux/reducers'
import Colors from 'src/styles/colors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'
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

// Steps of the change-PIN flow (settings). Onboarding does not use them.
type ChangePinStep = 'current' | 'new' | 'repeat' | 'saving' | 'done' | 'failed'

interface State {
  changeStep: ChangePinStep
  currentPin: string
  resumed: boolean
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
  static navigationOptions = () => {
    // Onboarding has no title or step count and the close X lives in the PIN
    // view; change PIN draws its own close / back row and step marker.
    return { ...nuxNavigationOptionsOnboarding, headerShown: false }
  }

  appStateSubscription: NativeEventSubscription | null = null
  appState: AppStateStatus = AppState.currentState

  state: State = {
    changeStep: 'current',
    currentPin: '',
    resumed: false,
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
      this.appStateSubscription = AppState.addEventListener('change', this.onAppStateChange)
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

  componentWillUnmount() {
    this.appStateSubscription?.remove()
    this.setState({ currentPin: '', oldPin: '', pin1: '', pin2: '' })
  }

  // s9-90: the app lock covers the flow while away; on return the step is
  // kept and a line says the PIN has not changed yet.
  onAppStateChange = (next: AppStateStatus) => {
    if (
      this.appState === 'background' &&
      next === 'active' &&
      (this.state.changeStep === 'new' || this.state.changeStep === 'repeat')
    ) {
      this.setState({ resumed: true })
    }
    this.appState = next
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

  // Onboarding only; change PIN uses onCompleteNewPin / onCompleteRepeatPin.
  onCompletePin1 = () => {
    if (this.isPin1Valid(this.state.pin1)) {
      this.setState({ isVerifying: true })
    } else {
      AppAnalytics.track(OnboardingEvents.pin_invalid, { error: 'Pin is invalid' })
      this.setState({
        pin1: '',
        pin2: '',
        errorText: this.props.t('pincodeSet.weakPinV5'),
        errorSubtext: null,
      })
    }
  }

  onCompletePin2 = async (pin2: string) => {
    const { pin1 } = this.state
    if (this.isPin1Valid(pin1) && this.isPin2Valid(pin2)) {
      // A new wallet or a restore starts with a clean count, even if a previous install
      // left a wait in the keychain.
      resetPinAttempts().catch((error) =>
        Logger.warn('PincodeSet@onCompletePin2', 'Could not reset PIN attempts', error)
      )
      this.props.setPincodeSuccess(PincodeType.CustomPin)
      setCachedPin(DEFAULT_CACHE_ACCOUNT, pin1)
      AppAnalytics.track(OnboardingEvents.pin_set)
      this.navigateToNextScreen()
    } else {
      AppAnalytics.track(OnboardingEvents.pin_invalid, { error: 'Pins do not match' })
      // Stay on the repeat step; "Elegir otro PIN" goes back to the first one.
      this.setState({
        pin2: '',
        errorText: this.props.t('pincodeSet.mismatchV5'),
        errorSubtext: this.props.t('pincodeSet.mismatchRetryV5'),
      })
    }
  }

  exitChangePin = () => {
    this.props.navigation.navigate(Screens.SecuritySubmenu, { notice: 'pinNotChanged' })
  }

  onChangeCurrentPin = (currentPin: string) => {
    this.setState({ currentPin, errorText: null })
  }

  onCompleteCurrentPin = async (pin: string) => {
    let result: PinCheckResult = { status: 'wrong', attemptsLeft: FREE_PIN_ATTEMPTS }
    try {
      result = await checkPinWithLimit(pin, this.props.account)
    } catch (error) {
      Logger.warn('PincodeSet@onCompleteCurrentPin', 'checkPin failed', error)
    }
    if (result.status === 'correct') {
      AppAnalytics.track(SettingsEvents.change_pin_current_pin_entered)
      this.setState({ oldPin: pin, currentPin: '', changeStep: 'new', errorText: null })
    } else if (result.status === 'wrong') {
      AppAnalytics.track(SettingsEvents.change_pin_current_pin_error)
      const { t } = this.props
      this.setState({
        currentPin: '',
        errorText:
          result.attemptsLeft <= 2
            ? `${t('changePinFlow.currentWrong')} ${t('pincodeEnter.attemptsLeft', { count: result.attemptsLeft })}`
            : t('changePinFlow.currentWrong'),
      })
    } else {
      AppAnalytics.track(SettingsEvents.change_pin_current_pin_error)
      this.setState({ currentPin: '', errorText: null })
    }
  }

  onChangeNewPin = (pin1: string) => {
    this.setState({ pin1, errorText: null, resumed: false })
  }

  onCompleteNewPin = () => {
    if (this.state.pin1 === this.state.oldPin) {
      AppAnalytics.track(SettingsEvents.change_pin_new_pin_error)
      this.setState({ pin1: '', errorText: this.props.t('changePinFlow.sameAsCurrent') })
      return
    }
    if (this.isPin1Valid(this.state.pin1)) {
      AppAnalytics.track(SettingsEvents.change_pin_new_pin_entered)
      this.setState({ changeStep: 'repeat', pin2: '', errorText: null })
    } else {
      AppAnalytics.track(OnboardingEvents.pin_invalid, { error: 'Pin is invalid' })
      AppAnalytics.track(SettingsEvents.change_pin_new_pin_error)
      this.setState({ pin1: '', errorText: this.props.t('changePinFlow.weak') })
    }
  }

  onChangeRepeatPin = (pin2: string) => {
    this.setState({ pin2, errorText: null, resumed: false })
  }

  onCompleteRepeatPin = async (pin2: string) => {
    if (this.state.pin1 !== pin2) {
      AppAnalytics.track(SettingsEvents.change_pin_new_pin_error)
      AppAnalytics.track(OnboardingEvents.pin_invalid, { error: 'Pins do not match' })
      this.setState({
        changeStep: 'new',
        pin1: '',
        pin2: '',
        errorText: this.props.t('changePinFlow.mismatch'),
      })
      return
    }
    await this.saveNewPin()
  }

  saveNewPin = async () => {
    this.setState({ changeStep: 'saving' })
    let updated = false
    try {
      updated = !!(await updatePin(this.props.account, this.state.oldPin, this.state.pin2))
    } catch (error) {
      Logger.warn('PincodeSet@saveNewPin', 'updatePin failed', error)
    }
    if (updated) {
      AppAnalytics.track(SettingsEvents.change_pin_new_pin_confirmed)
      this.setState({ changeStep: 'done', oldPin: '', pin1: '', pin2: '' })
    } else {
      AppAnalytics.track(SettingsEvents.change_pin_new_pin_error)
      this.setState({ changeStep: 'failed' })
    }
  }

  backToCurrentStep = () => {
    this.setState({
      changeStep: 'current',
      currentPin: '',
      oldPin: '',
      pin1: '',
      pin2: '',
      errorText: null,
      resumed: false,
    })
  }

  backToNewStep = () => {
    this.setState({ changeStep: 'new', pin1: '', pin2: '', errorText: null, resumed: false })
  }

  renderChangePin() {
    const { t } = this.props
    const { changeStep, errorText, currentPin, pin1, pin2, resumed } = this.state
    const stepNumber = changeStep === 'current' ? 1 : changeStep === 'new' ? 2 : 3
    const stepMarker = <StepProgress step={stepNumber} totalSteps={3} />

    switch (changeStep) {
      case 'current':
        return (
          <Pincode
            header={stepMarker}
            title={t('changePinFlow.currentTitle')}
            subtitle={t('changePinFlow.currentSubtitle')}
            errorText={errorText}
            pin={currentPin}
            onChangePin={this.onChangeCurrentPin}
            onCompletePin={this.onCompleteCurrentPin}
            onClose={this.exitChangePin}
            honorPinLock
          />
        )
      case 'new':
        return (
          <Pincode
            header={stepMarker}
            title={t('changePinFlow.newTitle')}
            subtitle={resumed ? t('changePinFlow.resumed') : t('changePinFlow.newSubtitle')}
            errorText={errorText}
            pin={pin1}
            onChangePin={this.onChangeNewPin}
            onCompletePin={this.onCompleteNewPin}
            onBack={this.backToCurrentStep}
            onClose={this.exitChangePin}
          />
        )
      case 'repeat':
        return (
          <Pincode
            header={stepMarker}
            title={t('changePinFlow.repeatTitle')}
            subtitle={resumed ? t('changePinFlow.resumed') : t('changePinFlow.repeatSubtitle')}
            errorText={errorText}
            pin={pin2}
            onChangePin={this.onChangeRepeatPin}
            onCompletePin={this.onCompleteRepeatPin}
            onBack={this.backToNewStep}
            onClose={this.exitChangePin}
          />
        )
      case 'saving':
        return (
          <View style={styles.stateContainer}>
            <StateCard variant="loading" title={t('changePinFlow.savingTitle')} />
          </View>
        )
      case 'done':
        return (
          <View style={styles.resultContainer}>
            <View style={styles.stateContainer}>
              <StateCard
                variant="success"
                title={t('changePinFlow.doneTitle')}
                subtitle={t('changePinFlow.doneBody')}
                testID="ChangePin/Done"
              />
            </View>
            <StickyCtaBottom>
              <Button
                text={t('done')}
                onPress={() => navigateBack()}
                size={BtnSizes.FULL}
                type={BtnTypes.PRIMARY}
                testID="ChangePin/DoneButton"
              />
            </StickyCtaBottom>
          </View>
        )
      case 'failed':
        return (
          <View style={styles.resultContainer}>
            <View style={styles.stateContainer}>
              <StateCard
                variant="error"
                title={t('changePinFlow.failedTitle')}
                subtitle={t('changePinFlow.failedBody')}
                testID="ChangePin/Failed"
              />
            </View>
            <StickyCtaBottom>
              <Button
                text={t('common.retry')}
                onPress={this.saveNewPin}
                size={BtnSizes.FULL}
                type={BtnTypes.PRIMARY}
                testID="ChangePin/Retry"
              />
              <Button
                text={t('cancel')}
                onPress={this.exitChangePin}
                size={BtnSizes.FULL}
                type={BtnTypes.TERTIARY}
                style={styles.secondaryButton}
                testID="ChangePin/Cancel"
              />
            </StickyCtaBottom>
          </View>
        )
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
    if (!this.isChangingPin()) {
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
        {this.renderChangePin()}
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
  resultContainer: {
    flex: 1,
    justifyContent: 'space-between',
  },
  stateContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
  secondaryButton: {
    marginTop: Spacing.Smallest8,
  },
})

export default connect<StateProps, DispatchProps, {}, RootState>(
  mapStateToProps,
  mapDispatchToProps
)(withTranslation<Props>()(PincodeSet))
