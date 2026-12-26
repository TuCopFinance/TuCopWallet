import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import * as api from 'src/tucopramp/api'
import { errorMessageKey } from 'src/tucopramp/errorCopy'
import { isSharedWalletProfile, prefillProfile, sanitizeMeResponse } from 'src/tucopramp/profile'
import { fetchUserProfileSaga } from 'src/tucopramp/saga'
import reducer, { State, setUserProfile } from 'src/tucopramp/slice'
import TuCOPRampOfframpFlow from 'src/tucopramp/TuCOPRampOfframpFlow'
import TuCOPRampOnrampFlow from 'src/tucopramp/TuCOPRampOnrampFlow'
import TuCOPRampUpdateCedulaScreen from 'src/tucopramp/TuCOPRampUpdateCedulaScreen'
import type { MeResponse } from 'src/tucopramp/types'
import { getKeychainAccounts } from 'src/web3/contracts'
import type { KeychainAccounts } from 'src/web3/KeychainAccounts'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockAccount } from 'test/values'

const base = require('../../../locales/base/translation.json')
const es = require('../../../locales/es-419/translation.json')

jest.mock('src/statsig')
jest.mock('src/utils/Logger')
jest.mock('src/web3/contracts', () => ({
  ...jest.requireActual('src/web3/contracts'),
  getKeychainAccounts: jest.fn(),
}))
jest.mock('src/tucopramp/clientLimits', () => ({
  ...jest.requireActual('src/tucopramp/clientLimits'),
  useClientLimits: jest.fn(() => null),
}))
jest.mock('src/send/usePrepareSendTransactions', () => ({
  usePrepareSendTransactions: () => ({
    prepareTransactionsResult: undefined,
    refreshPreparedTransactions: jest.fn(() => Promise.resolve()),
    clearPreparedTransactions: jest.fn(),
    prepareTransactionError: undefined,
    prepareTransactionLoading: false,
  }),
}))

const ownProfile: MeResponse = {
  user_id: 'u-1',
  full_name: 'Ana Maria Perez Gomez',
  document_type: 'CC',
  cedula_last_4: '4567',
  primary_email: 'ana@example.com',
  primary_phone: '3001234567',
  wallets_count: 1,
  persons_count: 1,
}

const sharedProfile: MeResponse = {
  user_id: null,
  full_name: null,
  document_type: null,
  cedula_last_4: null,
  primary_email: null,
  primary_phone: null,
  wallets_count: null,
  persons_count: 3,
}

function tucopramp(mutate: (s: State) => void = () => undefined): RootState['tucopramp'] {
  const state: State = JSON.parse(JSON.stringify(reducer(undefined, { type: 'init' })))
  state.offramp.activeCheckStatus = 'done'
  state.onramp.activeCheckStatus = 'done'
  mutate(state)
  return state
}

function store(state: RootState['tucopramp']) {
  return createMockStore({ web3: { account: mockAccount }, tucopramp: state })
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getFeatureGate).mockReturnValue(true)
})

describe('shared wallet profile helpers', () => {
  it('treats persons_count above 1 as shared and a missing count as one person', () => {
    expect(isSharedWalletProfile(sharedProfile)).toBe(true)
    expect(isSharedWalletProfile(ownProfile)).toBe(false)
    expect(isSharedWalletProfile({ ...ownProfile, persons_count: undefined } as any)).toBe(false)
    expect(isSharedWalletProfile(null)).toBe(false)
  })

  it('drops every personal field of a shared wallet, even when the answer carries some', () => {
    expect(sanitizeMeResponse({ ...ownProfile, persons_count: 2 })).toEqual({
      ...sharedProfile,
      persons_count: 2,
    })
    expect(sanitizeMeResponse(ownProfile)).toBe(ownProfile)
  })

  it('gives nothing to prefill from a shared wallet', () => {
    expect(prefillProfile(sharedProfile)).toBeNull()
    expect(prefillProfile({ ...ownProfile, persons_count: 2 })).toBeNull()
    expect(prefillProfile(ownProfile)).toBe(ownProfile)
    expect(prefillProfile(null)).toBeNull()
  })
})

describe('fetchUserProfileSaga', () => {
  const keychainAccounts = {
    getAccounts: () => [mockAccount],
    isUnlocked: () => true,
    unlock: async () => true,
  } as unknown as KeychainAccounts

  beforeEach(() => {
    jest.mocked(getKeychainAccounts).mockResolvedValue(keychainAccounts)
  })

  it('stores a shared wallet profile with no personal data', async () => {
    await expectSaga(fetchUserProfileSaga)
      .withState(store(tucopramp()).getState())
      .provide([[matchers.call.fn(api.getMe), { ...ownProfile, persons_count: 2 }]])
      .put(setUserProfile({ ...sharedProfile, persons_count: 2 }))
      .run()
  })

  it('stores a one-person profile as the ramp sent it', async () => {
    await expectSaga(fetchUserProfileSaga)
      .withState(store(tucopramp()).getState())
      .provide([[matchers.call.fn(api.getMe), ownProfile]])
      .put(setUserProfile(ownProfile))
      .run()
  })
})

