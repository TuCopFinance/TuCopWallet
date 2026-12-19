import { fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import BackupPhrase from 'src/backup/BackupPhrase'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockAccount, mockTwelveWordMnemonic } from 'test/values'

const mockGetStoredMnemonic = jest.fn()
jest.mock('src/backup/utils', () => ({
  ...(jest.requireActual('src/backup/utils') as any),
  getStoredMnemonic: () => mockGetStoredMnemonic(),
}))

describe('BackupPhrase', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGetStoredMnemonic.mockResolvedValue(mockTwelveWordMnemonic)
  })

  it('needs the checkbox before continuing to the quiz', async () => {
    const { getByTestId, getByText, queryByText } = render(
      <Provider store={createMockStore({ web3: { account: mockAccount } })}>
        <BackupPhrase {...getMockStackScreenProps(Screens.BackupPhrase, { origin: 'settings' })} />
      </Provider>
    )

    expect(getByText('backupFlow.write.title')).toBeTruthy()
    expect(getByTestId('StepProgress')).toBeTruthy()
    expect(getByText('backupFlow.write.checkHint')).toBeTruthy()
    expect(getByTestId('backupKeyContinue')).toBeDisabled()

    fireEvent.press(getByTestId('backupKeySavedSwitch'))
    expect(queryByText('backupFlow.write.checkHint')).toBeNull()
    await waitFor(() => expect(getByTestId('backupKeyContinue')).toBeEnabled())
    fireEvent.press(getByTestId('backupKeyContinue'))
    expect(navigate).toHaveBeenCalledWith(Screens.BackupQuiz, {
      isAccountRemoval: false,
      origin: 'settings',
      revokePhone: undefined,
    })
  })

  it('shows only the phrase when the backup is already done', () => {
    const { queryByTestId } = render(
      <Provider store={createMockStore({ account: { backupCompleted: true } })}>
        <BackupPhrase {...getMockStackScreenProps(Screens.BackupPhrase)} />
      </Provider>
    )
    expect(queryByTestId('backupKeyContinue')).toBeNull()
  })

  it('still renders when the mnemonic is missing', () => {
    mockGetStoredMnemonic.mockResolvedValueOnce(null)
    const { getByText } = render(
      <Provider store={createMockStore()}>
        <BackupPhrase {...getMockStackScreenProps(Screens.BackupPhrase)} />
      </Provider>
    )
    expect(getByText('backupFlow.write.title')).toBeTruthy()
  })

  it('in account removal compares without checkbox or copy and goes to the quiz', async () => {
    const { getByTestId, getByText, queryByTestId } = render(
      <Provider
        store={createMockStore({
          account: { backupCompleted: true },
          web3: { account: mockAccount },
        })}
      >
        <BackupPhrase
          {...getMockStackScreenProps(Screens.BackupPhrase, {
            isAccountRemoval: true,
            revokePhone: true,
          })}
        />
      </Provider>
    )

    expect(getByText('walletRemoval.compare.title')).toBeTruthy()
    expect(queryByTestId('backupKeySavedSwitch')).toBeNull()
    expect(queryByTestId('BackupPhrase/Copy')).toBeNull()
    await waitFor(() => expect(getByTestId('backupKeyContinue')).toBeEnabled())
    fireEvent.press(getByTestId('backupKeyContinue'))
    expect(navigate).toHaveBeenCalledWith(Screens.BackupQuiz, {
      isAccountRemoval: true,
      origin: undefined,
      revokePhone: true,
    })

    fireEvent.press(getByTestId('BackupPhrase/CancelRemoval'))
    expect(navigate).toHaveBeenCalledWith(Screens.SecuritySubmenu)
  })
})
