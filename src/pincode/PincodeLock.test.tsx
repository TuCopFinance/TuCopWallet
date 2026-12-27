import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Platform } from 'react-native'
import RNExitApp from 'react-native-exit-app'
import { BIOMETRY_TYPE } from 'react-native-keychain'
import { Provider } from 'react-redux'
import { PincodeType } from 'src/account/reducer'
import { appUnlock } from 'src/app/actions'
import * as Keychain from 'react-native-keychain'
import {
  checkPin,
  getPincodeWithBiometry,
  PIN_ATTEMPTS_STORAGE_KEY,
} from 'src/pincode/authentication'
import PincodeLock from 'src/pincode/PincodeLock'
import { _resetPinAttemptsCacheForTests, getPinLockRemainingMs } from 'src/pincode/pinAttempts'
import { navigateToURI } from 'src/utils/linking'
import { createMockStore } from 'test/utils'

jest.mock('react-native-exit-app', () => ({ exitApp: jest.fn() }))
jest.mock('src/utils/linking')

const mockedCheckPin = jest.mocked(checkPin)
const mockedGetPincodeWithBiometry = jest.mocked(getPincodeWithBiometry)

const pin = '123456'

async function lockOutStoredAttempts() {
  await Keychain.setGenericPassword(
    'CELO',
    JSON.stringify({
      failures: 6,
      lockUntil: Date.now() + 5 * 60 * 1000,
      lockMs: 5 * 60 * 1000,
      lastSeen: Date.now(),
    }),
    { service: PIN_ATTEMPTS_STORAGE_KEY }
  )
  _resetPinAttemptsCacheForTests()
}