describe('sell flow with a shared wallet', () => {
  const params = {
    prefill: { amountCop: '150000', payout: { method: 'bre_b_key' as const, breBKey: '@juana' } },
  }
  const Sell = () => (
    <TuCOPRampOfframpFlow {...getMockStackScreenProps(Screens.TuCOPRampOfframpFlow, params)} />
  )
  const renderSell = (state: RootState['tucopramp']) =>
    render(
      <Provider store={store(state)}>
        <Sell />
      </Provider>
    )

  it('prefills nothing and asks who is selling', () => {
    const { getByTestId } = renderSell(tucopramp((s) => (s.userProfile = sharedProfile)))
    expect(getByTestId('tucopramp-offramp-shared-wallet')).toHaveTextContent(
      'tucopramp.sharedWallet.offrampBody'
    )
    expect(getByTestId('tucopramp-offramp-fullname').props.value).toBe('')
    fireEvent.changeText(getByTestId('tucopramp-offramp-fullname'), 'Otra Persona')
    fireEvent.press(getByTestId('tucopramp-offramp-name-continue'))
    fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1020304050')
    fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
    expect(getByTestId('tucopramp-offramp-email').props.value).toBe('')
  })

  it('still prefills a one-person profile', () => {
    const { getByTestId, queryByTestId } = renderSell(
      tucopramp((s) => (s.userProfile = ownProfile))
    )
    expect(queryByTestId('tucopramp-offramp-shared-wallet')).toBeNull()
    // Name and email came from the profile: only the document is asked.
    expect(queryByTestId('tucopramp-offramp-step-name')).toBeNull()
    expect(getByTestId('tucopramp-offramp-step-document')).toBeTruthy()
  })

  it('takes back what a restored profile prefilled once /me says the wallet is shared', () => {
    const { getByTestId, queryByTestId, rerender } = renderSell(
      tucopramp((s) => (s.userProfile = ownProfile))
    )
    expect(queryByTestId('tucopramp-offramp-step-name')).toBeNull()

    rerender(
      <Provider store={store(tucopramp((s) => (s.userProfile = sharedProfile)))}>
        <Sell />
      </Provider>
    )
    expect(getByTestId('tucopramp-offramp-shared-wallet')).toBeTruthy()
    expect(getByTestId('tucopramp-offramp-fullname').props.value).toBe('')
  })
})

describe('buy flow with a shared wallet', () => {
  const renderBuy = (state: RootState['tucopramp']) =>
    render(
      <Provider store={store(state)}>
        <TuCOPRampOnrampFlow {...getMockStackScreenProps(Screens.TuCOPRampOnrampFlow)} />
      </Provider>
    )
  const toData = (getByTestId: (id: string) => any) => {
    fireEvent.changeText(getByTestId('tucopramp-onramp-amount'), '200000')
    fireEvent.press(getByTestId('tucopramp-onramp-amount-continue'))
  }

  it('asks who is buying', () => {
    const { getByTestId } = renderBuy(tucopramp((s) => (s.userProfile = sharedProfile)))
    toData(getByTestId)
    expect(getByTestId('tucopramp-onramp-shared-wallet')).toHaveTextContent(
      'tucopramp.sharedWallet.onrampBody'
    )
    fireEvent.changeText(getByTestId('tucopramp-onramp-cedula'), '1012345678')
    fireEvent.press(getByTestId('tucopramp-onramp-document-continue'))
    expect(getByTestId('tucopramp-onramp-fullname').props.value).toBe('')
  })

  it('shows no notice for a one-person wallet', () => {
    const { getByTestId, queryByTestId } = renderBuy(tucopramp((s) => (s.userProfile = ownProfile)))
    toData(getByTestId)
    expect(queryByTestId('tucopramp-onramp-shared-wallet')).toBeNull()
  })
})

describe('document change with a shared wallet', () => {
  const renderCedula = (state: RootState['tucopramp']) =>
    render(
      <Provider store={store(state)}>
        <TuCOPRampUpdateCedulaScreen
          {...getMockStackScreenProps(Screens.TuCOPRampUpdateCedulaScreen)}
        />
      </Provider>
    )

  it('sends the user to support instead of showing the form', () => {
    const { getByTestId, queryByTestId } = renderCedula(
      tucopramp((s) => (s.userProfile = sharedProfile))
    )
    expect(getByTestId('tucopramp-update-cedula-shared-wallet')).toHaveTextContent(
      'tucopramp.errors.cedula_change_requires_support'
    )
    expect(queryByTestId('tucopramp-update-cedula-new')).toBeNull()
  })

  it('names a TI registered before the adults-only rule, but offers CC to change to', () => {
    const { getByText, getByTestId } = renderCedula(
      tucopramp((s) => (s.userProfile = { ...ownProfile, document_type: 'TI' }))
    )
    expect(
      getByText(
        'tucopramp.settings.updateCedula.currentValue, {"type":"tucopramp.documentType.TI","last4":"4567"}'
      )
    ).toBeTruthy()
    expect(getByTestId('tucopramp-cedula-update-doc-type-picker')).toHaveTextContent(
      'tucopramp.documentType.CC'
    )
    expect(es.tucopramp.documentType.TI).toBe('Tarjeta de identidad')
    expect(base.tucopramp.documentType.TI).toBe('Identity card')
  })

  it('keeps the form for a one-person wallet', () => {
    const { getByTestId, queryByTestId } = renderCedula(
      tucopramp((s) => (s.userProfile = ownProfile))
    )
    expect(queryByTestId('tucopramp-update-cedula-shared-wallet')).toBeNull()
    expect(getByTestId('tucopramp-update-cedula-new')).toBeTruthy()
  })
})

describe('purchase for another wallet', () => {
  it.each(['holder_required', 'onramp_destination_mismatch'])(
    'has its own message for %s in both languages',
    (code) => {
      const key = errorMessageKey(code)
      expect(key).toBe(`tucopramp.errors.${code}`)
      const leaf = key.split('.').pop() as string
      expect((base as any).tucopramp.errors[leaf]).toEqual(expect.any(String))
      expect((es as any).tucopramp.errors[leaf]).toEqual(expect.any(String))
    }
  )
})
