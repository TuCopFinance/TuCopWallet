import { expectSaga } from 'redux-saga-test-plan'
import { delay, fork, put } from 'typed-redux-saga'
import * as Keychain from 'react-native-keychain'
import { REHYDRATE } from 'redux-persist'
import { storeItem } from 'src/storage/keychain'
import { isIdentityLimitLocked, rememberIdentityLimit } from 'src/tucopramp/identityLimit'
import {
  clearTucoprampPrivateData,
  TUCOPRAMP_PRIVATE_DATA_KEY,
  tucoprampPrivateDataSaga,
} from 'src/tucopramp/privateDataSaga'
import {
  setTucoprampPrivateDataInKeychain,
  tucoprampPersistedState,
  tucoprampPrivateDataTransform,
} from 'src/tucopramp/privateDataTransform'
import tucoprampReducer, {
  offrampSavePayoutProfile,
  privateDataRestored,
  SavedPayoutProfile,
  setUserProfile,
  State,
} from 'src/tucopramp/slice'
import { MeResponse } from 'src/tucopramp/types'
import { getMockStoreData } from 'test/utils'
import { mockAccount, mockAccount2 } from 'test/values'

jest.mock('src/storage/keychain', () => ({
  ...jest.requireActual('src/storage/keychain'),
  storeItem: jest.fn(jest.requireActual('src/storage/keychain').storeItem),
}))

const seedKeychain = (value: object) =>
  Keychain.setGenericPassword('CELO', JSON.stringify(value), {
    service: TUCOPRAMP_PRIVATE_DATA_KEY,
  })

const profile: SavedPayoutProfile = {
  method: 'bre_b_key',
  bre_b_key: '@ana',
  bank_code: null,
  bank_account_type: null,
  bank_account_number: null,
  full_name: 'Ana Perez',
  cedula: '1234567890',
  email: 'ana@example.com',
  lastUsedAt: 1,
}
const me = {
  user_id: '00000000-0000-0000-0000-000000000001',
  full_name: 'Ana Perez',
  document_type: 'CC',
  cedula_last_4: '7890',
  primary_email: 'ana@example.com',
  primary_phone: null,
  wallets_count: 1,
} as MeResponse

function rootState(tucopramp: Partial<State> = {}, account: string | null = mockAccount) {
  const base = getMockStoreData()
  return {
    ...base,
    web3: { ...base.web3, account },
    tucopramp: { ...base.tucopramp, ...tucopramp },
  } as any
}
const reducer = (state: any, action: any) => ({
  ...state,
  tucopramp: tucoprampReducer(state.tucopramp, action),
})
const stored = async () => {
  const item = await Keychain.getGenericPassword({ service: TUCOPRAMP_PRIVATE_DATA_KEY })
  return item ? JSON.parse(item.password) : undefined
}

beforeAll(() => {
  // silentRun ends the forever-watching saga on a real timer.
  jest.useRealTimers()
})

beforeEach(async () => {
  await Keychain.resetGenericPassword({ service: TUCOPRAMP_PRIVATE_DATA_KEY })
  setTucoprampPrivateDataInKeychain(false)
  jest.clearAllMocks()
})

