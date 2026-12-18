import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { chooseRestoreAccount } from 'src/account/actions'
import { navigateBack, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { goToNextOnboardingScreen } from 'src/onboarding/steps'
import { DEFAULT_CACHE_ACCOUNT, updatePin } from 'src/pincode/authentication'
import { setCachedPin } from 'src/pincode/PasswordCache'
import PincodeSet from 'src/pincode/PincodeSet'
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

  it('navigates back to the Settings screen after successfully changing PIN', async () => {
    const mockStore = createMockStore({
      web3: {
        account: mockAccount,
      },
    })

    const oldPin = '8562'
    setCachedPin(DEFAULT_CACHE_ACCOUNT, oldPin)
    const mockScreenProps = getMockStackScreenProps(Screens.PincodeSet, { changePin: true })

    const { getByTestId, rerender } = render(
      <Provider store={mockStore}>
        <PincodeSet {...mockScreenProps} />
      </Provider>
    )

    // Change pin
    mockPin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(() => {
      jest.runOnlyPendingTimers()
    })

    rerender(
      <Provider store={mockStore}>
        <PincodeSet {...getMockStackScreenProps(Screens.PincodeSet, { changePin: true })} />
      </Provider>
    )

    // Verify pin
    mockPin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(() => {
      jest.runOnlyPendingTimers()
    })

    expect(updatePin).toHaveBeenCalledWith(mockAccount.toLowerCase(), oldPin, mockPin)
    expect(navigateBack).toBeCalled()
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
