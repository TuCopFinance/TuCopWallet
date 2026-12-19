import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import BackupComplete from 'src/backup/BackupComplete'
import { navigate, navigateHome, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

const store = () => createMockStore({ account: { backupCompleted: true } })

describe('BackupComplete', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows the saved state and waits for Listo', () => {
    const { getByText, getByTestId } = render(
      <Provider store={store()}>
        <BackupComplete {...getMockStackScreenProps(Screens.BackupComplete)} />
      </Provider>
    )
    expect(getByTestId('BackupComplete')).toBeTruthy()
    expect(getByText('backupFlow.done.title')).toBeTruthy()
    expect(navigateHome).not.toHaveBeenCalled()
  })

  it('returns to Security when the backup started in Ajustes', () => {
    const { getByTestId } = render(
      <Provider store={store()}>
        <BackupComplete
          {...getMockStackScreenProps(Screens.BackupComplete, { origin: 'settings' })}
        />
      </Provider>
    )
    fireEvent.press(getByTestId('BackupComplete/Done'))
    expect(navigate).toHaveBeenCalledWith(Screens.SecuritySubmenu)
    expect(AppAnalytics.track).toHaveBeenCalledWith('backup_complete')
  })

  it('goes home for any other origin', () => {
    const { getByTestId } = render(
      <Provider store={store()}>
        <BackupComplete {...getMockStackScreenProps(Screens.BackupComplete)} />
      </Provider>
    )
    fireEvent.press(getByTestId('BackupComplete/Done'))
    expect(navigateHome).toHaveBeenCalledWith()
  })

  it('forwards an old account removal call to the confirm step', () => {
    render(
      <Provider store={store()}>
        <BackupComplete
          {...getMockStackScreenProps(Screens.BackupComplete, { isAccountRemoval: true })}
        />
      </Provider>
    )
    expect(replace).toHaveBeenCalledWith(Screens.WalletRemovalConfirm, { revokePhone: false })
  })
})
