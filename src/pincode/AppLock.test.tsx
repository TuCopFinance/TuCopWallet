import { render } from '@testing-library/react-native'
import * as React from 'react'
import { Platform, Text } from 'react-native'
import { Provider } from 'react-redux'
import Dialog from 'src/components/Dialog'
import { navigationRef } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { AppLockOverlay, closeIosModalScreens, HiddenWhileLocked } from 'src/pincode/AppLock'
import { AppLockProvider, useReportForceUpgrade } from 'src/pincode/appLockContext'
import { createMockStore } from 'test/utils'

jest.mock('src/pincode/PincodeLock', () => {
  const ReactActual = jest.requireActual('react')
  const { Text: TextActual } = jest.requireActual('react-native')
  return () => ReactActual.createElement(TextActual, { testID: 'PincodeLock' }, 'lock')
})
jest.mock('src/navigator/NavigationService', () => ({
  navigationRef: { isReady: jest.fn(), getRootState: jest.fn(), dispatch: jest.fn() },
}))

const ref = navigationRef as unknown as {
  isReady: jest.Mock
  getRootState: jest.Mock
  dispatch: jest.Mock
}

function withLock(locked: boolean, children: React.ReactNode) {
  const store = createMockStore({ app: { locked } } as any)
  return (
    <Provider store={store}>
      <AppLockProvider>{children}</AppLockProvider>
    </Provider>
  )
}

const rootWithModals = (...modals: string[]) => ({
  key: 'root',
  index: 0,
  routes: [
    {
      name: 'ModalStack',
      state: {
        key: 'modal-stack',
        index: modals.length,
        routes: [{ name: Screens.Main }, ...modals.map((name) => ({ name }))],
      },
    },
  ],
})

beforeEach(() => {
  jest.clearAllMocks()
  ref.isReady.mockReturnValue(true)
  Platform.OS = 'ios'
})

describe('AppLockOverlay', () => {
  it('draws the PIN screen only while locked', () => {
    const locked = render(withLock(true, <AppLockOverlay />))
    expect(locked.getByTestId('AppLockOverlay')).toBeTruthy()
    expect(locked.getByTestId('PincodeLock')).toBeTruthy()
    const open = render(withLock(false, <AppLockOverlay />))
    expect(open.queryByTestId('AppLockOverlay')).toBeNull()
  })

  it('closes the iOS native modal screens when the app locks, the PIN screen included', () => {
    ref.getRootState.mockReturnValue(
      rootWithModals(Screens.SendConfirmationModal, Screens.PincodeEnter)
    )
    render(withLock(true, <AppLockOverlay />))
    expect(ref.dispatch).toHaveBeenCalledWith({
      type: 'POP',
      payload: { count: 2 },
      target: 'modal-stack',
    })
  })

  it('keeps everything behind the lock away from screen readers', () => {
    const { getByTestId } = render(
      withLock(
        true,
        <HiddenWhileLocked>
          <Text testID="Behind">behind</Text>
        </HiddenWhileLocked>
      )
    )
    expect(getByTestId('Behind', { includeHiddenElements: true }).parent?.parent?.props).toEqual(
      expect.objectContaining({ importantForAccessibility: 'no-hide-descendants' })
    )
  })
})

describe('forced update', () => {
  function Upgrade({ shown }: { shown: boolean }) {
    useReportForceUpgrade(shown)
    return null
  }

  it('hides the lock while a forced update shows and brings it back when it goes', () => {
    const store = createMockStore({ app: { locked: true } } as any)
    const tree = (shown: boolean) => (
      <Provider store={store}>
        <AppLockProvider>
          <Upgrade shown={shown} />
          <AppLockOverlay />
        </AppLockProvider>
      </Provider>
    )
    const { queryByTestId, rerender } = render(tree(true))
    expect(queryByTestId('AppLockOverlay')).toBeNull()
    rerender(tree(false))
    expect(queryByTestId('AppLockOverlay')).toBeTruthy()
  })
})

describe('closeIosModalScreens', () => {
  it('does nothing without a native modal on top', () => {
    ref.getRootState.mockReturnValue(rootWithModals())
    closeIosModalScreens()
    expect(ref.dispatch).not.toHaveBeenCalled()
  })

  it('does nothing on Android, where those screens are under the lock', () => {
    Platform.OS = 'android'
    ref.getRootState.mockReturnValue(rootWithModals(Screens.PincodeEnter))
    closeIosModalScreens()
    expect(ref.dispatch).not.toHaveBeenCalled()
  })
})

describe('native modals while locked', () => {
  it('hides an open dialog while locked and shows it again after unlock', () => {
    const dialog = (
      <Dialog isVisible title="t" actionText="ok" actionPress={jest.fn()} testID="SomeDialog">
        body
      </Dialog>
    )
    const locked = render(withLock(true, dialog))
    expect(locked.queryByTestId('SomeDialog/PrimaryAction')).toBeNull()
    const open = render(withLock(false, dialog))
    expect(open.getByTestId('SomeDialog/PrimaryAction')).toBeTruthy()
  })
})
