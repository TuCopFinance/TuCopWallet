import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { dynamic, throwError } from 'redux-saga-test-plan/providers'
import { call, select } from 'redux-saga/effects'
import { setBackupCompleted } from 'src/account/actions'
import { initializeAccountSaga } from 'src/account/saga'
import { accountToRecoverSelector, recoveringFromStoreWipeSelector } from 'src/account/selectors'
import { clearStoredMnemonic, storeMnemonic } from 'src/backup/utils'
import {
  importBackupPhraseSuccess,
  importPhraseCheck,
  importPhraseCheckResult,
  importPhraseCommitFailure,
} from 'src/import/actions'
import { pendingImport } from 'src/import/pendingImport'
import { importPhraseCheckSaga, importPhraseCommitSaga } from 'src/import/saga'
import { goToNextOnboardingScreen, onboardingPropsSelector } from 'src/onboarding/steps'
import { fetchTokenBalancesForAddress } from 'src/tokens/saga'
import { clearAccount } from 'src/web3/actions'
import { getKeychainAccounts } from 'src/web3/contracts'
import { addAccountFromPrivateKey } from 'src/web3/saga'
import { mockOnboardingProps } from 'test/values'

jest.mock('src/onboarding/steps')

const phrase = 'science skull clay erase trap modify sentence skirt junk code era cup'
// Account derived from the phrase above.
const address = '0xFdCd75D10fcfCd12537C7CE976086AE6C12eBcEC'.toLowerCase()
const otherAccount = '0x1111111111111111111111111111111111111111'

const mockKeychainAccounts = { removeAccount: jest.fn() }

const notSecret = (allEffects: Array<{ type?: string }>) => {
  const puts = allEffects.filter((effect) => effect.type === 'PUT')
  expect(puts.length).toBeGreaterThan(0)
  const serialized = JSON.stringify(puts)
  expect(serialized).not.toContain('skull')
  expect(serialized).not.toMatch(/(0x)?[0-9a-fA-F]{64}/)
}

const commitProviders = (created: boolean) =>
  [
    [select(recoveringFromStoreWipeSelector), false],
    [select(accountToRecoverSelector), undefined],
    [matchers.call.fn(addAccountFromPrivateKey), { account: address, created }],
    [call(storeMnemonic, phrase, address), true],
    [select(onboardingPropsSelector), mockOnboardingProps],
    [matchers.call.fn(goToNextOnboardingScreen), undefined],
    [matchers.call.fn(getKeychainAccounts), mockKeychainAccounts],
    [matchers.call.fn(clearStoredMnemonic), undefined],
  ] as any

describe('importPhraseCheckSaga', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    pendingImport.clear()
    pendingImport.set(phrase)
  })

  it('finds a wallet with balance without writing anything', async () => {
    const result = await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .provide([
        [select(recoveringFromStoreWipeSelector), false],
        [
          matchers.call.fn(fetchTokenBalancesForAddress),
          [{ tokenAddress: '0xabc', balance: '10' }],
        ],
      ])
      .put(importPhraseCheckResult({ status: 'found', address }))
      .not.call.fn(addAccountFromPrivateKey)
      .not.call.fn(storeMnemonic)
      .run()
    notSecret(result.allEffects as Array<{ type?: string }>)
    expect(pendingImport.get()).toBe(phrase)
  })

  it('reports an empty wallet', async () => {
    await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .provide([
        [select(recoveringFromStoreWipeSelector), false],
        [matchers.call.fn(fetchTokenBalancesForAddress), []],
      ])
      .put(importPhraseCheckResult({ status: 'zeroBalance', address }))
      .run()
  })

  it('skips the balance lookup when the user keeps the empty wallet', async () => {
    await expectSaga(importPhraseCheckSaga, importPhraseCheck(true))
      .provide([[select(recoveringFromStoreWipeSelector), false]])
      .put(importPhraseCheckResult({ status: 'found', address }))
      .not.call.fn(fetchTokenBalancesForAddress)
      .run()
  })

  it('reports a failed lookup', async () => {
    await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .provide([
        [select(recoveringFromStoreWipeSelector), false],
        [matchers.call.fn(fetchTokenBalancesForAddress), throwError(new Error('offline'))],
      ])
      .put(importPhraseCheckResult({ status: 'checkFailed' }))
      .run()
  })

  it('reports a missing phrase', async () => {
    pendingImport.clear()
    await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .put(importPhraseCheckResult({ status: 'missingPhrase' }))
      .run()
  })

  it('rejects the phrase of another wallet in store-wipe recovery, writing nothing', async () => {
    await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .provide([
        [select(recoveringFromStoreWipeSelector), true],
        [select(accountToRecoverSelector), otherAccount],
      ])
      .put(importPhraseCheckResult({ status: 'wrongWallet', address }))
      .not.call.fn(fetchTokenBalancesForAddress)
      .not.call.fn(addAccountFromPrivateKey)
      .not.call.fn(storeMnemonic)
      .run()
  })

  it('accepts the same wallet in store-wipe recovery without a balance lookup', async () => {
    await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .provide([
        [select(recoveringFromStoreWipeSelector), true],
        [select(accountToRecoverSelector), address],
      ])
      .put(importPhraseCheckResult({ status: 'found', address }))
      .not.call.fn(fetchTokenBalancesForAddress)
      .run()
  })
})

