import { fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import BackupQuiz, {
  BackupQuiz as BackupQuizRaw,
  formatPositionList,
  getWrongIndexes,
  navOptionsForQuiz,
} from 'src/backup/BackupQuiz'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { goToNextOnboardingScreen } from 'src/onboarding/steps'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore, getMockI18nProps, getMockStackScreenProps } from 'test/utils'
import { mockAccount, mockOnboardingProps, mockTwelveWordMnemonic } from 'test/values'

jest.mock('lodash', () => ({
  ...(jest.requireActual('lodash') as any),
  shuffle: jest.fn((array) => array),
}))

const mockGetStoredMnemonic = jest.fn(() => mockTwelveWordMnemonic)
jest.mock('src/backup/utils', () => ({
  ...(jest.requireActual('src/backup/utils') as any),
  getStoredMnemonic: () => mockGetStoredMnemonic(),
}))
jest.mock('src/onboarding/steps', () => ({
  ...(jest.requireActual('src/onboarding/steps') as any),
  goToNextOnboardingScreen: jest.fn(),
}))

const words = mockTwelveWordMnemonic.split(' ')

function renderRaw(
  params: {
    isAccountRemoval?: boolean
    origin?: 'onboarding' | 'settings'
    revokePhone?: boolean
  } = {}
) {
  const store = createMockStore()
  const props = {
    setBackupCompleted: jest.fn(),
    recoveryPhraseInOnboardingCompleted: jest.fn(),
    showError: jest.fn(),
  }
  const tree = render(
    <Provider store={store}>
      <BackupQuizRaw
        {...getMockStackScreenProps(Screens.BackupQuiz, params)}
        {...props}
        account={mockAccount}
        onboardingProps={mockOnboardingProps}
        {...getMockI18nProps()}
      />
    </Provider>
  )
  return { ...tree, props }
}

async function placeWords(tree: ReturnType<typeof renderRaw>, chosen: string[] = words) {
  for (const word of chosen) {
    await waitFor(() => tree.getByTestId(`backupQuiz/${word}`))
    fireEvent.press(tree.getByTestId(`backupQuiz/${word}`))
  }
}

