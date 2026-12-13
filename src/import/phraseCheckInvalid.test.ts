import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { throwError } from 'redux-saga-test-plan/providers'
import { call, delay, select } from 'redux-saga/effects'
import { accountToRecoverSelector, recoveringFromStoreWipeSelector } from 'src/account/selectors'
import { importPhraseCheck, importPhraseCheckResult } from 'src/import/actions'
import { pendingImport } from 'src/import/pendingImport'
import { phraseCorrectionNotice } from 'src/import/phraseCorrectionNotice'
import { MNEMONIC_AUTOCORRECT_TIMEOUT, importPhraseCheckSaga } from 'src/import/saga'
import { fetchTokenBalancesForAddress } from 'src/tokens/saga'

jest.mock('src/onboarding/steps')

const validPhrase = 'science skull clay erase trap modify sentence skirt junk code era cup'
// Same phrase with the last word swapped for another BIP-39 word (bad checksum).
const badChecksumPhrase = 'science skull clay erase trap modify sentence skirt junk code era tent'
// Same phrase with two words mistyped.
const typoPhrase = 'science skull clay erase trap modify sentence shirt junk code era cap'
// Account derived from the valid phrase.
const address = '0xFdCd75D10fcfCd12537C7CE976086AE6C12eBcEC'

const baseProviders = [
  [select(recoveringFromStoreWipeSelector), false],
  [select(accountToRecoverSelector), undefined],
] as any

const noSecretInActions = (allEffects: Array<{ type?: string }>) => {
  const puts = JSON.stringify(allEffects.filter((effect) => effect.type === 'PUT'))
  for (const word of ['skull', 'shirt', 'tent', 'cap']) {
    expect(puts).not.toContain(word)
  }
  expect(puts).not.toMatch(/(0x)?[0-9a-fA-F]{64}/)
}

describe('importPhraseCheckSaga with a phrase that fails validation', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    pendingImport.clear()
    phraseCorrectionNotice.clear()
  })

  it('autocorrects a typo when a candidate wallet has a balance', async () => {
    pendingImport.set(typoPhrase)
    const result = await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .provide([
        ...baseProviders,
        // Only the real wallet has a balance.
        [call(fetchTokenBalancesForAddress, address), [{ tokenAddress: '0xabc', balance: '10' }]],
        [matchers.call.fn(fetchTokenBalancesForAddress), []],
      ])
      .put(importPhraseCheckResult({ status: 'found', address: address.toLowerCase() }))
      .run()
    noSecretInActions(result.allEffects as Array<{ type?: string }>)
    // The commit uses the corrected phrase.
    expect(pendingImport.get()).toBe(validPhrase)
    // WalletRestored tells the user that two words were corrected, once.
    expect(phraseCorrectionNotice.consume()).toBe(2)
    expect(phraseCorrectionNotice.consume()).toBe(0)
  })

  it('reports invalidPhrase for a bad checksum it cannot correct, not a network error', async () => {
    pendingImport.set(badChecksumPhrase)
    const result = await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .provide([
        ...baseProviders,
        [matchers.call.fn(fetchTokenBalancesForAddress), []],
        [delay(MNEMONIC_AUTOCORRECT_TIMEOUT), true],
      ])
      .put(importPhraseCheckResult({ status: 'invalidPhrase' }))
      .not.put(importPhraseCheckResult({ status: 'checkFailed' }))
      .run()
    noSecretInActions(result.allEffects as Array<{ type?: string }>)
    // The typed words stay so the user can fix them.
    expect(pendingImport.get()).toBe(badChecksumPhrase)
    expect(phraseCorrectionNotice.consume()).toBe(0)
  })

  it('drops an earlier correction notice when the phrase is checked again', async () => {
    phraseCorrectionNotice.set(1)
    pendingImport.set(validPhrase)
    await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .provide([
        ...baseProviders,
        [
          matchers.call.fn(fetchTokenBalancesForAddress),
          [{ tokenAddress: '0xabc', balance: '10' }],
        ],
      ])
      .put(importPhraseCheckResult({ status: 'found', address: address.toLowerCase() }))
      .run()
    expect(phraseCorrectionNotice.consume()).toBe(0)
  })

  it('reports invalidPhrase when the correction itself errors', async () => {
    pendingImport.set(typoPhrase)
    await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .provide([
        ...baseProviders,
        [matchers.call.fn(fetchTokenBalancesForAddress), throwError(new Error('offline'))],
        [delay(MNEMONIC_AUTOCORRECT_TIMEOUT), true],
      ])
      .put(importPhraseCheckResult({ status: 'invalidPhrase' }))
      .run()
  })

  it('does not try to correct when the user chose to use the wallet as typed', async () => {
    pendingImport.set(badChecksumPhrase)
    await expectSaga(importPhraseCheckSaga, importPhraseCheck(true))
      .provide([...baseProviders])
      .put(importPhraseCheckResult({ status: 'invalidPhrase' }))
      .not.call.fn(fetchTokenBalancesForAddress)
      .run()
  })

  it('keeps checkFailed for a network error on a valid phrase', async () => {
    pendingImport.set(validPhrase)
    await expectSaga(importPhraseCheckSaga, importPhraseCheck())
      .provide([
        ...baseProviders,
        [matchers.call.fn(fetchTokenBalancesForAddress), throwError(new Error('offline'))],
      ])
      .put(importPhraseCheckResult({ status: 'checkFailed' }))
      .not.put(importPhraseCheckResult({ status: 'invalidPhrase' }))
      .run()
  })
})