describe('importPhraseCommitSaga', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    pendingImport.clear()
    pendingImport.set(phrase)
  })

  it('restores the wallet and forgets the phrase', async () => {
    const result = await expectSaga(importPhraseCommitSaga)
      .provide([...commitProviders(true), [call(initializeAccountSaga), true]])
      .put(setBackupCompleted())
      .put(importBackupPhraseSuccess())
      .not.put(clearAccount())
      .run()
    notSecret(result.allEffects as Array<{ type?: string }>)
    expect(pendingImport.get()).toBeNull()
    expect(mockKeychainAccounts.removeAccount).not.toHaveBeenCalled()
  })

  it('stops without a second navigation when the account init fails', async () => {
    await expectSaga(importPhraseCommitSaga)
      .provide([...commitProviders(true), [call(initializeAccountSaga), false]])
      .put(setBackupCompleted())
      .not.call.fn(goToNextOnboardingScreen)
      .not.put(importBackupPhraseSuccess())
      .not.put(importPhraseCommitFailure())
      .not.put(clearAccount())
      .run()
    // The restored wallet stays so the retry initializes it instead of creating a new one.
    expect(mockKeychainAccounts.removeAccount).not.toHaveBeenCalled()
    expect(pendingImport.get()).toBeNull()
  })

  it('removes only the keychain entry it created when a later step fails', async () => {
    await expectSaga(importPhraseCommitSaga)
      .provide([
        ...commitProviders(true),
        [call(initializeAccountSaga), throwError(new Error('network'))],
      ])
      .put(clearAccount())
      .put(importPhraseCommitFailure())
      .run()
    expect(mockKeychainAccounts.removeAccount).toHaveBeenCalledTimes(1)
    expect(mockKeychainAccounts.removeAccount).toHaveBeenCalledWith(address)
    // Already cleared once stored, so "Reintentar" asks for the phrase again (missingPhrase).
    expect(pendingImport.get()).toBeNull()
  })

  it('forgets the phrase as soon as it is stored, before the account init runs', async () => {
    let phraseDuringInit: string | null = 'unset'
    await expectSaga(importPhraseCommitSaga)
      .provide([
        ...commitProviders(true),
        [
          call(initializeAccountSaga),
          dynamic(() => {
            phraseDuringInit = pendingImport.get()
            return false
          }),
        ],
      ])
      .not.put(importPhraseCommitFailure())
      .run()
    expect(phraseDuringInit).toBeNull()
    expect(pendingImport.get()).toBeNull()
  })

  it('also deletes the mnemonic it stored for the entry it created', async () => {
    await expectSaga(importPhraseCommitSaga)
      .provide([
        ...commitProviders(true),
        [call(initializeAccountSaga), throwError(new Error('network'))],
      ])
      .call(clearStoredMnemonic)
      .put(importPhraseCommitFailure())
      .run()
  })

  it('keeps any stored mnemonic when it failed before storing one', async () => {
    await expectSaga(importPhraseCommitSaga)
      .provide([
        [call(storeMnemonic, phrase, address), throwError(new Error('keychain'))],
        ...commitProviders(true),
      ])
      .not.call(clearStoredMnemonic)
      .put(clearAccount())
      .put(importPhraseCommitFailure())
      .run()
    expect(mockKeychainAccounts.removeAccount).toHaveBeenCalledWith(address)
  })

  it('never removes the store-wipe account, even if this run created its entry', async () => {
    await expectSaga(importPhraseCommitSaga)
      .provide([
        [select(recoveringFromStoreWipeSelector), true],
        [select(accountToRecoverSelector), address],
        [call(initializeAccountSaga), throwError(new Error('network'))],
        ...commitProviders(true),
      ])
      .not.call(clearStoredMnemonic)
      .not.put(clearAccount())
      .put(importPhraseCommitFailure())
      .run()
    expect(mockKeychainAccounts.removeAccount).not.toHaveBeenCalled()
  })

  it('never removes an entry that existed before this run', async () => {
    await expectSaga(importPhraseCommitSaga)
      .provide([
        ...commitProviders(false),
        [call(initializeAccountSaga), throwError(new Error('network'))],
      ])
      .not.put(clearAccount())
      .not.call(clearStoredMnemonic)
      .put(importPhraseCommitFailure())
      .run()
    expect(mockKeychainAccounts.removeAccount).not.toHaveBeenCalled()
  })

  it('resumes on retry when the keychain already holds the same account', async () => {
    await expectSaga(importPhraseCommitSaga)
      .provide([...commitProviders(false), [call(initializeAccountSaga), true]])
      .put(importBackupPhraseSuccess())
      .run()
    expect(mockKeychainAccounts.removeAccount).not.toHaveBeenCalled()
  })

  it('leaves the stored account untouched in store-wipe recovery with another phrase', async () => {
    await expectSaga(importPhraseCommitSaga)
      .provide([
        [select(recoveringFromStoreWipeSelector), true],
        [select(accountToRecoverSelector), otherAccount],
        [matchers.call.fn(getKeychainAccounts), mockKeychainAccounts],
      ])
      .put(importPhraseCheckResult({ status: 'wrongWallet', address }))
      .not.call.fn(addAccountFromPrivateKey)
      .not.call.fn(storeMnemonic)
      .not.put(clearAccount())
      .run()
    expect(mockKeychainAccounts.removeAccount).not.toHaveBeenCalled()
  })

  it('asks for the phrase again when it is no longer in memory', async () => {
    pendingImport.clear()
    await expectSaga(importPhraseCommitSaga)
      .put(importPhraseCheckResult({ status: 'missingPhrase' }))
      .not.call.fn(addAccountFromPrivateKey)
      .run()
  })
})