describe('BackupQuiz', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useRealTimers()
  })

  it('renders the slots grid and asks for the first word', async () => {
    const tree = renderRaw()
    await waitFor(() => tree.getByTestId('BackupQuiz/Slots/Cell-11'))
    expect(tree.getByText('backupQuiz.v5.whichWord, {"number":1}')).toBeTruthy()
    expect(tree.queryByTestId('BackupQuiz/DeleteLast')).toBeNull()
    expect(tree.queryByTestId('QuizSubmit')).toBeNull()
  })

  it('puts a chosen word in the next slot and can delete the last one', async () => {
    const tree = renderRaw()
    await placeWords(tree, [words[0]])
    expect(tree.getByTestId('BackupQuiz/Slots/Cell-0').props.accessibilityLabel).toBe(
      `1 ${words[0]}`
    )
    expect(tree.getByText('backupQuiz.v5.whichWord, {"number":2}')).toBeTruthy()

    fireEvent.press(tree.getByTestId('BackupQuiz/DeleteLast'))
    expect(tree.getByTestId('BackupQuiz/Slots/Cell-0').props.accessibilityLabel).toBe('1 ')
    expect(tree.getByTestId(`backupQuiz/${words[0]}`)).toBeTruthy()
  })

  it('goes to BackupComplete with its origin when saving from Ajustes', async () => {
    const tree = renderRaw({ origin: 'settings' })
    await placeWords(tree)
    expect(tree.getByText('backupQuiz.v5.reviewTitle')).toBeTruthy()
    expect(tree.getByTestId('StepProgress')).toBeTruthy()
    jest.useFakeTimers()
    fireEvent.press(tree.getByTestId('QuizSubmit'))
    jest.advanceTimersByTime(2000)
    expect(tree.props.setBackupCompleted).toHaveBeenCalled()
    expect(tree.props.recoveryPhraseInOnboardingCompleted).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(Screens.BackupComplete, { origin: 'settings' })
  })

  it('goes to the removal confirm step when removing the wallet', async () => {
    const tree = renderRaw({ isAccountRemoval: true, revokePhone: true })
    await placeWords(tree)
    jest.useFakeTimers()
    fireEvent.press(tree.getByTestId('QuizSubmit'))
    jest.advanceTimersByTime(2000)
    expect(tree.props.setBackupCompleted).toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(Screens.WalletRemovalConfirm, { revokePhone: true })
    expect(navigate).not.toHaveBeenCalledWith(Screens.BackupComplete, expect.anything())
  })

  it('lets the user cancel the removal from the quiz', async () => {
    const tree = renderRaw({ isAccountRemoval: true })
    await waitFor(() => tree.getByTestId('BackupQuiz/CancelRemoval'))
    fireEvent.press(tree.getByTestId('BackupQuiz/CancelRemoval'))
    expect(navigate).toHaveBeenCalledWith(Screens.SecuritySubmenu)
  })

  it('finishes onboarding instead of BackupComplete when it comes from onboarding', async () => {
    const tree = renderRaw({ origin: 'onboarding' })
    await placeWords(tree)
    expect(tree.getByTestId('StepProgress')).toBeTruthy()
    jest.useFakeTimers()
    fireEvent.press(tree.getByTestId('QuizSubmit'))
    jest.advanceTimersByTime(2000)
    expect(tree.props.setBackupCompleted).toHaveBeenCalled()
    expect(tree.props.recoveryPhraseInOnboardingCompleted).toHaveBeenCalled()
    expect(goToNextOnboardingScreen).toHaveBeenCalledWith({
      firstScreenInCurrentStep: Screens.ProtectWallet,
      onboardingProps: mockOnboardingProps,
    })
    expect(navigate).not.toHaveBeenCalledWith(Screens.BackupComplete, expect.anything())
  })

  it('marks the wrong words and fixes from the first wrong one', async () => {
    const tree = renderRaw({ origin: 'onboarding' })
    // Swap words 5 and 6 (both in the first block of six buttons).
    const chosen = [...words]
    ;[chosen[4], chosen[5]] = [chosen[5], chosen[4]]
    await placeWords(tree, chosen)
    jest.useFakeTimers()
    fireEvent.press(tree.getByTestId('QuizSubmit'))
    jest.advanceTimersByTime(2000)

    await waitFor(() => tree.getByTestId('BackupQuiz/FixFrom'))
    expect(tree.props.setBackupCompleted).not.toHaveBeenCalled()
    expect(
      tree.getByText('backupQuiz.v5.wrongTitle, {"count":2,"list":"5 backupQuiz.v5.and 6"}')
    ).toBeTruthy()
    expect(tree.getByText('backupQuiz.v5.fixFrom, {"number":5}')).toBeTruthy()

    fireEvent.press(tree.getByTestId('BackupQuiz/FixFrom'))
    expect(tree.getByText('backupQuiz.v5.whichWord, {"number":5}')).toBeTruthy()
    expect(tree.getByTestId('BackupQuiz/Slots/Cell-3').props.accessibilityLabel).toBe(
      `4 ${words[3]}`
    )
    expect(tree.getByTestId('BackupQuiz/Slots/Cell-4').props.accessibilityLabel).toBe('5 ')
    expect(tree.getByTestId(`backupQuiz/${words[4]}`)).toBeTruthy()
  })

  it('goes back to the phrase from the failed state', async () => {
    const tree = renderRaw({ origin: 'onboarding' })
    await placeWords(tree, [...words.slice(0, 10), words[11], words[10]])
    jest.useFakeTimers()
    fireEvent.press(tree.getByTestId('QuizSubmit'))
    jest.advanceTimersByTime(2000)
    await waitFor(() => tree.getByTestId('BackupQuiz/SeePhraseAgain'))
    fireEvent.press(tree.getByTestId('BackupQuiz/SeePhraseAgain'))
    expect(navigateBack).toHaveBeenCalled()
  })

  it('skips verification only after confirming in the sheet', async () => {
    const tree = renderRaw({ origin: 'onboarding' })
    await waitFor(() => tree.getByTestId('BackupQuiz/Skip'))
    fireEvent.press(tree.getByTestId('BackupQuiz/Skip'))
    fireEvent.press(tree.getByTestId('BackupQuiz/KeepVerifying'))
    expect(tree.props.setBackupCompleted).not.toHaveBeenCalled()

    fireEvent.press(tree.getByTestId('BackupQuiz/SkipAndFinish'))
    // Skipping finishes onboarding but the phrase is not verified: the Inicio reminder stays.
    expect(tree.props.setBackupCompleted).not.toHaveBeenCalled()
    expect(tree.props.recoveryPhraseInOnboardingCompleted).toHaveBeenCalled()
    expect(goToNextOnboardingScreen).toHaveBeenCalled()
  })

  it('offers no skip outside onboarding', async () => {
    const tree = renderRaw({ isAccountRemoval: true })
    await waitFor(() => tree.getByTestId('BackupQuiz/Title'))
    expect(tree.queryByTestId('BackupQuiz/Skip')).toBeNull()
    expect(navigate).not.toHaveBeenCalledWith(Screens.BackupComplete, expect.anything())
  })

  it('keeps the cancel header outside onboarding', () => {
    const store = createMockStore()
    const { getAllByTestId, getByText } = render(
      <Provider store={store}>
        <MockedNavigator component={BackupQuiz} options={navOptionsForQuiz} />
      </Provider>
    )
    // The native header config also mounts the hidden native copy of headerLeft;
    // the visible one is drawn by StackHeader, after it.
    const cancelButtons = getAllByTestId('CancelButton')
    fireEvent.press(cancelButtons[cancelButtons.length - 1])
    expect(getByText('backupFlow.leave.title')).toBeTruthy()
  })

  it('cancel in account removal goes back to security settings', () => {
    const store = createMockStore()
    const { getAllByTestId } = render(
      <Provider store={store}>
        <MockedNavigator
          component={BackupQuiz}
          options={navOptionsForQuiz}
          params={{ isAccountRemoval: true }}
        />
      </Provider>
    )
    // The native header config also mounts the hidden native copy of headerLeft;
    // the visible one is drawn by StackHeader, after it.
    const cancelButtons = getAllByTestId('CancelButton')
    fireEvent.press(cancelButtons[cancelButtons.length - 1])
    expect(navigate).toHaveBeenCalledWith(Screens.SecuritySubmenu)
  })
})

describe('quiz helpers', () => {
  it('finds the wrong positions', () => {
    expect(getWrongIndexes([{ word: 'a' }, { word: 'x' }, { word: 'c' }], 'a b c')).toEqual([1])
    expect(getWrongIndexes([{ word: 'a' }, { word: 'b' }], 'a b')).toEqual([])
  })

  it('joins positions with the conjunction', () => {
    expect(formatPositionList([5], 'y')).toBe('5')
    expect(formatPositionList([5, 6], 'y')).toBe('5 y 6')
    expect(formatPositionList([2, 5, 6], 'y')).toBe('2, 5 y 6')
  })
})
