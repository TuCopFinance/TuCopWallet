import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import SecuritySubmenu from 'src/account/SecuritySubmenu'
import { Screens } from 'src/navigator/Screens'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'
import { fireEvent, render, waitFor, act } from '@testing-library/react-native'
import { ensurePincode, navigate } from 'src/navigator/NavigationService'
import { FetchMock } from 'jest-fetch-mock/types'
import * as Keychain from 'react-native-keychain'
import { setAnalyticsEnabled, setRequirePinOnAppOpen } from 'src/app/actions'
import { showError } from 'src/alert/actions'
import { ErrorMessages } from 'src/app/ErrorMessages'
import { setPincodeSuccess } from 'src/account/actions'
import { mockE164Number } from 'test/values'
import { BIOMETRY_TYPE } from 'react-native-keychain'
import { PincodeType } from 'src/account/reducer'
import {
  removeStoredPin,
  requestPincodeInput,
  setPincodeWithBiometry,
} from 'src/pincode/authentication'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SettingsEvents } from 'src/analytics/Events'
import { getFeatureGate } from 'src/statsig/index'
import { deleteKeylessBackupStarted, hideDeleteKeylessBackupError } from 'src/keylessBackup/slice'
import { KeylessBackupDeleteStatus } from 'src/keylessBackup/types'
import networkConfig from 'src/web3/networkConfig'

const mockedEnsurePincode = jest.mocked(ensurePincode)
const mockFetch = fetch as FetchMock
const mockedKeychain = jest.mocked(Keychain)
mockedKeychain.getGenericPassword.mockResolvedValue({
  username: 'some username',
  password: 'someSignedMessage',
  service: 'some service',
  storage: 'some string',
})

jest.mock('src/analytics/AppAnalytics')
jest.mock('src/statsig')

