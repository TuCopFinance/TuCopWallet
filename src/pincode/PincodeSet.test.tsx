import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { chooseRestoreAccount } from 'src/account/actions'
import { navigateBack, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { goToNextOnboardingScreen } from 'src/onboarding/steps'
import * as Keychain from 'react-native-keychain'
import { checkPin, PIN_ATTEMPTS_STORAGE_KEY, updatePin } from 'src/pincode/authentication'
import PincodeSet from 'src/pincode/PincodeSet'
import { _resetPinAttemptsCacheForTests, getPinLockRemainingMs } from 'src/pincode/pinAttempts'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockAccount, mockOnboardingProps } from 'test/values'

const mockOnboardingPropsSelector = jest.fn(() => mockOnboardingProps)

jest.mock('src/onboarding/steps', () => ({
  goToNextOnboardingScreen: jest.fn(),
  getOnboardingStepValues: () => ({ step: 1, totalSteps: 2 }),
  onboardingPropsSelector: () => mockOnboardingPropsSelector(),
}))

const mockPin = '3641' // First 4 digits of the secp256k1 group order hex values.

describe('Pincode', () => {
  const mockDispatch = jest.fn()
  let dispatchSpy: any
  beforeAll(() => {
    dispatchSpy = jest
      .spyOn(getMockStackScreenProps(Screens.PincodeSet).navigation, 'dispatch')
      .mockImplementation(mockDispatch)
  })

  afterAll(() => dispatchSpy.mockRestore())

  it('renders the correct components', () => {
    const mockScreenProps = getMockStackScreenProps(Screens.PincodeSet)
    const mockStore = createMockStore()

    const { getByTestId } = render(
      <Provider store={mockStore}>
        <PincodeSet {...mockScreenProps} />
      </Provider>
    )

    expect(getByTestId('PincodeDisplay')).toBeTruthy()
    Array.from(Array(10).keys()).forEach((number) => {
      expect(getByTestId(`digit${number}`)).toBeTruthy()
    })
  })

  it('calls goToNextOnboardingScreen after successfully verifying', async () => {
    const mockScreenProps = getMockStackScreenProps(Screens.PincodeSet)
    const mockStore = createMockStore()

    const { getByTestId, rerender } = render(
      <Provider store={mockStore}>
        <PincodeSet {...mockScreenProps} />
      </Provider>
    )

    // Create pin
    mockPin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(() => {
      jest.runOnlyPendingTimers()
    })

    rerender(
      <Provider store={mockStore}>
        <PincodeSet {...getMockStackScreenProps(Screens.PincodeSet)} />
      </Provider>
    )

    // Verify pin
    mockPin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(() => {
      jest.runOnlyPendingTimers()
    })

    expect(goToNextOnboardingScreen).toBeCalledWith({
      firstScreenInCurrentStep: Screens.PincodeSet,
      onboardingProps: mockOnboardingProps,
    })
  })

  it('clears a wrong-PIN wait left by a previous install when a new PIN is set', async () => {
    await Keychain.setGenericPassword(
      'CELO',
      JSON.stringify({
        failures: 8,
        lockUntil: Date.now() + 60 * 60 * 1000,
        lockMs: 60 * 60 * 1000,
        lastSeen: Date.now(),
      }),
      { service: PIN_ATTEMPTS_STORAGE_KEY }
    )
    _resetPinAttemptsCacheForTests()
    const mockStore = createMockStore()
    const { getByTestId, rerender } = render(
      <Provider store={mockStore}>
        <PincodeSet {...getMockStackScreenProps(Screens.PincodeSet)} />
      </Provider>
    )

    mockPin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(async () => {
      jest.runOnlyPendingTimers()
    })
    rerender(
      <Provider store={mockStore}>
        <PincodeSet {...getMockStackScreenProps(Screens.PincodeSet)} />
      </Provider>
    )
    mockPin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(async () => {
      jest.runOnlyPendingTimers()
    })

    expect(await getPinLockRemainingMs()).toBe(0)
    expect(await Keychain.getGenericPassword({ service: PIN_ATTEMPTS_STORAGE_KEY })).toBeFalsy()
  })

  it('displays an error text when setting a blocked PIN', async () => {
    const mockScreenProps = getMockStackScreenProps(Screens.PincodeSet)
    const mockStore = createMockStore()

    const { getByTestId, getByText } = render(
      <Provider store={mockStore}>
        <PincodeSet {...mockScreenProps} />
      </Provider>
    )

    // Create pin
    '123456'.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(() => {
      jest.runOnlyPendingTimers()
    })
    expect(getByText('pincodeSet.weakPinV5')).toBeDefined()
  })

  it("displays an error text when the pins don't match", async () => {
    const mockScreenProps = getMockStackScreenProps(Screens.PincodeSet)
    const mockStore = createMockStore()

    const { getByTestId, getByText, rerender } = render(
      <Provider store={mockStore}>
        <PincodeSet {...mockScreenProps} />
      </Provider>
    )

    // Create pin
    mockPin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(() => {
      jest.runOnlyPendingTimers()
    })

    rerender(
      <Provider store={mockStore}>
        <PincodeSet {...getMockStackScreenProps(Screens.PincodeSet)} />
      </Provider>
    )

    // Verify with incorrect pin
    '555555'.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(() => {
      jest.runOnlyPendingTimers()
    })
    // Stays on the repeat step with the v5 copy and a way back to the first PIN.
    expect(getByText('pincodeSet.mismatchV5')).toBeDefined()
    expect(getByText('pincodeSet.mismatchRetryV5')).toBeDefined()
    expect(getByText('pincodeSet.confirmTitleV5')).toBeDefined()
    expect(getByTestId('Pincode/Link')).toHaveTextContent('pincodeSet.chooseOtherV5')

    fireEvent.press(getByTestId('Pincode/Link'))
    expect(getByText('pincodeSet.titleV5')).toBeDefined()
    expect(getByText('pincodeSet.subtitleCreateV5')).toBeDefined()
  })

  it('switches to restore from the "I already have a wallet" link', () => {
    const mockScreenProps = getMockStackScreenProps(Screens.PincodeSet)
    const mockStore = createMockStore({ account: { choseToRestoreAccount: false } })

    const { getByTestId } = render(
      <Provider store={mockStore}>
        <PincodeSet {...mockScreenProps} />
      </Provider>
    )

    expect(getByTestId('Pincode/Link')).toHaveTextContent('welcome.hasWallet')
    fireEvent.press(getByTestId('Pincode/Link'))
    expect(mockStore.getActions()).toContainEqual(chooseRestoreAccount())
    expect(replace).toHaveBeenCalledWith(Screens.ImportWallet)
  })

  it('keeps the link space on the repeat step so the keypad does not move', async () => {
    const mockScreenProps = getMockStackScreenProps(Screens.PincodeSet)
    const mockStore = createMockStore()

    const { getByTestId, queryByTestId, rerender } = render(
      <Provider store={mockStore}>
        <PincodeSet {...mockScreenProps} />
      </Provider>
    )
    expect(getByTestId('Pincode/Link')).toBeTruthy()

    mockPin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(() => {
      jest.runOnlyPendingTimers()
    })
    rerender(
      <Provider store={mockStore}>
        <PincodeSet {...getMockStackScreenProps(Screens.PincodeSet)} />
      </Provider>
    )

    expect(queryByTestId('Pincode/Link')).toBeNull()
    expect(getByTestId('Pincode/LinkSpace')).toBeTruthy()
  })

  it('shows no restore link and the import subtitle when restoring', () => {
    const mockScreenProps = getMockStackScreenProps(Screens.PincodeSet)
    const mockStore = createMockStore({ account: { choseToRestoreAccount: true } })

    const { queryByTestId, getByText } = render(
      <Provider store={mockStore}>
        <PincodeSet {...mockScreenProps} />
      </Provider>
    )

    expect(queryByTestId('Pincode/Link')).toBeNull()
    expect(getByText('pincodeSet.subtitleImportV5')).toBeDefined()
  })

  it('close goes back on the first PIN and back to the first PIN on the repeat step', async () => {
    jest.mocked(navigateBack).mockClear()
    const mockScreenProps = getMockStackScreenProps(Screens.PincodeSet)
    const mockStore = createMockStore()

    const { getByTestId, getByText, rerender } = render(
      <Provider store={mockStore}>
        <PincodeSet {...mockScreenProps} />
      </Provider>
    )

    mockPin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(() => {
      jest.runOnlyPendingTimers()
    })
    rerender(
      <Provider store={mockStore}>
        <PincodeSet {...getMockStackScreenProps(Screens.PincodeSet)} />
      </Provider>
    )
    expect(getByText('pincodeSet.confirmTitleV5')).toBeDefined()

    fireEvent.press(getByTestId('Pincode/Close'))
    expect(getByText('pincodeSet.titleV5')).toBeDefined()
    expect(navigateBack).not.toHaveBeenCalled()

    fireEvent.press(getByTestId('Pincode/Close'))
    expect(navigateBack).toHaveBeenCalledTimes(1)
  })

  describe('change PIN', () => {
    const oldPin = '8562'
    const renderChangePin = () => {
      const mockStore = createMockStore({ web3: { account: mockAccount } })
      const props = getMockStackScreenProps(Screens.PincodeSet, { changePin: true })
      const utils = render(
        <Provider store={mockStore}>
          <PincodeSet {...props} />
        </Provider>
      )
      const typePin = async (pin: string) => {
        pin.split('').forEach((number) => fireEvent.press(utils.getByTestId(`digit${number}`)))
        await act(async () => {
          jest.runOnlyPendingTimers()
        })
      }
      return { ...utils, props, typePin }
    }

    beforeEach(async () => {
      jest.clearAllMocks()
      jest.mocked(checkPin).mockResolvedValue(true)
      jest.mocked(updatePin).mockResolvedValue(true)
      await Keychain.resetGenericPassword({ service: PIN_ATTEMPTS_STORAGE_KEY })
      _resetPinAttemptsCacheForTests()
    })

    it('asks the current PIN first and saves the new one with it', async () => {
      const { getByText, getByTestId, typePin } = renderChangePin()
      expect(getByText('changePinFlow.currentTitle')).toBeTruthy()

      await typePin(oldPin)
      expect(checkPin).toHaveBeenCalledWith(oldPin, mockAccount.toLowerCase())
      expect(getByText('changePinFlow.newTitle')).toBeTruthy()

      await typePin(mockPin)
      expect(getByText('changePinFlow.repeatTitle')).toBeTruthy()

      await typePin(mockPin)
      expect(updatePin).toHaveBeenCalledWith(mockAccount.toLowerCase(), oldPin, mockPin)
      expect(getByTestId('ChangePin/Done')).toBeTruthy()

      fireEvent.press(getByTestId('ChangePin/DoneButton'))
      expect(navigateBack).toHaveBeenCalled()
    })

    it('stays on step 1 when the current PIN is wrong', async () => {
      jest.mocked(checkPin).mockResolvedValue(false)
      const { getByText, typePin } = renderChangePin()
      await typePin(oldPin)
      expect(getByText('changePinFlow.currentWrong')).toBeTruthy()
      expect(getByText('changePinFlow.currentTitle')).toBeTruthy()
    })

    it('locks the current PIN step after five wrong PINs', async () => {
      jest.mocked(checkPin).mockResolvedValue(false)
      const { getByTestId, getByText, typePin } = renderChangePin()
      for (let i = 0; i < 4; i++) {
        await typePin(oldPin)
      }
      expect(
        getByText('changePinFlow.currentWrong pincodeEnter.attemptsLeft, {"count":1}')
      ).toBeTruthy()

      await typePin(oldPin)
      expect(getByTestId('Pincode/Locked')).toBeTruthy()
      await typePin(oldPin)
      expect(checkPin).toHaveBeenCalledTimes(5)
      expect(getByText('changePinFlow.currentTitle')).toBeTruthy()
    })

    it('goes back to step 2 when the two new PINs differ', async () => {
      const { getByText, typePin } = renderChangePin()
      await typePin(oldPin)
      await typePin(mockPin)
      await typePin('5555')
      expect(getByText('changePinFlow.mismatch')).toBeTruthy()
      expect(getByText('changePinFlow.newTitle')).toBeTruthy()
      expect(updatePin).not.toHaveBeenCalled()
    })

    it('rejects a weak new PIN', async () => {
      const { getByText, typePin } = renderChangePin()
      await typePin(oldPin)
      await typePin('1234')
      expect(getByText('changePinFlow.weak')).toBeTruthy()
    })

    it('rejects a new PIN equal to the current one', async () => {
      const { getByText, typePin } = renderChangePin()
      await typePin(oldPin)
      await typePin(oldPin)
      expect(getByText('changePinFlow.sameAsCurrent')).toBeTruthy()
      expect(getByText('changePinFlow.newTitle')).toBeTruthy()
    })

    it('shows the failure state and retries', async () => {
      jest.mocked(updatePin).mockResolvedValueOnce(false)
      const { getByTestId, typePin } = renderChangePin()
      await typePin(oldPin)
      await typePin(mockPin)
      await typePin(mockPin)
      expect(getByTestId('ChangePin/Failed')).toBeTruthy()

      await act(async () => {
        fireEvent.press(getByTestId('ChangePin/Retry'))
      })
      expect(updatePin).toHaveBeenCalledTimes(2)
      expect(getByTestId('ChangePin/Done')).toBeTruthy()
    })

    it('closing returns to Security with the not-changed notice', () => {
      const { getByTestId, props } = renderChangePin()
      fireEvent.press(getByTestId('Pincode/Close'))
      expect(props.navigation.navigate).toHaveBeenCalledWith(Screens.SecuritySubmenu, {
        notice: 'pinNotChanged',
      })
    })
  })

  it('hides the header when creating a new wallet', () => {
    const mockStore = createMockStore()

    const { queryByTestId } = render(
      <Provider store={mockStore}>
        <MockedNavigator component={PincodeSet} options={PincodeSet.navigationOptions} />
      </Provider>
    )

    expect(queryByTestId('HeaderSubTitle')).toBeFalsy()
  })

  it('does not render subtitle when importing wallet', () => {
    const mockStore = createMockStore({ account: { choseToRestoreAccount: true } })

    const { queryByTestId } = render(
      <Provider store={mockStore}>
        <MockedNavigator component={PincodeSet} options={PincodeSet.navigationOptions} />
      </Provider>
    )

    expect(queryByTestId('HeaderSubTitle')).toBeFalsy()
  })

  it('does not render subtitle when changing pin', () => {
    const mockStore = createMockStore()

    const { queryByTestId } = render(
      <Provider store={mockStore}>
        <MockedNavigator
          component={PincodeSet}
          options={PincodeSet.navigationOptions}
          params={{ changePin: true }}
        />
      </Provider>
    )

    expect(queryByTestId('HeaderSubTitle')).toBeFalsy()
  })
})
