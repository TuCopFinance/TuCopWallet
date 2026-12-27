import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { chunk, flatMap, shuffle } from 'lodash'
import * as React from 'react'
import { WithTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { connect } from 'react-redux'
import { recoveryPhraseInOnboardingCompleted, setBackupCompleted } from 'src/account/actions'
import { showError } from 'src/alert/actions'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import { BackQuizProgress } from 'src/analytics/types'
import CancelConfirm from 'src/backup/CancelConfirm'
import PhraseWordGrid from 'src/backup/PhraseWordGrid'
import { getStoredMnemonic, onGetMnemonicFail } from 'src/backup/utils'
import BackButton from 'src/components/BackButton'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import CancelButton from 'src/components/CancelButton'
import DevSkipButton from 'src/components/DevSkipButton'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Touchable from 'src/components/Touchable'
import i18n, { withTranslation } from 'src/i18n'
import Backspace from 'src/icons/auth/Backspace'
import { emptyHeader } from 'src/navigator/Headers'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { BackupOrigin, StackParamList } from 'src/navigator/types'
import {
  getRegistrationStep,
  goToNextOnboardingScreen,
  OnboardingProps,
  onboardingPropsSelector,
  QUIZ_ONBOARDING_STEP,
} from 'src/onboarding/steps'
import { RootState } from 'src/redux/reducers'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'
import { currentAccountSelector } from 'src/web3/selectors'

const TAG = 'backup/BackupQuiz'

const MNEMONIC_BUTTONS_TO_DISPLAY = 6

// miliseconds to wait until showing success or failure
const CHECKING_DURATION = 1.8 * 1000

export enum Mode {
  Entering,
  Checking,
  Failed,
}

interface State {
  mode: Mode
  mnemonic: string
  mnemonicLength: number
  mnemonicWords: string[]
  userChosenWords: Array<{
    word: string
    index: number
  }>
}

interface StateProps {
  account: string | null
  onboardingProps: OnboardingProps
}

interface DispatchProps {
  setBackupCompleted: typeof setBackupCompleted
  recoveryPhraseInOnboardingCompleted: typeof recoveryPhraseInOnboardingCompleted
  showError: typeof showError
}

type OwnProps = NativeStackScreenProps<StackParamList, Screens.BackupQuiz>

type Props = WithTranslation & StateProps & DispatchProps & OwnProps

const mapStateToProps = (state: RootState): StateProps => {
  return {
    account: currentAccountSelector(state),
    onboardingProps: onboardingPropsSelector(state),
  }
}

export const navOptionsForQuiz = ({ route }: OwnProps) => {
  if (route.params?.origin === 'onboarding') {
    return {
      ...emptyHeader,
      headerLeft: () => <BackButton />,
      headerTitle: i18n.t('createWallet.headerV5'),
    }
  }
  const isAccountRemoval = route.params?.isAccountRemoval
  return {
    ...emptyHeader,
    headerLeft: () => {
      return isAccountRemoval ? (
        <CancelButton
          onCancel={() => navigate(Screens.SecuritySubmenu)}
          style={styles.cancelButton}
        />
      ) : (
        <CancelConfirm screen={TAG} origin={route.params?.origin as BackupOrigin | undefined} />
      )
    },
    headerTitle: i18n.t(`headerTitle`),
  }
}

/** 0-based positions where the chosen word differs from the phrase. */
export function getWrongIndexes(chosenWords: Array<{ word: string }>, mnemonic: string) {
  const words = mnemonic.split(' ')
  return chosenWords.flatMap((chosen, i) => (chosen.word !== words[i] ? [i] : []))
}

/** "5", "5 y 6", "2, 5 y 6" from 1-based positions. */
export function formatPositionList(positions: number[], conjunction: string) {
  if (positions.length <= 1) {
    return positions.join('')
  }
  return `${positions.slice(0, -1).join(', ')} ${conjunction} ${positions[positions.length - 1]}`
}

export class BackupQuiz extends React.Component<Props, State> {
  state: State = {
    mnemonic: '',
    mnemonicLength: 0,
    mnemonicWords: [],
    userChosenWords: [],
    mode: Mode.Entering,
  }

  skipSheetRef = React.createRef<BottomSheetModalRefType>()

  componentDidMount = async () => {
    await this.retrieveMnemonic()
    AppAnalytics.track(OnboardingEvents.backup_quiz_start)
  }

  isOnboarding = () => this.props.route.params?.origin === 'onboarding'

  retrieveMnemonic = async () => {
    const mnemonic = await getStoredMnemonic(this.props.account)
    if (mnemonic) {
      const shuffledMnemonic = getShuffledWordSet(mnemonic)

      this.setState({
        mnemonic,
        mnemonicWords: shuffledMnemonic,
        mnemonicLength: shuffledMnemonic.length,
      })
    } else {
      onGetMnemonicFail(this.props.showError, 'BackupQuiz')
    }
  }

  onPressMnemonicWord = (word: string, index: number) => {
    const { mnemonicWords, userChosenWords } = this.state
    const mnemonicWordsUpdated = [...mnemonicWords]
    mnemonicWordsUpdated.splice(index, 1)

    const newUserChosenWords = [...userChosenWords, { word, index }]

    this.setState({
      mnemonicWords: mnemonicWordsUpdated,
      userChosenWords: newUserChosenWords,
    })

    AppAnalytics.track(OnboardingEvents.backup_quiz_progress, {
      action: BackQuizProgress.word_chosen,
    })
  }

  onPressBackspace = () => {
    const { mnemonicWords, userChosenWords } = this.state

    if (!userChosenWords.length) {
      return
    }

    const userChosenWordsUpdated = [...userChosenWords]
    const lastWord = userChosenWordsUpdated.pop()
    const mnemonicWordsUpdated = [...mnemonicWords]
    mnemonicWordsUpdated.splice(lastWord!.index, 0, lastWord!.word)

    this.setState({
      mnemonicWords: mnemonicWordsUpdated,
      userChosenWords: userChosenWordsUpdated,
      mode: Mode.Entering,
    })

    AppAnalytics.track(OnboardingEvents.backup_quiz_progress, {
      action: BackQuizProgress.backspace,
    })
  }

  // Returns the words from the end down to the given 1-based position to the pool, in the
  // reverse order they were placed, so each goes back to the slot it came from.
  onPressFixFrom = (position: number) => {
    const userChosenWords = [...this.state.userChosenWords]
    const mnemonicWords = [...this.state.mnemonicWords]
    while (userChosenWords.length >= position) {
      const lastWord = userChosenWords.pop()!
      mnemonicWords.splice(lastWord.index, 0, lastWord.word)
    }
    this.setState({ userChosenWords, mnemonicWords, mode: Mode.Entering })
    AppAnalytics.track(OnboardingEvents.backup_quiz_progress, {
      action: BackQuizProgress.backspace,
    })
  }

  finishOnboarding = () => {
    this.props.recoveryPhraseInOnboardingCompleted()
    goToNextOnboardingScreen({
      firstScreenInCurrentStep: Screens.ProtectWallet,
      onboardingProps: this.props.onboardingProps,
    })
  }

  finish = () => {
    this.props.setBackupCompleted()
    if (this.isOnboarding()) {
      this.finishOnboarding()
      return
    }
    const params = this.props.route.params
    if (params?.isAccountRemoval) {
      navigate(Screens.WalletRemovalConfirm, { revokePhone: !!params.revokePhone })
      return
    }
    navigate(Screens.BackupComplete, { origin: params?.origin as BackupOrigin | undefined })
  }

  onPressCancelRemoval = () => {
    navigate(Screens.SecuritySubmenu)
  }

  afterCheck = async () => {
    const { userChosenWords, mnemonicLength } = this.state
    const mnemonic = this.state.mnemonic
    const lengthsMatch = userChosenWords.length === mnemonicLength

    if (lengthsMatch && contentMatches(userChosenWords, mnemonic)) {
      Logger.debug(TAG, 'Backup quiz passed')
      AppAnalytics.track(OnboardingEvents.backup_quiz_complete)
      this.finish()
    } else {
      Logger.debug(TAG, 'Backup quiz failed')
      this.setState({ mode: Mode.Failed })
      AppAnalytics.track(OnboardingEvents.backup_quiz_incorrect)
    }
  }

  onPressSubmit = () => {
    this.setState({ mode: Mode.Checking })
    setTimeout(this.afterCheck, CHECKING_DURATION)
  }

  // Skipping never sets backupCompleted: only a passed quiz does.
  onScreenSkip = () => {
    Logger.debug(TAG, 'Skipping backup quiz')
    if (this.isOnboarding()) {
      this.finishOnboarding()
    } else {
      navigateBack()
    }
  }

  onPressSkipVerification = () => {
    this.skipSheetRef.current?.snapToIndex(0)
  }

  onPressKeepVerifying = () => {
    this.skipSheetRef.current?.close()
  }

  onPressSkipAndFinish = () => {
    Logger.debug(TAG, 'User chose to skip backup quiz')
    this.skipSheetRef.current?.close()
    this.finishOnboarding()
  }

  renderHeading(isQuizComplete: boolean, wrongIndexes: number[]) {
    const { t } = this.props
    const { mode, userChosenWords } = this.state
    if (mode === Mode.Failed) {
      const list = formatPositionList(
        wrongIndexes.map((i) => i + 1),
        t('backupQuiz.v5.and')
      )
      return (
        <>
          <Text style={styles.title} testID="BackupQuiz/Title">
            {t('backupQuiz.v5.wrongTitle', { count: wrongIndexes.length, list })}
          </Text>
          <Text style={styles.errorBody}>{t('backupQuiz.v5.wrongBody')}</Text>
        </>
      )
    }
    if (isQuizComplete) {
      return (
        <>
          <Text style={styles.title} testID="BackupQuiz/Title">
            {t('backupQuiz.v5.reviewTitle')}
          </Text>
          <Text style={styles.body}>{t('backupQuiz.v5.reviewBody')}</Text>
        </>
      )
    }
    return (
      <>
        <Text style={styles.title} testID="BackupQuiz/Title">
          {t('backupQuiz.v5.whichWord', { number: userChosenWords.length + 1 })}
        </Text>
        <Text style={styles.body}>{t('backupQuiz.v5.tapInOrder')}</Text>
      </>
    )
  }

  render() {
    const { t } = this.props
    const { mnemonicWords: mnemonicWordButtons, userChosenWords, mnemonicLength, mode } = this.state
    const isQuizComplete = userChosenWords.length === mnemonicLength && mnemonicLength !== 0
    const mnemonicWordsToDisplay = mnemonicWordButtons.slice(0, MNEMONIC_BUTTONS_TO_DISPLAY)
    const wrongIndexes =
      mode === Mode.Failed ? getWrongIndexes(userChosenWords, this.state.mnemonic) : []
    const slots = Array.from({ length: mnemonicLength }, (_, i) => userChosenWords[i]?.word ?? null)
    const isAccountRemoval = this.props.route.params?.isAccountRemoval ?? false
    const registrationStep = this.isOnboarding()
      ? getRegistrationStep(QUIZ_ONBOARDING_STEP, this.props.onboardingProps)
      : { step: 3, totalSteps: isAccountRemoval ? 4 : 3 }

    return (
      <View style={styles.container}>
        <DevSkipButton onSkip={this.onScreenSkip} />
        <ScrollView contentContainerStyle={styles.scrollContainer}>
          {registrationStep && (
            <StepProgress step={registrationStep.step} totalSteps={registrationStep.totalSteps} />
          )}
          {this.renderHeading(isQuizComplete, wrongIndexes)}
          <PhraseWordGrid words={slots} wrongIndexes={wrongIndexes} testID="BackupQuiz/Slots" />
          {!isQuizComplete && (
            <View style={styles.mnemonicButtonsContainer}>
              {mnemonicWordsToDisplay.map((word, index) => (
                <Word key={word} word={word} index={index} onPressWord={this.onPressMnemonicWord} />
              ))}
            </View>
          )}
          {userChosenWords.length > 0 && mode === Mode.Entering && (
            <Touchable
              onPress={this.onPressBackspace}
              style={styles.deleteLast}
              testID="BackupQuiz/DeleteLast"
            >
              <View style={styles.deleteLastContent}>
                <Backspace color={Colors.primary} />
                <Text style={styles.linkText}>{t('backupQuiz.v5.deleteLast')}</Text>
              </View>
            </Touchable>
          )}
        </ScrollView>
        <StickyCtaBottom>
          {mode === Mode.Failed && wrongIndexes.length > 0 && (
            <>
              <Button
                onPress={() => this.onPressFixFrom(wrongIndexes[0] + 1)}
                text={t('backupQuiz.v5.fixFrom', { number: wrongIndexes[0] + 1 })}
                size={BtnSizes.FULL}
                type={BtnTypes.PRIMARY}
                testID="BackupQuiz/FixFrom"
              />
              <Button
                onPress={navigateBack}
                text={t('backupQuiz.v5.seePhraseAgain')}
                size={BtnSizes.FULL}
                type={BtnTypes.SECONDARY}
                testID="BackupQuiz/SeePhraseAgain"
              />
            </>
          )}
          {isQuizComplete && mode !== Mode.Failed && (
            <Button
              onPress={this.onPressSubmit}
              text={t('confirm')}
              showLoading={mode === Mode.Checking}
              disabled={mode === Mode.Checking}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              testID="QuizSubmit"
            />
          )}
          {isAccountRemoval && (
            <Touchable
              onPress={this.onPressCancelRemoval}
              style={styles.skipButton}
              testID="BackupQuiz/CancelRemoval"
            >
              <Text style={styles.linkText}>{t('walletRemoval.quizCancel')}</Text>
            </Touchable>
          )}
          {this.isOnboarding() && (
            <Touchable
              onPress={this.onPressSkipVerification}
              style={styles.skipButton}
              testID="BackupQuiz/Skip"
            >
              <Text style={styles.linkText}>{t('backupQuiz.v5.skip')}</Text>
            </Touchable>
          )}
        </StickyCtaBottom>
        <BottomSheet
          forwardedRef={this.skipSheetRef}
          title={t('backupQuizSkip.v5.title')}
          testId="BackupQuiz/SkipSheet"
        >
          <Text style={styles.sheetBody}>{t('backupQuizSkip.v5.body')}</Text>
          <View style={styles.sheetButtons}>
            <Button
              onPress={this.onPressKeepVerifying}
              text={t('backupQuizSkip.v5.keepVerifying')}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              testID="BackupQuiz/KeepVerifying"
            />
            <Button
              onPress={this.onPressSkipAndFinish}
              text={t('backupQuizSkip.v5.skipAndFinish')}
              size={BtnSizes.FULL}
              type={BtnTypes.SECONDARY}
              testID="BackupQuiz/SkipAndFinish"
            />
          </View>
        </BottomSheet>
      </View>
    )
  }
}

interface WordProps {
  word: string
  index: number
  onPressWord: (word: string, index: number) => void
}

const Word = React.memo(function _Word({ word, index, onPressWord }: WordProps) {
  const onPressMnemonicWord = React.useCallback(() => {
    onPressWord(word, index)
  }, [word, index])

  return (
    <View key={'mnemonic-button-' + word} style={styles.wordButtonRim}>
      <Touchable
        style={styles.wordButton}
        onPress={onPressMnemonicWord}
        testID={`backupQuiz/${word}`}
      >
        <Text style={styles.wordButtonText}>{word}</Text>
      </Touchable>
    </View>
  )
})

interface Content {
  word: string
  index: number
}

function contentMatches(userChosenWords: Content[], mnemonic: string) {
  return userChosenWords.map((w) => w.word).join(' ') === mnemonic
}

function getShuffledWordSet(mnemonic: string) {
  return flatMap(
    chunk(mnemonic.split(' '), MNEMONIC_BUTTONS_TO_DISPLAY).map((mnemonicChunk) =>
      shuffle(mnemonicChunk)
    )
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  scrollContainer: {
    flexGrow: 1,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  body: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  errorBody: {
    ...typeScale.bodyMedium,
    color: Colors.errorDark,
  },
  mnemonicButtonsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: Spacing.Smallest8,
    marginTop: Spacing.Smallest8,
  },
  wordButtonRim: {
    width: '31.5%',
    borderRadius: 100,
    borderWidth: 1.5,
    borderColor: Colors.primary,
    overflow: 'hidden',
  },
  wordButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Smallest8,
  },
  wordButtonText: {
    ...typeScale.labelSemiBoldSmall,
    textAlign: 'center',
    color: Colors.primary,
  },
  deleteLast: {
    alignSelf: 'center',
  },
  deleteLastContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
    minHeight: 44,
  },
  linkText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  cancelButton: {
    color: Colors.gray4,
  },
  skipButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  sheetBody: {
    ...typeScale.bodySmall,
    color: Colors.black,
    marginTop: Spacing.Smallest8,
  },
  sheetButtons: {
    gap: Spacing.Smallest8,
    marginTop: Spacing.Thick24,
  },
})

export default connect<StateProps, DispatchProps, OwnProps, RootState>(mapStateToProps, {
  setBackupCompleted,
  recoveryPhraseInOnboardingCompleted,
  showError,
})(withTranslation<Props>()(BackupQuiz))