describe('SecuritySubmenu', () => {
  beforeEach(() => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    jest.clearAllMocks()
  })

  it('shows the expected menu items', () => {
    const store = createMockStore()
    const { getByText } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    expect(getByText('securitySettings.phraseRow')).toBeTruthy()
    expect(getByText('changePin')).toBeTruthy()
    expect(getByText('securitySettings.pinOnOpenRow')).toBeTruthy()
    expect(getByText('securitySettings.analyticsRow')).toBeTruthy()
    expect(getByText('removeAccountTitle')).toBeTruthy()
    expect(getByText('deleteAccountTitle')).toBeTruthy()
  })

  it('triggers the correct actions on change data preferences', () => {
    const store = createMockStore({})
    const { getByText } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )

    store.clearActions()
    fireEvent(getByText('securitySettings.analyticsRow'), 'valueChange', false)

    expect(store.getActions()).toEqual([setAnalyticsEnabled(false)])
  })

  it('opens the change PIN flow, which asks the current PIN itself', async () => {
    const { getByText } = render(
      <Provider store={createMockStore({})}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    await act(() => {
      fireEvent.press(getByText('changePin'))
    })

    expect(ensurePincode).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(Screens.PincodeSet, {
      changePin: true,
    })
  })

  it('shows the phrase status pill', () => {
    const unsaved = render(
      <Provider store={createMockStore({ account: { backupCompleted: false } })}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    expect(unsaved.getByText('securitySettings.phraseUnsaved')).toBeTruthy()
    const saved = render(
      <Provider store={createMockStore({ account: { backupCompleted: true } })}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    expect(saved.getByText('securitySettings.phraseSaved')).toBeTruthy()
  })

  it('shows the notice passed by the change PIN flow', () => {
    const { getByTestId } = render(
      <Provider store={createMockStore()}>
        <MockedNavigator
          component={SecuritySubmenu}
          params={{ notice: 'pinNotChanged' }}
        ></MockedNavigator>
      </Provider>
    )
    expect(getByTestId('SecuritySubmenu/Notice/pinNotChanged')).toBeTruthy()
  })

  it('asks the typed PIN before turning off PIN on open', async () => {
    const store = createMockStore({ app: { requirePinOnAppOpen: true } })
    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    store.clearActions()
    jest.mocked(requestPincodeInput).mockRejectedValueOnce('CANCELLED_PIN_INPUT')
    await act(() => {
      fireEvent(getByTestId('requirePinOnAppOpenToggle'), 'valueChange', false)
    })
    expect(requestPincodeInput).toHaveBeenCalledWith(true, true, undefined, {
      title: 'securitySettings.confirmPinTitle',
      subtitle: 'securitySettings.pinOnOpenOffSubtitle',
    })
    expect(store.getActions()).toEqual([])

    await act(() => {
      fireEvent(getByTestId('requirePinOnAppOpenToggle'), 'valueChange', false)
    })
    expect(store.getActions()).toEqual([setRequirePinOnAppOpen(false)])
  })

  it('turns PIN on open on with one tap and shows the notice', async () => {
    const store = createMockStore({ app: { requirePinOnAppOpen: false } })
    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    store.clearActions()
    await act(() => {
      fireEvent(getByTestId('requirePinOnAppOpenToggle'), 'valueChange', true)
    })
    expect(requestPincodeInput).not.toHaveBeenCalled()
    expect(store.getActions()).toEqual([setRequirePinOnAppOpen(true)])
    expect(getByTestId('SecuritySubmenu/Notice/pinOnOpenOn')).toBeTruthy()
  })

  it('toggle the biometry option correctly', async () => {
    const store = createMockStore({
      app: {
        supportedBiometryType: BIOMETRY_TYPE.FACE_ID,
      },
      account: {
        pincodeType: PincodeType.CustomPin,
      },
    })
    const { getByText, getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )

    await act(() => {
      fireEvent(getByTestId('useBiometryToggle'), 'valueChange', true)
    })

    expect(getByText('securitySettings.biometryRow.FaceID')).toBeTruthy()
    expect(getByTestId('SecuritySubmenu/Notice/biometryOn')).toBeTruthy()
    expect(setPincodeWithBiometry).toHaveBeenCalledTimes(1)
    expect(store.getActions()).toEqual(
      expect.arrayContaining([setPincodeSuccess(PincodeType.PhoneAuth)])
    )
    expect(AppAnalytics.track).toHaveBeenCalledWith(SettingsEvents.settings_biometry_opt_in_enable)
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      SettingsEvents.settings_biometry_opt_in_complete
    )

    await act(() => {
      fireEvent(getByTestId('useBiometryToggle'), 'valueChange', false)
    })

    expect(requestPincodeInput).toHaveBeenCalledWith(true, true, undefined, {
      title: 'securitySettings.confirmPinTitle',
      subtitle: 'securitySettings.biometryOffSubtitle',
    })
    expect(removeStoredPin).toHaveBeenCalledTimes(1)
    expect(store.getActions()).toEqual(
      expect.arrayContaining([setPincodeSuccess(PincodeType.CustomPin)])
    )
    expect(getByTestId('SecuritySubmenu/Notice/biometryOff')).toBeTruthy()
    expect(AppAnalytics.track).toHaveBeenCalledWith(SettingsEvents.settings_biometry_opt_in_disable)
  })

  it('keeps biometry on when the PIN to turn it off is cancelled', async () => {
    const store = createMockStore({
      app: { supportedBiometryType: BIOMETRY_TYPE.FINGERPRINT },
      account: { pincodeType: PincodeType.PhoneAuth },
    })
    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    store.clearActions()
    jest.mocked(requestPincodeInput).mockRejectedValueOnce('CANCELLED_PIN_INPUT')
    await act(() => {
      fireEvent(getByTestId('useBiometryToggle'), 'valueChange', false)
    })
    expect(removeStoredPin).not.toHaveBeenCalled()
    expect(store.getActions()).toEqual([])
  })

  it('shows the not-enrolled notice when the phone has no biometry registered', async () => {
    jest
      .mocked(setPincodeWithBiometry)
      .mockRejectedValueOnce(new Error('No identities are enrolled.'))
    const store = createMockStore({
      app: { supportedBiometryType: BIOMETRY_TYPE.FINGERPRINT },
      account: { pincodeType: PincodeType.CustomPin },
    })
    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    await act(() => {
      fireEvent(getByTestId('useBiometryToggle'), 'valueChange', true)
    })
    expect(getByTestId('SecuritySubmenu/Notice/biometryNotEnrolled')).toBeTruthy()
    expect(AppAnalytics.track).toHaveBeenCalledWith(SettingsEvents.settings_biometry_opt_in_error)
  })

  it('navigates to recovery phrase if entered PIN is correct', async () => {
    const store = createMockStore()

    const { getByText } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    mockedEnsurePincode.mockImplementation(() => Promise.resolve(true))
    await act(() => {
      fireEvent.press(getByText('securitySettings.phraseRow'))
    })

    expect(AppAnalytics.track).toHaveBeenCalledWith(SettingsEvents.settings_recovery_phrase)
    expect(ensurePincode).toHaveBeenCalledWith({
      title: 'securitySettings.confirmPinTitle',
      subtitle: 'backupFlow.pinSubtitle',
    })
    expect(navigate).toHaveBeenCalledWith(Screens.BackupIntroduction, { origin: 'settings' })
  })

  it('does not navigate to recovery phrase if entered PIN is incorrect', async () => {
    const store = createMockStore()

    const { getByText } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    mockedEnsurePincode.mockImplementation(() => Promise.resolve(false))
    await act(() => {
      fireEvent.press(getByText('securitySettings.phraseRow'))
    })
    expect(navigate).not.toHaveBeenCalled()
  })

  it('does not show keyless backup', () => {
    const store = createMockStore()
    const { queryByText } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    expect(queryByText('keylessBackSettingsTitle')).toBeNull()
  })

  it('shows keyless backup setup when flag is enabled and not already backed up', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    mockedEnsurePincode.mockImplementation(() => Promise.resolve(true))
    const store = createMockStore({ account: { cloudBackupCompleted: false } })
    const { getByText } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    expect(getByText('keylessBackupSettingsTitle')).toBeTruthy()
    expect(getByText('setup')).toBeTruthy()

    await act(() => {
      fireEvent.press(getByText('keylessBackupSettingsTitle'))
    })
    expect(navigate).toHaveBeenCalledWith(Screens.WalletSecurityPrimer)
    expect(AppAnalytics.track).toHaveBeenCalledTimes(1)
    expect(AppAnalytics.track).toHaveBeenLastCalledWith(
      SettingsEvents.settings_set_up_keyless_backup
    )
  })

  it('shows keyless backup delete when flag is enabled and already backed up', () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    const store = createMockStore({ account: { cloudBackupCompleted: true } })
    const { getByText } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    expect(getByText('keylessBackupSettingsTitle')).toBeTruthy()
    expect(getByText('delete')).toBeTruthy()
    fireEvent.press(getByText('keylessBackupSettingsTitle'))
    expect(navigate).not.toHaveBeenCalled()
    expect(AppAnalytics.track).toHaveBeenCalledTimes(1)
    expect(AppAnalytics.track).toHaveBeenLastCalledWith(
      SettingsEvents.settings_delete_keyless_backup
    )
    expect(store.getActions()).toContainEqual(deleteKeylessBackupStarted())
  })

  it('shows keyless backup in progress when flag is enabled and backup is in progress', () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    const store = createMockStore({
      account: { cloudBackupCompleted: true },
      keylessBackup: { deleteBackupStatus: KeylessBackupDeleteStatus.InProgress },
    })
    const { getByText } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    expect(getByText('keylessBackupSettingsTitle')).toBeTruthy()
    expect(getByText('pleaseWait')).toBeTruthy()
    fireEvent.press(getByText('keylessBackupSettingsTitle'))
    expect(navigate).not.toHaveBeenCalled()
    expect(AppAnalytics.track).not.toHaveBeenCalled()
  })

  it('shows error banner when keyless backup delete fails', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    const store = createMockStore({
      account: { cloudBackupCompleted: true },
      keylessBackup: { showDeleteBackupError: true },
    })
    const { getByText, getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )
    expect(getByText('keylessBackupSettingsDeleteError')).toBeTruthy()

    await act(() => {
      fireEvent.press(getByTestId('KeylessBackupDeleteError/dismiss'))
    })

    expect(store.getActions()).toContainEqual(hideDeleteKeylessBackupError())
  })

  it('fails the delete account request if phone number revoke fails', async () => {
    mockFetch.mockResponseOnce(JSON.stringify({ message: 'something went wrong' }), {
      status: 500,
    })
    const store = createMockStore({
      app: { phoneNumberVerified: true },
      account: {
        e164PhoneNumber: mockE164Number,
      },
    })

    const { getByText } = render(
      <Provider store={store}>
        <MockedNavigator component={SecuritySubmenu}></MockedNavigator>
      </Provider>
    )

    // ignore dispatched actions on initial render
    store.clearActions()

    fireEvent.press(getByText('deleteAccountTitle'))
    fireEvent.press(getByText('deleteAccountWarning.buttonLabel'))

    await waitFor(() =>
      expect(getByText('deleteAccountWarning.buttonLabelRevokingPhoneNumber')).toBeTruthy()
    )

    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      `${networkConfig.revokePhoneNumberUrl}/${mockE164Number}`,
      {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': 'tu-cop-intechchain-1234567890',
        },
      }
    )
    expect(store.getActions()).toEqual([
      showError('revokePhoneNumber.revokeError' as ErrorMessages),
    ])
    expect(navigate).not.toHaveBeenCalled()
  })
})
