import { clearStoredAccount } from 'src/account/actions'
import {
  importPhraseCheck,
  importPhraseCheckResult,
  importPhraseCommit,
  importPhraseCommitFailure,
  importPhraseReset,
} from 'src/import/actions'
import { reducer } from 'src/import/reducer'

const address = '0xfdcd75d10fcfcd12537c7ce976086ae6c12ebcec'

describe('imports reducer', () => {
  it('tracks the check and the restore', () => {
    let state = reducer(undefined, importPhraseCheck())
    expect(state.importStatus).toBe('checking')
    state = reducer(state, importPhraseCheckResult({ status: 'zeroBalance', address }))
    expect(state).toMatchObject({ importStatus: 'zeroBalance', checkedAddress: address })
    state = reducer(state, importPhraseCommit())
    expect(state.importStatus).toBe('restoring')
    state = reducer(state, importPhraseCommitFailure())
    expect(state.importStatus).toBe('restoreFailed')
  })

  it.each([importPhraseReset(), clearStoredAccount('0x123')])('resets on %p', (action) => {
    const state = reducer(
      { isImportingWallet: false, importStatus: 'found', checkedAddress: address },
      action
    )
    expect(state).toMatchObject({ importStatus: 'idle', checkedAddress: null })
  })
})