describe('tucoprampPrivateDataTransform', () => {
  const state = (): State => {
    const s = tucoprampReducer(undefined, { type: 'init' })
    return {
      ...s,
      userProfile: me,
      offramp: {
        ...s.offramp,
        pendingIdempotencyKey: 'key-1',
        savedPayoutProfiles: [profile],
        lastPayout: {
          method: 'bre_b_key',
          bank_code: null,
          bank_account_type: null,
          bank_account_number_last_4: null,
          bre_b_key: '@ana',
        },
      },
    }
  }

  it('writes only what REHYDRATE reads back, never the last payout or orders', () => {
    const persisted: any = tucoprampPersistedState(state(), false)
    expect(persisted.offramp).toEqual({
      pendingIdempotencyKey: 'key-1',
      pendingRequestFingerprint: null,
      savedPayoutProfiles: [profile],
    })
    expect(persisted.userProfile).toEqual(me)
    expect(JSON.stringify(persisted)).not.toContain('lastPayout')
  })

  it('keeps the personal data off disk once the keychain holds it', () => {
    setTucoprampPrivateDataInKeychain(true)
    const persisted = (tucoprampPrivateDataTransform as any).in(state(), 'tucopramp', {})
    expect(persisted.userProfile).toBeNull()
    expect(persisted.offramp.savedPayoutProfiles).toEqual([])
    expect(persisted.offramp.pendingIdempotencyKey).toBe('key-1')
    expect(JSON.stringify(persisted)).not.toContain('1234567890')
    expect(JSON.stringify(persisted)).not.toContain('ana@example.com')
  })

  it('keeps every field the REHYDRATE handler reads', () => {
    const full: State = {
      ...state(),
      banks: [{ code: '1007', name: 'Bancolombia' }] as any,
      receivingAccount: { bre_b_key: '@tucop' } as any,
      limits: { fetchedAt: 1 } as any,
      offramp: {
        ...state().offramp,
        pendingRequestFingerprint: 'fp-1',
      },
      onramp: {
        ...state().onramp,
        pendingIdempotencyKey: 'key-2',
        pendingRequestFingerprint: 'fp-2',
      },
    }
    const rehydrate = (tucopramp: unknown) =>
      tucoprampReducer(undefined, {
        type: REHYDRATE,
        key: 'root',
        payload: { tucopramp },
      } as any)
    expect(rehydrate(tucoprampPersistedState(full, false))).toEqual(rehydrate(full))
    const fromSecured = rehydrate(tucoprampPersistedState(full, true))
    expect({
      ...fromSecured,
      userProfile: full.userProfile,
      offramp: { ...fromSecured.offramp, savedPayoutProfiles: full.offramp.savedPayoutProfiles },
    }).toEqual(rehydrate(full))
  })

  it('still writes them while the keychain does not hold them', () => {
    const persisted = (tucoprampPrivateDataTransform as any).in(state(), 'tucopramp', {})
    expect(persisted.offramp.savedPayoutProfiles).toEqual([profile])
  })
})

