import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import { PincodeType } from 'src/account/reducer'
import {
  Actions,
  importPhraseCheck,
  importPhraseCheckResult,
  importPhraseCommit,
} from 'src/import/actions'
import ImportWalletProgress from 'src/import/ImportWalletProgress'
import { pendingImport } from 'src/import/pendingImport'
import { Screens } from 'src/navigator/Screens'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

const address = '0xfdcd75d10fcfcd12537c7ce976086ae6c12ebcec'

function renderScreen(
  imports: Record<string, unknown>,
  phase: 'checking' | 'restoring' = 'checking'
) {
  const store = createMockStore({
    account: { pincodeType: PincodeType.CustomPin },
    imports: { isImportingWallet: false, importStatus: 'idle', checkedAddress: null, ...imports },
  })
  const tree = render(
    <Provider store={store}>
      <MockedNavigator component={ImportWalletProgress} params={{ phase }} />
    </Provider>
  )
  return { store, ...tree }
}

describe('ImportWalletProgress', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    pendingImport.clear()
    pendingImport.set('test phrase')
  })

  it('shows the looked-up address of an empty wallet and lets the user continue with it', () => {
    const { store, getByTestId } = renderScreen({
      importStatus: 'zeroBalance',
      checkedAddress: address,
    })
    expect(getByTestId('ImportWalletProgress/ZeroBalance')).toBeTruthy()
    expect(getByTestId('ImportWalletProgress/Address')).toBeTruthy()
    fireEvent.press(getByTestId('ImportWalletProgress/UseWallet'))
    expect(store.getActions()).toContainEqual(importPhraseCheckResult({ status: 'found', address }))
  })

  it('retries the lookup when it failed', () => {
    const { store, getByTestId } = renderScreen({ importStatus: 'checkFailed' })
    fireEvent.press(getByTestId('ImportWalletProgress/Retry'))
    expect(store.getActions()).toContainEqual(importPhraseCheck())
  })

  it('sends a mistyped phrase back to the phrase screen without a retry', () => {
    const { store, getByTestId, queryByTestId } = renderScreen({ importStatus: 'invalidPhrase' })
    expect(getByTestId('ImportWalletProgress/InvalidPhrase')).toBeTruthy()
    expect(queryByTestId('ImportWalletProgress/Retry')).toBeNull()
    fireEvent.press(getByTestId('ImportWalletProgress/BackToPhrase'))
    expect(store.getActions().map((action) => action.type)).toContain(Actions.IMPORT_PHRASE_RESET)
  })

  it('going back to the phrase forgets it', () => {
    const { store, getByTestId } = renderScreen({ importStatus: 'wrongWallet' })
    fireEvent.press(getByTestId('ImportWalletProgress/BackToPhrase'))
    expect(pendingImport.get()).toBeNull()
    expect(store.getActions().map((action) => action.type)).toContain(Actions.IMPORT_PHRASE_RESET)
  })

  it('starts the restore once in the restoring phase', () => {
    const { store, getByTestId } = renderScreen({ importStatus: 'found' }, 'restoring')
    expect(getByTestId('ImportWalletProgress/Restoring')).toBeTruthy()
    expect(
      store.getActions().filter((action) => action.type === Actions.IMPORT_PHRASE_COMMIT)
    ).toHaveLength(1)
  })

  it('retries a failed restore', () => {
    const { store, getByTestId } = renderScreen({ importStatus: 'restoreFailed' }, 'restoring')
    fireEvent.press(getByTestId('ImportWalletProgress/RetryRestore'))
    expect(store.getActions()).toContainEqual(importPhraseCommit())
    expect(getByTestId('ImportWalletProgress/Help')).toBeTruthy()
  })

  it('forgets the phrase when it leaves without handing it on', () => {
    const { unmount } = renderScreen({ importStatus: 'checkFailed' })
    unmount()
    expect(pendingImport.get()).toBeNull()
  })

  it('never puts the phrase in an action', () => {
    const { store } = renderScreen({ importStatus: 'found' }, 'restoring')
    expect(JSON.stringify(store.getActions())).not.toContain('test phrase')
    expect(Screens.ImportWalletProgress).toBeTruthy()
  })
})