describe('PincodeLock', () => {
  beforeEach(async () => {
    await Keychain.resetGenericPassword({ service: PIN_ATTEMPTS_STORAGE_KEY })
    _resetPinAttemptsCacheForTests()
  })

  describe('with biometry enabled', () => {
    const store = createMockStore({
      account: {
        pincodeType: PincodeType.PhoneAuth,
      },
      app: {
        supportedBiometryType: BIOMETRY_TYPE.FACE_ID,
      },
    })

    const renderComponentWithMockStore = () => {
      return render(
        <Provider store={store}>
          <PincodeLock />
        </Provider>
      )
    }

    beforeEach(() => {
      jest.clearAllMocks()
      store.clearActions()
    })

    it('keeps the PIN screen behind the biometry prompt and names the prompt', async () => {
      mockedGetPincodeWithBiometry.mockReturnValueOnce(new Promise(() => undefined))
      const { getByText } = renderComponentWithMockStore()

      expect(getByText('confirmPin.title')).toBeTruthy()
      expect(getByText('pincodeLock.subtitleV5')).toBeTruthy()
      await waitFor(() => {
        expect(mockedGetPincodeWithBiometry).toHaveBeenCalledWith({
          title: 'pincodeLock.biometryTitleV5',
          cancel: 'pincodeLock.usePinV5',
        })
      })
    })

    it('shows the biometry row in the forgot PIN sheet', () => {
      mockedGetPincodeWithBiometry.mockReturnValueOnce(new Promise(() => undefined))
      const { getByTestId } = renderComponentWithMockStore()

      fireEvent.press(getByTestId('Pincode/Link'))
      expect(getByTestId('ForgotPin/Biometry')).toBeTruthy()
    })

    it('unlocks with biometry if biometry is enabled', async () => {
      mockedCheckPin.mockResolvedValueOnce(true)
      mockedGetPincodeWithBiometry.mockResolvedValueOnce(pin)
      renderComponentWithMockStore()

      await waitFor(() => {
        expect(mockedGetPincodeWithBiometry).toHaveBeenCalledTimes(1)
      })
      expect(store.getActions()).toEqual([appUnlock()])
    })

    it('still unlocks with biometry during a wrong-PIN wait and clears the wait', async () => {
      await lockOutStoredAttempts()
      mockedCheckPin.mockResolvedValueOnce(true)
      mockedGetPincodeWithBiometry.mockResolvedValueOnce(pin)
      renderComponentWithMockStore()

      await waitFor(() => {
        expect(store.getActions()).toEqual([appUnlock()])
      })
      expect(await getPinLockRemainingMs()).toBe(0)
    })

    it('displays PIN input if failed to unlock with biometry', async () => {
      mockedGetPincodeWithBiometry.mockRejectedValueOnce('some error')
      const { getByText } = renderComponentWithMockStore()

      await waitFor(() => {
        expect(mockedGetPincodeWithBiometry).toHaveBeenCalledTimes(1)
      })
      expect(getByText('confirmPin.title')).toBeTruthy()
      expect(store.getActions()).toEqual([])
    })
  })

  describe('without biometry', () => {
    const store = createMockStore()
    const renderComponentWithMockStore = () => {
      return render(
        <Provider store={store}>
          <PincodeLock />
        </Provider>
      )
    }

    beforeEach(() => {
      jest.clearAllMocks()
      store.clearActions()
    })

    it('renders the pincode input if biometry is disabled', () => {
      const { getByTestId, getByText } = renderComponentWithMockStore()

      expect(getByText('confirmPin.title')).toBeTruthy()
      Array.from(Array(10).keys()).forEach((number) => {
        expect(getByTestId(`digit${number}`)).toBeTruthy()
      })
    })

    it('unlocks if PIN is correct', async () => {
      mockedCheckPin.mockResolvedValueOnce(true)
      const { getByTestId } = renderComponentWithMockStore()

      pin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))

      await act(() => {
        jest.runOnlyPendingTimers()
      })

      expect(store.getActions()).toEqual([appUnlock()])
    })

    it('shows wrong PIN notification', async () => {
      mockedCheckPin.mockResolvedValue(false)
      const { getByTestId, getByText } = renderComponentWithMockStore()

      pin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
      await act(() => {
        jest.runOnlyPendingTimers()
      })

      expect(getByText('pincodeEnter.wrongV5')).toBeDefined()
      expect(getByText('pincodeEnter.wrongRetryV5')).toBeDefined()
      expect(store.getActions()).toEqual([])
    })

    it('keeps a wait from before the restart and keeps the forgot PIN help', async () => {
      await lockOutStoredAttempts()
      const { findByTestId, getByTestId } = renderComponentWithMockStore()

      expect(await findByTestId('Pincode/Locked')).toHaveTextContent(
        'pinLock.wait, {"time":"pinLock.minutes, {\\"count\\":5}"}'
      )
      pin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
      await act(async () => {
        jest.runOnlyPendingTimers()
      })
      expect(mockedCheckPin).not.toHaveBeenCalled()

      fireEvent.press(getByTestId('Pincode/Link'))
      expect(getByTestId('ForgotPin/WithPhrase')).toBeTruthy()
      expect(store.getActions()).toEqual([])
    })

    it('locks after five wrong PINs', async () => {
      mockedCheckPin.mockResolvedValue(false)
      const { getByTestId } = renderComponentWithMockStore()

      for (let i = 0; i < 5; i++) {
        pin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
        await act(async () => {
          jest.runOnlyPendingTimers()
        })
      }

      expect(getByTestId('Pincode/Locked')).toBeTruthy()
      expect(mockedCheckPin).toHaveBeenCalledTimes(5)
      expect(store.getActions()).toEqual([])
    })

    it('exits the app when closed on Android', () => {
      const originalOS = Platform.OS
      Platform.OS = 'android'
      try {
        const { getByTestId } = renderComponentWithMockStore()

        fireEvent.press(getByTestId('Pincode/Close'))
        expect(RNExitApp.exitApp).toHaveBeenCalledTimes(1)
        expect(store.getActions()).toEqual([])
      } finally {
        Platform.OS = originalOS
      }
    })

    it('has no close button on iOS', () => {
      const originalOS = Platform.OS
      Platform.OS = 'ios'
      try {
        const { queryByTestId } = renderComponentWithMockStore()
        expect(queryByTestId('Pincode/Close')).toBeNull()
      } finally {
        Platform.OS = originalOS
      }
    })

    it('shows the forgot PIN help without the biometry row', () => {
      const { getByTestId, queryByTestId, getByText } = renderComponentWithMockStore()

      expect(getByTestId('Pincode/Link')).toHaveTextContent('pincodeLock.forgotV5')
      fireEvent.press(getByTestId('Pincode/Link'))

      expect(getByText('forgotPin.title')).toBeTruthy()
      expect(getByTestId('ForgotPin/NoPhrase')).toBeTruthy()
      expect(getByTestId('ForgotPin/WithPhrase')).toBeTruthy()
      expect(queryByTestId('ForgotPin/Biometry')).toBeNull()

      fireEvent.press(getByTestId('ForgotPin/Help'))
      expect(navigateToURI).toHaveBeenCalledWith('mailto:support@tucop.org')
      expect(store.getActions()).toEqual([])
    })

    it('closes the forgot PIN help with Entendido and with the backdrop, and still unlocks', async () => {
      mockedCheckPin.mockResolvedValue(true)
      const { getByTestId, queryByTestId } = renderComponentWithMockStore()
      // The keypad is hidden from screen readers while the help is open.
      const hidden = { includeHiddenElements: true }

      fireEvent.press(getByTestId('Pincode/Link', hidden))
      fireEvent.press(getByTestId('ForgotPin/GotIt', hidden))
      expect(queryByTestId('PincodeLock/ForgotSheet', hidden)).toBeNull()

      fireEvent.press(getByTestId('Pincode/Link', hidden))
      fireEvent.press(getByTestId('PincodeLock/ForgotBackdrop', hidden))
      expect(queryByTestId('PincodeLock/ForgotSheet', hidden)).toBeNull()

      pin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`, hidden)))
      await act(async () => {
        jest.runOnlyPendingTimers()
      })
      expect(store.getActions()).toEqual([appUnlock()])
    })

    it('closes only the forgot PIN help on Android back, then back exits the app', async () => {
      const { addEventListener } = jest.requireMock('react-native/Libraries/Utilities/BackHandler')
      const firstCall = addEventListener.mock.calls.length
      const { getByTestId, queryByTestId } = renderComponentWithMockStore()
      const backHandlers = () =>
        addEventListener.mock.calls
          .slice(firstCall)
          .filter(([name]: [string]) => name === 'hardwareBackPress')
          .map(([, handler]: [string, () => boolean]) => handler)
      const lockBackHandler = backHandlers()[0]

      fireEvent.press(getByTestId('Pincode/Link'))
      const helpBackHandler = backHandlers().pop()!
      expect(helpBackHandler).not.toBe(lockBackHandler)
      let handled = false
      await act(async () => {
        handled = helpBackHandler()
      })
      expect(handled).toBe(true)
      expect(queryByTestId('PincodeLock/ForgotSheet')).toBeNull()
      expect(RNExitApp.exitApp).not.toHaveBeenCalled()

      await act(async () => {
        lockBackHandler()
      })
      expect(RNExitApp.exitApp).toHaveBeenCalledTimes(1)
      expect(store.getActions()).toEqual([])
    })
  })
})
