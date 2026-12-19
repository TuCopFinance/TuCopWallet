import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import BackupIntroduction from 'src/backup/BackupIntroduction'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

describe('BackupIntroduction', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('explains the phrase and starts the save flow with its origin', () => {
    const { getByText, getByTestId } = render(
      <Provider store={createMockStore({})}>
        <BackupIntroduction
          {...getMockStackScreenProps(Screens.BackupIntroduction, { origin: 'settings' })}
        />
      </Provider>
    )

    expect(getByText('backupFlow.intro.title')).toBeTruthy()
    expect(getByTestId('StepProgress')).toBeTruthy()
    fireEvent.press(getByTestId('SetUpAccountKey'))
    expect(navigate).toHaveBeenCalledWith(Screens.BackupPhrase, { origin: 'settings' })

    fireEvent.press(getByTestId('BackupIntroduction/Later'))
    expect(navigateBack).toHaveBeenCalled()
  })

  it('asks for privacy before showing the saved phrase', () => {
    const { getByTestId, queryByTestId } = render(
      <Provider store={createMockStore({ account: { backupCompleted: true } })}>
        <BackupIntroduction {...getMockStackScreenProps(Screens.BackupIntroduction)} />
      </Provider>
    )

    expect(getByTestId('BackupIntroduction/Privacy')).toBeTruthy()
    expect(queryByTestId('RecoveryPhraseContainer')).toBeNull()

    fireEvent.press(getByTestId('BackupIntroduction/Show'))
    expect(getByTestId('RecoveryPhraseContainer')).toBeTruthy()
    expect(getByTestId('BackupIntroduction/HowToSave')).toBeTruthy()

    fireEvent.press(getByTestId('BackupIntroduction/Done'))
    expect(navigateBack).toHaveBeenCalled()
  })

  it('cancel on the privacy step goes back without showing the words', () => {
    const { getByTestId, queryByTestId } = render(
      <Provider store={createMockStore({ account: { backupCompleted: true } })}>
        <BackupIntroduction {...getMockStackScreenProps(Screens.BackupIntroduction)} />
      </Provider>
    )
    fireEvent.press(getByTestId('BackupIntroduction/Cancel'))
    expect(navigateBack).toHaveBeenCalled()
    expect(queryByTestId('RecoveryPhraseContainer')).toBeNull()
  })
})
