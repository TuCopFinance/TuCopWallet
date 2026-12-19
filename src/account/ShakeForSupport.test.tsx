import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import RNShake from 'react-native-shake'
import { Provider } from 'react-redux'
import ShakeForSupport from 'src/account/ShakeForSupport'
import { AppState } from 'src/app/actions'
import { navigate, navigationRef } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { createMockStore } from 'test/utils'

jest.mock('react-native-shake', () => ({ addListener: jest.fn() }))
jest.mock('src/navigator/NavigationService', () => ({
  navigate: jest.fn(),
  navigationRef: { isReady: jest.fn(), getCurrentRoute: jest.fn() },
}))

const createStore = (appState: AppState, locked = false) =>
  createMockStore({
    app: { appState, locked },
  })

async function renderAndShake(store: ReturnType<typeof createStore>) {
  const tree = render(
    <Provider store={store}>
      <ShakeForSupport />
    </Provider>
  )
  const calls = jest.mocked(RNShake.addListener).mock.calls
  const shake = calls.length ? calls[calls.length - 1][0] : undefined
  await act(async () => {
    shake?.()
  })
  return tree
}

describe('ShakeForSupport', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(RNShake.addListener).mockReturnValue({ remove: jest.fn() } as any)
    jest.mocked(navigationRef.isReady).mockReturnValue(true)
    jest.mocked(navigationRef.getCurrentRoute).mockReturnValue({
      name: Screens.TabHome,
    } as any)
  })

  it('does not listen when the app is not active', async () => {
    await renderAndShake(createStore(AppState.Background))
    expect(RNShake.addListener).not.toHaveBeenCalled()
  })

  it('shows the help dialog on shake and opens support', async () => {
    const { getByTestId, getByText } = await renderAndShake(createStore(AppState.Active))

    expect(getByTestId('ShakeForSupport')).toBeVisible()
    expect(getByText('havingTrouble')).toBeTruthy()
    expect(getByText('shakeForSupport')).toBeTruthy()
    fireEvent.press(getByTestId('ShakeForSupport/PrimaryAction'))
    expect(navigate).toHaveBeenCalledWith(Screens.SupportContact)
  })

  it('closes without navigating', async () => {
    const { getByTestId } = await renderAndShake(createStore(AppState.Active))
    fireEvent.press(getByTestId('ShakeForSupport/SecondaryAction'))
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each([
    Screens.PincodeEnter,
    Screens.PincodeSet,
    Screens.SendConfirmation,
    Screens.SendConfirmationModal,
    Screens.WalletConnectRequest,
  ])('does not open over %s', async (name) => {
    jest.mocked(navigationRef.getCurrentRoute).mockReturnValue({ name } as any)
    const { queryByTestId } = await renderAndShake(createStore(AppState.Active))
    expect(queryByTestId('ShakeForSupport/PrimaryAction')).toBeFalsy()
  })

  it('does not open while the app is locked', async () => {
    const { queryByTestId } = await renderAndShake(createStore(AppState.Active, true))
    expect(queryByTestId('ShakeForSupport/PrimaryAction')).toBeFalsy()
  })
})
