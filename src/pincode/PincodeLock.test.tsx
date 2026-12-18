import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Platform } from 'react-native'
import RNExitApp from 'react-native-exit-app'
import { BIOMETRY_TYPE } from 'react-native-keychain'
import { Provider } from 'react-redux'
import { PincodeType } from 'src/account/reducer'
import { appUnlock } from 'src/app/actions'
import { checkPin, getPincodeWithBiometry } from 'src/pincode/authentication'
import PincodeLock from 'src/pincode/PincodeLock'
import { navigateToURI } from 'src/utils/linking'
import { createMockStore } from 'test/utils'

jest.mock('react-native-exit-app', () => ({ exitApp: jest.fn() }))
jest.mock('src/utils/linking')

const mockedCheckPin = jest.mocked(checkPin)
const mockedGetPincodeWithBiometry = jest.mocked(getPincodeWithBiometry)

const pin = '123456'

describe('PincodeLock', () => {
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
  })
})