describe('tucoprampPrivateDataSaga', () => {
  it('moves an older plaintext copy to the keychain and drops it from disk', async () => {
    const { storeState } = await expectSaga(tucoprampPrivateDataSaga)
      .withReducer(
        reducer,
        rootState({
          userProfile: me,
          offramp: { ...rootState().tucopramp.offramp, savedPayoutProfiles: [profile] },
        })
      )
      .put(privateDataRestored({ userProfile: me, savedPayoutProfiles: [profile] }))
      .silentRun(50)
    expect(await stored()).toEqual({
      account: mockAccount.toLowerCase(),
      userProfile: me,
      savedPayoutProfiles: [profile],
    })
    expect(storeState.tucopramp.offramp.savedPayoutProfiles).toEqual([profile])
    const persisted = (tucoprampPrivateDataTransform as any).in(
      storeState.tucopramp,
      'tucopramp',
      {}
    )
    expect(persisted.offramp.savedPayoutProfiles).toEqual([])
    expect(persisted.userProfile).toBeNull()
  })

  it('restores the keychain copy after a restart', async () => {
    await seedKeychain({
      account: mockAccount.toLowerCase(),
      userProfile: me,
      savedPayoutProfiles: [profile],
    })
    const { storeState } = await expectSaga(tucoprampPrivateDataSaga)
      .withReducer(reducer, rootState())
      .silentRun(50)
    expect(storeState.tucopramp.userProfile).toEqual(me)
    expect(storeState.tucopramp.offramp.savedPayoutProfiles).toEqual([profile])
  })

  it('ignores and deletes a copy that belongs to another wallet', async () => {
    await seedKeychain({
      account: mockAccount2.toLowerCase(),
      userProfile: me,
      savedPayoutProfiles: [profile],
    })
    const { storeState } = await expectSaga(tucoprampPrivateDataSaga)
      .withReducer(reducer, rootState())
      .silentRun(50)
    expect(storeState.tucopramp.userProfile).toBeNull()
    expect(storeState.tucopramp.offramp.savedPayoutProfiles).toEqual([])
    expect(await stored()).toEqual({
      account: mockAccount.toLowerCase(),
      userProfile: null,
      savedPayoutProfiles: [],
    })
  })

  it('keeps the keychain copy up to date as profiles change', async () => {
    await expectSaga(tucoprampPrivateDataSaga)
      .withReducer(reducer, rootState())
      .dispatch(setUserProfile(me))
      .dispatch(offrampSavePayoutProfile(profile))
      .silentRun(50)
    expect(await stored()).toEqual({
      account: mockAccount.toLowerCase(),
      userProfile: me,
      savedPayoutProfiles: [profile],
    })
  })

  it('leaves the data on disk when the keychain write fails', async () => {
    jest.mocked(storeItem).mockRejectedValueOnce(new Error('keystore broken'))
    const state = rootState({ userProfile: me })
    await expectSaga(tucoprampPrivateDataSaga).withReducer(reducer, state).silentRun(50)
    const persisted = (tucoprampPrivateDataTransform as any).in(state.tucopramp, 'tucopramp', {})
    expect(persisted.userProfile).toEqual(me)
  })

  it('wallet removal deletes the copy and stops writing it back', async () => {
    await seedKeychain({
      account: mockAccount.toLowerCase(),
      userProfile: me,
      savedPayoutProfiles: [profile],
    })
    await expectSaga(function* () {
      yield* fork(tucoprampPrivateDataSaga)
      yield* delay(10)
      yield* clearTucoprampPrivateData()
      yield* put(setUserProfile({ ...me, full_name: 'Otro' }))
    })
      .withReducer(reducer, rootState())
      .silentRun(50)
    expect(await stored()).toBeUndefined()
    // The flush after removal writes no profile fields, even with them still in memory.
    const persisted = (tucoprampPrivateDataTransform as any).in(
      {
        ...rootState().tucopramp,
        userProfile: me,
        offramp: { ...rootState().tucopramp.offramp, savedPayoutProfiles: [profile] },
      },
      'tucopramp',
      {}
    )
    expect(persisted.userProfile).toBeNull()
    expect(persisted.offramp.savedPayoutProfiles).toEqual([])
  })

  it('wallet removal keeps profiles off disk even if the keychain never held them', async () => {
    await expectSaga(clearTucoprampPrivateData).run()
    const persisted = (tucoprampPrivateDataTransform as any).in(
      { ...rootState().tucopramp, userProfile: me },
      'tucopramp',
      {}
    )
    expect(persisted.userProfile).toBeNull()
  })

  it('wallet removal ends any identity limit wait', async () => {
    rememberIdentityLimit('identity_rate_limited', 3600, null)
    await expectSaga(clearTucoprampPrivateData).run()
    expect(isIdentityLimitLocked('direct')).toBe(false)
    expect(isIdentityLimitLocked('p2p')).toBe(false)
    expect(isIdentityLimitLocked('party')).toBe(false)
  })

  it('wallet removal can run again when there is no copy', async () => {
    await expectSaga(clearTucoprampPrivateData).run()
    await expectSaga(clearTucoprampPrivateData).run()
    expect(await stored()).toBeUndefined()
  })

  it('waits for the wallet before doing anything', async () => {
    await expectSaga(tucoprampPrivateDataSaga)
      .withReducer(reducer, rootState({ userProfile: me }, null))
      .silentRun(50)
    expect(await stored()).toBeUndefined()
  })
})
