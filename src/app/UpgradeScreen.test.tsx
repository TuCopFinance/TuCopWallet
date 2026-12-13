import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import UpgradeScreen from 'src/app/UpgradeScreen'
import { navigateToAppStore } from 'src/utils/appUpdateChecker'

jest.mock('src/utils/appUpdateChecker', () => ({
  navigateToAppStore: jest.fn(),
}))

describe('UpgradeScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('forced: v5 copy and a single update button', () => {
    const { getByText, getByTestId, queryByTestId } = render(<UpgradeScreen />)
    expect(getByText('upgradeV5.title')).toBeTruthy()
    expect(getByText('upgradeV5.body')).toBeTruthy()
    expect(queryByTestId('UpdateLaterButton')).toBeNull()
    fireEvent.press(getByTestId('ErrorContinueButton'))
    expect(navigateToAppStore).toHaveBeenCalledTimes(1)
  })

  it('optional: keeps the current copy and the later button', () => {
    const onLater = jest.fn()
    const { getByText, getByTestId } = render(
      <UpgradeScreen
        updateInfo={{
          isForced: false,
          latestVersion: '1.2.0',
          currentVersion: '1.1.0',
          releaseNotes: '',
          hasUpdate: true,
        }}
        onLater={onLater}
      />
    )
    expect(getByText('appUpdateAvailable')).toBeTruthy()
    fireEvent.press(getByTestId('UpdateLaterButton'))
    expect(onLater).toHaveBeenCalledTimes(1)
  })
})
