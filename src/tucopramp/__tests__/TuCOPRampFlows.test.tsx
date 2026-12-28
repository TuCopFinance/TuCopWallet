import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import { i18n as i18nType } from 'i18next'
import * as React from 'react'
import { Provider } from 'react-redux'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { NetworkId } from 'src/transactions/types'
import TuCOPRampOfframpFlow from 'src/tucopramp/TuCOPRampOfframpFlow'
import TuCOPRampOnrampFlow from 'src/tucopramp/TuCOPRampOnrampFlow'
import { getProofFile } from 'src/tucopramp/api'
import { useClientLimits } from 'src/tucopramp/clientLimits'
import { clearClientLimitErrors, rememberClientLimitError } from 'src/tucopramp/clientLimitErrors'
import {
  checkActiveOfframpOrder,
  checkActiveOnrampOrder,
  stopOfframpPolling,
  stopOnrampPolling,
} from 'src/tucopramp/saga'
import reducer, { State, offrampReset, onrampReset } from 'src/tucopramp/slice'
import { OfframpOrderResponse, OnrampOrderResponse, OrderDetail } from 'src/tucopramp/types'
import { formatHourMinute, formatShortDayMonth, getDatetimeDisplayString } from 'src/utils/time'
import { COPM_TOKEN_ID_MAINNET } from 'src/web3/networkConfig'
import { navigateToURI } from 'src/utils/linking'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockCeloTokenId, mockTokenBalances } from 'test/values'

jest.mock('src/statsig')
jest.mock('src/tucopramp/api', () => ({
  ...jest.requireActual('src/tucopramp/api'),
  getProofFile: jest.fn(),
}))
jest.mock('src/web3/contracts', () => ({
  ...jest.requireActual('src/web3/contracts'),
  getKeychainAccounts: jest.fn(async () => ({})),
}))
jest.mock('src/tucopramp/clientLimits', () => ({
  ...jest.requireActual('src/tucopramp/clientLimits'),
  useClientLimits: jest.fn(() => null),
}))
let mockWindowHeight = 874
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 402, height: mockWindowHeight, scale: 2, fontScale: 1 }),
}))
jest.mock('src/viem/prepareTransactions', () => ({
  ...jest.requireActual('src/viem/prepareTransactions'),
  getFeeCurrencyAndAmounts: jest.fn(
    jest.requireActual('src/viem/prepareTransactions').getFeeCurrencyAndAmounts
  ),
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

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'

const offrampOrder: OfframpOrderResponse = {
  order_id: 'off-1',
  status: 'AWAITING_DEPOSIT',
  auth_mode: 'wallet' as const,
  external_reference: null,
  gross_amount_cop: 150_000,
  fee_percent: 0,
  fee_amount_cop: 0,
  fee_absorbed_by: 'tucop' as const,
  net_amount_to_user_cop: 150_000,
  multisig_address: '0x1111111111111111111111111111111111111111',
  chain_id: 42220,
  gross_amount_copm: 150_000,
  expires_at: '2026-10-14T00:00:00Z',
}

const onrampOrder: OnrampOrderResponse = {
  order_id: 'on-1',
  status: 'AWAITING_PROOF',
  auth_mode: 'wallet' as const,
  external_reference: null,
  gross_amount_copm: 200_000,
  fee_percent: 0,
  fee_amount_cop: 0,
  fee_absorbed_by: 'tucop' as const,
  net_amount_to_user_cop: 200_000,
  receiving_account: { kind: 'bre_b_key', bre_b_key: '@tucop', display_name: 'TuCOP' },
  gross_amount_cop: 200_000,
  expires_at: '2026-10-14T00:00:00Z',
  proof_upload_required: true,
  instructions: '',
}

const processingDetail: OrderDetail = {
  id: 'off-9',
  order_type: 'offramp',
  status: 'PROCESSING',
  auth_mode: 'wallet' as const,
  external_reference: null,
  incoming_tx_hash: null,
  outgoing_tx_hash: null,
  refund_tx_hash: null,
  deposit_address: null,
  deposit_confirmed_via: null,
  incoming_tx_from_address: null,
  refund_address: null,
  refund_to_sender: null,
  refunded_at: null,
  rejected_reason: null,
  gross_amount_cop: 150_000,
  gross_amount_copm: 150_000,
  fee_percent: 0,
  fee_amount_cop: 0,
  fee_absorbed_by: 'tucop',
  net_amount_to_user_cop: 150_000,
  proofs_available: [],
  created_at: '2026-10-13T10:00:00Z',
  updated_at: '2026-10-13T10:00:00Z',
  expires_at: '2026-10-14T10:00:00Z',
}

const profile = {
  user_id: 'u-1',
  full_name: 'Ana Maria Perez Gomez',
  document_type: 'CC' as const,
  cedula_last_4: '5678',
  primary_email: 'ana@example.com',
  primary_phone: null,
  wallets_count: 1,
  persons_count: 1,
}

const savedSale = {
  method: 'bank_account' as const,
  bre_b_key: null,
  bank_code: '007',
  bank_account_type: 'savings',
  bank_account_number: '1234567890',
  full_name: 'Ana Maria Perez Gomez',
  cedula: '1012345678',
  email: 'ana@example.com',
  lastUsedAt: 1,
}

const quote = {
  quote_id: 'q-1',
  gross_amount_cop: 200_000,
  gross_amount_copm: 200_000,
  fee_percent: 0,
  fee_amount_cop: 0,
  fee_absorbed_by: 'tucop' as const,
  net_amount_to_user_cop: 200_000,
  display_text: '',
  remaining_daily_cop: 800_000,
  remaining_monthly_cop: 2_800_000,
  expires_at: '2026-10-14T00:00:00Z',
}

function tucopramp(mutate: (s: State) => void = () => undefined): RootState['tucopramp'] {
  const state: State = JSON.parse(JSON.stringify(reducer(undefined, { type: 'init' })))
  mutate(state)
  return state
}

function makeStore(
  state: RootState['tucopramp'],
  sentTransactionLog: RootState['sentTransactionLog'] = { byFlow: {} }
) {
  return createMockStore({
    web3: { account: USER },
    tucopramp: state,
    sentTransactionLog,
    tokens: {
      tokenBalances: {
        [mockCeloTokenId]: mockTokenBalances[mockCeloTokenId],
        [COPM_TOKEN_ID_MAINNET]: {
          tokenId: COPM_TOKEN_ID_MAINNET,
          networkId: NetworkId['celo-mainnet'],
          address: '0x8a567e2ae79ca692bd748ab832081c45de4041ea',
          symbol: 'COPm',
          name: 'Peso digital',
          decimals: 18,
          imageUrl: '',
          balance: '1000000',
          priceUsd: '0.00031',
          priceFetchedAt: Date.now(),
          isFeeCurrency: true,
        },
      },
    },
  })
}

function renderOfframp(
  state: RootState['tucopramp'],
  sentTransactionLog?: RootState['sentTransactionLog'],
  params?: StackParamList[Screens.TuCOPRampOfframpFlow]
) {
  const store = makeStore(state, sentTransactionLog)
  const utils = render(
    <Provider store={store}>
      <TuCOPRampOfframpFlow {...getMockStackScreenProps(Screens.TuCOPRampOfframpFlow, params)} />
    </Provider>
  )
  return { ...utils, store }
}

function getByTestIdSafe(get: (id: string) => unknown, id: string) {
  try {
    return get(id)
  } catch {
    return null
  }
}

function renderOnramp(
  state: RootState['tucopramp'],
  params?: StackParamList[Screens.TuCOPRampOnrampFlow]
) {
  const store = makeStore(state)
  const utils = render(
    <Provider store={store}>
      <TuCOPRampOnrampFlow {...getMockStackScreenProps(Screens.TuCOPRampOnrampFlow, params)} />
    </Provider>
  )
  return { ...utils, store }
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getFeatureGate).mockReturnValue(true)
})

// The email step always shows on a sale: type one when it is empty, then go on.
function confirmEmail(getByTestId: (id: string) => any, value = 'ana@correo.com') {
  const input = getByTestId('tucopramp-offramp-email')
  if (!input.props.value) fireEvent.changeText(input, value)
  fireEvent.press(getByTestId('tucopramp-offramp-get-quote'))
}

describe('TuCOPRampOfframpFlow', () => {
  it('catches a blocked level on the sale amount step and offers support', () => {
    jest.mocked(useClientLimits).mockReturnValue({
      level: 1,
      level_name: 'nuevo',
      manual: false,
      blocked: true,
      next_level: null,
      services: {},
    })
    try {
      const { getByTestId, queryByTestId, queryByText } = renderOfframp(
        tucopramp((s) => (s.offramp.activeCheckStatus = 'done'))
      )
      expect(getByTestId('tucopramp-offramp-level-blocked')).toBeTruthy()
      expect(queryByText('tucopramp.steps.sellAmountTitle')).toBeNull()
      expect(queryByTestId('tucopramp-offramp-amount')).toBeNull()
      expect(queryByTestId('tucopramp-offramp-keypad')).toBeNull()
      expect(queryByTestId('tucopramp-offramp-amount-continue')).toBeNull()
      expect(queryByTestId('ramp-step-badge-step')).toBeNull()
      fireEvent.press(getByTestId('tucopramp-offramp-blocked-support'))
      expect(navigate).toHaveBeenCalledWith(Screens.SupportContact)
    } finally {
      jest.mocked(useClientLimits).mockReturnValue(null)
    }
  })

  it('never blocks the sale while the level is loading or could not be read', () => {
    const { getByTestId, queryByTestId } = renderOfframp(
      tucopramp((s) => (s.offramp.activeCheckStatus = 'done'))
    )
    expect(queryByTestId('tucopramp-offramp-level-blocked')).toBeNull()
    expect(getByTestId('tucopramp-offramp-amount')).toBeTruthy()
    expect(getByTestId('tucopramp-offramp-amount-continue')).toBeTruthy()
  })

  describe('with the amount and destination set in Retirar', () => {
    const blockedLevel = {
      level: 1,
      level_name: 'nuevo',
      manual: false,
      blocked: true,
      next_level: null,
      services: {},
    }
    const retirarParams = {
      prefill: {
        amountCop: '150000',
        payout: { method: 'bre_b_key' as const, breBKey: '@juanaperez' },
      },
    }
    afterEach(() => jest.mocked(useClientLimits).mockReturnValue(null))

    it('stops at the first step with the notice and support, and never quotes', () => {
      jest.mocked(useClientLimits).mockReturnValue(blockedLevel)
      const { getByTestId, queryByTestId, store } = renderOfframp(
        tucopramp((s) => (s.offramp.activeCheckStatus = 'done')),
        undefined,
        retirarParams
      )
      expect(getByTestId('tucopramp-offramp-level-blocked')).toBeTruthy()
      expect(queryByTestId('tucopramp-offramp-step-name')).toBeNull()
      expect(queryByTestId('tucopramp-offramp-prefill-summary')).toBeNull()
      expect(queryByTestId('ramp-step-badge-step')).toBeNull()
      expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/requestOfframpQuote')
      fireEvent.press(getByTestId('tucopramp-offramp-blocked-support'))
      expect(navigate).toHaveBeenCalledWith(Screens.SupportContact)
    })

    it('shows the notice when the level arrives late, on a later step', () => {
      const { getByTestId, queryByTestId, store, rerender } = renderOfframp(
        tucopramp((s) => (s.offramp.activeCheckStatus = 'done')),
        undefined,
        retirarParams
      )
      expect(getByTestId('tucopramp-offramp-step-name')).toBeTruthy()
      jest.mocked(useClientLimits).mockReturnValue(blockedLevel)
      rerender(
        <Provider store={store}>
          <TuCOPRampOfframpFlow
            {...getMockStackScreenProps(Screens.TuCOPRampOfframpFlow, retirarParams)}
          />
        </Provider>
      )
      expect(getByTestId('tucopramp-offramp-level-blocked')).toBeTruthy()
      expect(queryByTestId('tucopramp-offramp-step-name')).toBeNull()
      expect(getByTestId('tucopramp-offramp-blocked-support')).toBeTruthy()
    })

    it('never covers an order that already exists', () => {
      jest.mocked(useClientLimits).mockReturnValue(blockedLevel)
      const { queryByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.status = 'cancelled'
          s.offramp.activeCheckStatus = 'done'
        }),
        undefined,
        retirarParams
      )
      expect(queryByTestId('tucopramp-offramp-level-blocked')).toBeNull()
      expect(queryByTestId('tucopramp-offramp-blocked-support')).toBeNull()
    })
  })

  it('does not ask again for the amount and bank account chosen in Retirar', () => {
    const { getByTestId, queryByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.activeCheckStatus = 'done'
        s.banks = [
          { code: '007', display_name: 'Banco Siete', supported_account_types: ['savings'] },
        ] as any
        s.offramp.lastPayout = { method: 'bre_b_key', bre_b_key: '@otra' } as any
      }),
      undefined,
      {
        prefill: {
          amountCop: '150000',
          payout: {
            method: 'bank_account',
            bankCode: '007',
            accountType: 'savings',
            accountNumber: '1234567890',
          },
        },
      }
    )
    expect(queryByTestId('tucopramp-offramp-amount')).toBeNull()
    expect(queryByTestId('tucopramp-offramp-bank')).toBeNull()
    const summary = getByTestId('tucopramp-offramp-prefill-summary')
    expect(summary).toHaveTextContent(/150.000/)
    expect(summary).toHaveTextContent(/Banco Siete \*\*\*\*7890/)
    expect(getByTestId('tucopramp-offramp-step-name')).toBeTruthy()
    fireEvent.press(getByTestId('tucopramp-offramp-prefill-change'))
    expect(navigateBack).toHaveBeenCalled()
  })

  it('shows the Bre-B key chosen in Retirar masked in the summary', () => {
    const { getByTestId, queryByTestId } = renderOfframp(
      tucopramp((s) => (s.offramp.activeCheckStatus = 'done')),
      undefined,
      { prefill: { amountCop: '150000', payout: { method: 'bre_b_key', breBKey: '@juanaperez' } } }
    )
    expect(queryByTestId('tucopramp-offramp-brebkey')).toBeNull()
    expect(getByTestId('tucopramp-offramp-prefill-summary')).toHaveTextContent(/@ju\*\*\*ez/)
  })

  describe('email step', () => {
    const keyOnly = {
      prefill: { amountCop: '150000', payout: { method: 'bre_b_key', breBKey: '@anaperez' } },
    } as const

    it('comes filled in to confirm when the ramp has the email, and stays editable', () => {
      const { getByTestId, queryByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.activeCheckStatus = 'done'
          s.userProfile = profile
        }),
        undefined,
        keyOnly
      )
      fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
      expect(getByTestId('tucopramp-offramp-step-email')).toHaveTextContent(
        /tucopramp\.steps\.emailConfirmTitle/
      )
      expect(getByTestId('tucopramp-offramp-step-email')).toHaveTextContent(
        /tucopramp\.steps\.emailConfirmHelper/
      )
      expect(getByTestId('tucopramp-offramp-email').props.value).toBe('ana@example.com')
      expect(getByTestId('tucopramp-offramp-get-quote')).not.toBeDisabled()
      fireEvent.changeText(getByTestId('tucopramp-offramp-email'), 'ana@')
      expect(getByTestId('tucopramp-offramp-get-quote')).toBeDisabled()
      expect(queryByTestId('tucopramp-offramp-email-invalid')).toBeNull()
      fireEvent(getByTestId('tucopramp-offramp-email'), 'blur')
      expect(getByTestId('tucopramp-offramp-email-invalid')).toHaveTextContent(
        'tucopramp.steps.emailInvalid'
      )
      expect(getByTestId('tucopramp-offramp-email')).toHaveStyle({ borderColor: Colors.error })
    })

    const savedKeyWithEmail = {
      method: 'bre_b_key',
      bre_b_key: '@anaperez',
      bank_code: null,
      bank_account_type: null,
      bank_account_number: null,
      full_name: 'Ana Maria Perez Gomez',
      cedula: '1012345678',
      email: 'guardado@correo.com',
      lastUsedAt: 1,
    }

    it('keeps the ramp email over one saved on the phone for that key', () => {
      const { getByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.activeCheckStatus = 'done'
          s.userProfile = profile
          s.offramp.savedPayoutProfiles = [savedKeyWithEmail] as any
        }),
        undefined,
        keyOnly
      )
      expect(getByTestId('tucopramp-offramp-step-email')).toHaveTextContent(
        /tucopramp\.steps\.emailConfirmTitle/
      )
      expect(getByTestId('tucopramp-offramp-email').props.value).toBe('ana@example.com')
    })

    it('leaves the field empty when only the phone has an email saved', () => {
      const { getByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.activeCheckStatus = 'done'
          s.userProfile = { ...profile, primary_email: null } as any
          s.offramp.savedPayoutProfiles = [savedKeyWithEmail] as any
        }),
        undefined,
        keyOnly
      )
      expect(getByTestId('tucopramp-offramp-step-email')).toHaveTextContent(
        /tucopramp\.steps\.sellEmailTitle/
      )
      expect(getByTestId('tucopramp-offramp-email').props.value).toBe('')
      expect(getByTestId('tucopramp-offramp-get-quote')).toBeDisabled()
    })

    it('comes empty with no way past it when the ramp has no email', () => {
      const { getByTestId, store } = renderOfframp(
        tucopramp((s) => {
          s.offramp.activeCheckStatus = 'done'
          s.userProfile = { ...profile, primary_email: null } as any
        }),
        undefined,
        keyOnly
      )
      fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
      expect(getByTestId('tucopramp-offramp-step-email')).toHaveTextContent(
        /tucopramp\.steps\.sellEmailTitle/
      )
      expect(getByTestId('tucopramp-offramp-step-email')).toHaveTextContent(
        /tucopramp\.steps\.emailHelper/
      )
      expect(getByTestId('tucopramp-offramp-email').props.value).toBe('')
      expect(getByTestId('tucopramp-offramp-get-quote')).toBeDisabled()
      fireEvent.press(getByTestId('tucopramp-offramp-get-quote'))
      expect(getByTestId('tucopramp-offramp-step-email')).toBeTruthy()
      expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/requestOfframpQuote')
    })
  })

  it('asks one missing question per screen and needs a name of two words', () => {
    const { getByTestId, queryByTestId, store } = renderOfframp(
      tucopramp((s) => (s.offramp.activeCheckStatus = 'done')),
      undefined,
      { prefill: { amountCop: '150000', payout: { method: 'bre_b_key', breBKey: '@juanaperez' } } }
    )
    fireEvent.changeText(getByTestId('tucopramp-offramp-fullname'), 'Juana')
    expect(getByTestId('tucopramp-offramp-fullname-incomplete')).toBeTruthy()
    expect(getByTestId('tucopramp-offramp-name-continue')).toBeDisabled()
    fireEvent.changeText(getByTestId('tucopramp-offramp-fullname'), 'juana  perez')
    expect(getByTestId('tucopramp-offramp-step-name')).toBeTruthy()
    fireEvent.press(getByTestId('tucopramp-offramp-name-continue'))

    expect(queryByTestId('tucopramp-offramp-step-name')).toBeNull()
    fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1020304050')
    fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))

    // A new client must give an email: no skip, and only a valid one goes on.
    expect(getByTestId('tucopramp-offramp-step-email')).toBeTruthy()
    expect(getByTestId('tucopramp-offramp-get-quote')).toBeDisabled()
    fireEvent.changeText(getByTestId('tucopramp-offramp-email'), 'juana@')
    expect(getByTestId('tucopramp-offramp-get-quote')).toBeDisabled()
    fireEvent.changeText(getByTestId('tucopramp-offramp-email'), '  juana@correo.com ')
    fireEvent.press(getByTestId('tucopramp-offramp-get-quote'))
    expect(store.getActions()).toContainEqual(
      expect.objectContaining({
        type: 'tucopramp/requestOfframpQuote',
        payload: expect.objectContaining({ gross_amount_cop: 150000, cedula: '1020304050' }),
      })
    )
  })

  it('asks again whose account it is when "A mi" picks an account saved as another person\'s', () => {
    const { getByTestId, store } = renderOfframp(
      tucopramp((s) => {
        s.offramp.activeCheckStatus = 'done'
        s.userProfile = profile
        s.offramp.savedPayoutProfiles = [
          {
            ...savedSale,
            method: 'bre_b_key',
            bre_b_key: '@rosagomez',
            bank_code: null,
            bank_account_type: null,
            bank_account_number: null,
            full_name: 'Rosa Gomez',
            cedula: '52123456',
          },
        ] as any
      }),
      undefined,
      { prefill: { amountCop: '150000', payout: { method: 'bre_b_key', breBKey: '@rosagomez' } } }
    )
    fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
    fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
    confirmEmail(getByTestId)
    expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/requestOfframpQuote')
    fireEvent.press(getByTestId('tucopramp-offramp-step-owner/third_party'))
    expect(getByTestId('tucopramp-offramp-step-holder/name').props.value).toBe('Rosa Gomez')
    expect(getByTestId('tucopramp-offramp-step-holder/document').props.value).toBe('52123456')
    fireEvent.press(getByTestId('tucopramp-offramp-step-holder/continue'))
    expect(getByTestId('tucopramp-offramp-step-holder-reason/continue')).toBeDisabled()
    fireEvent.changeText(getByTestId('tucopramp-offramp-step-holder-reason/reason'), 'es mi mama')
    fireEvent.press(getByTestId('tucopramp-offramp-step-holder-reason/continue'))
    expect(store.getActions().map((a) => a.type)).toContain('tucopramp/requestOfframpQuote')
  })

  it('asks again when "A mi" picks an account saved as someone else\'s without their data', () => {
    const { getByTestId, store } = renderOfframp(
      tucopramp((s) => {
        s.offramp.activeCheckStatus = 'done'
        s.userProfile = profile
        s.offramp.savedPayoutProfiles = [
          {
            ...savedSale,
            method: 'bre_b_key',
            bre_b_key: '@rosagomez',
            bank_code: null,
            bank_account_type: null,
            bank_account_number: null,
            full_name: '',
            cedula: '',
          },
        ] as any
      }),
      undefined,
      { prefill: { amountCop: '150000', payout: { method: 'bre_b_key', breBKey: '@rosagomez' } } }
    )
    fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
    fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
    confirmEmail(getByTestId)
    expect(getByTestId('tucopramp-offramp-step-owner')).toBeTruthy()
    expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/requestOfframpQuote')
    fireEvent.press(getByTestId('tucopramp-offramp-step-owner/own'))
    expect(store.getActions().map((a) => a.type)).toContain('tucopramp/requestOfframpQuote')
  })

  it('asks whose account it is from "A mi" when the user\'s last 4 digits are not known', () => {
    const { getByTestId, store } = renderOfframp(
      tucopramp((s) => {
        s.offramp.activeCheckStatus = 'done'
        s.offramp.savedPayoutProfiles = [
          {
            ...savedSale,
            method: 'bre_b_key',
            bre_b_key: '@rosagomez',
            bank_code: null,
            bank_account_type: null,
            bank_account_number: null,
            full_name: 'Rosa Gomez',
            cedula: '52123456',
          },
        ] as any
      }),
      undefined,
      { prefill: { amountCop: '150000', payout: { method: 'bre_b_key', breBKey: '@rosagomez' } } }
    )
    // The saved data may be another person's, so the user's own name comes first.
    expect(getByTestId('tucopramp-offramp-step-name')).toBeTruthy()
    expect(getByTestId('tucopramp-offramp-fullname').props.value).toBe('')
    expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/requestOfframpQuote')
  })

  describe('whose account receives, when the data changes under the answer', () => {
    const rosaKey = {
      ...savedSale,
      method: 'bre_b_key' as const,
      bre_b_key: '@rosagomez',
      bank_code: null,
      bank_account_type: null,
      bank_account_number: null,
      full_name: 'Rosa Gomez',
      cedula: '52123456',
    }
    const aMi = {
      prefill: {
        amountCop: '150000',
        payout: { method: 'bre_b_key' as const, breBKey: '@rosagomez' },
      },
    }
    const withState = (mutate: (s: State) => void) =>
      tucopramp((s) => {
        s.offramp.activeCheckStatus = 'done'
        s.offramp.savedPayoutProfiles = [rosaKey] as any
        mutate(s)
      })
    const renderSwappable = (
      state: RootState['tucopramp'],
      params?: StackParamList[Screens.TuCOPRampOfframpFlow]
    ) => {
      const props = getMockStackScreenProps(Screens.TuCOPRampOfframpFlow, params)
      const tree = (next: RootState['tucopramp']) => {
        const store = makeStore(next)
        return {
          store,
          element: (
            <Provider store={store}>
              <TuCOPRampOfframpFlow {...props} />
            </Provider>
          ),
        }
      }
      const first = tree(state)
      const utils = render(first.element)
      return {
        ...utils,
        props,
        store: first.store,
        swapState: (next: RootState['tucopramp']) => {
          const again = tree(next)
          utils.rerender(again.element)
          return again.store
        },
      }
    }

    it('keeps the answer and the typed data when /me lands on the holder step', () => {
      const { getByTestId, swapState } = renderSwappable(
        withState((s) => (s.userProfile = profile)),
        aMi
      )
      fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
      confirmEmail(getByTestId)
      fireEvent.press(getByTestId('tucopramp-offramp-step-owner/third_party'))
      fireEvent.press(getByTestId('tucopramp-offramp-step-holder/continue'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-step-holder-reason/reason'), 'es mi mama')
      // /me answers again with a new object.
      const store = swapState(withState((s) => (s.userProfile = { ...profile })))
      expect(getByTestId('tucopramp-offramp-step-holder-reason/reason').props.value).toBe(
        'es mi mama'
      )
      fireEvent.press(getByTestId('tucopramp-offramp-step-holder-reason/continue'))
      expect(store.getActions().map((a) => a.type)).toContain('tucopramp/requestOfframpQuote')
    })

    it("asks the user's own name and document while /me is not known, never the saved person's", () => {
      const { getByTestId, store } = renderSwappable(
        withState(() => undefined),
        aMi
      )
      // The saved data is not the client's until /me says so.
      expect(getByTestId('tucopramp-offramp-fullname').props.value).toBe('')
      fireEvent.changeText(getByTestId('tucopramp-offramp-fullname'), 'Ana Perez')
      fireEvent.press(getByTestId('tucopramp-offramp-name-continue'))
      expect(getByTestId('tucopramp-offramp-cedula').props.value).toBe('')
      fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-email'), 'ana@correo.com')
      fireEvent.press(getByTestId('tucopramp-offramp-get-quote'))
      fireEvent.press(getByTestId('tucopramp-offramp-step-owner/own'))
      const quoteCall = store.getActions().find((a) => a.type === 'tucopramp/requestOfframpQuote')
      expect(quoteCall?.payload).toEqual(expect.objectContaining({ cedula: '1012345678' }))
    })

    it('keeps what the user typed and lets Continuar go on when /me arrives after the answer', () => {
      const { getByTestId, swapState } = renderSwappable(
        withState(() => undefined),
        aMi
      )
      fireEvent.changeText(getByTestId('tucopramp-offramp-fullname'), 'Ana Perez')
      fireEvent.press(getByTestId('tucopramp-offramp-name-continue'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-email'), 'ana@correo.com')
      fireEvent.press(getByTestId('tucopramp-offramp-get-quote'))
      fireEvent.press(getByTestId('tucopramp-offramp-step-owner/third_party'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-step-holder/name'), 'Rosa Gomez')
      fireEvent.changeText(getByTestId('tucopramp-offramp-step-holder/document'), '52123456')
      fireEvent.press(getByTestId('tucopramp-offramp-step-holder/continue'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-step-holder-reason/reason'), 'es mi mama')
      const store = swapState(withState((s) => (s.userProfile = profile)))
      expect(getByTestId('tucopramp-offramp-step-holder-reason/reason').props.value).toBe(
        'es mi mama'
      )
      fireEvent.press(getByTestId('tucopramp-offramp-step-holder-reason/continue'))
      const quoteCall = store.getActions().find((a) => a.type === 'tucopramp/requestOfframpQuote')
      expect(quoteCall?.payload).toEqual(expect.objectContaining({ cedula: '1012345678' }))
    })

    it('sends "Mia" back to the name when /me says shared while the owner is asked', () => {
      const { getByTestId, swapState } = renderSwappable(
        withState((s) => (s.userProfile = profile)),
        aMi
      )
      fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
      confirmEmail(getByTestId)
      expect(getByTestId('tucopramp-offramp-step-owner')).toBeTruthy()
      // /me answers that the wallet is shared: the prefilled name is taken back out.
      swapState(withState((s) => (s.userProfile = { ...profile, persons_count: 2 } as any)))
      fireEvent.press(getByTestId('tucopramp-offramp-step-owner/own'))
      expect(getByTestId('tucopramp-offramp-step-name')).toBeTruthy()
    })

    it('requests the quote when "Mia" is answered on a valid form opened without prefill', () => {
      const { getByTestId, store } = renderSwappable(
        tucopramp((s) => {
          s.offramp.activeCheckStatus = 'done'
          s.userProfile = profile
        })
      )
      fireEvent.changeText(getByTestId('tucopramp-offramp-amount'), '150000')
      fireEvent.press(getByTestId('tucopramp-offramp-amount-continue'))
      fireEvent.press(getByTestId('tucopramp-offramp-payout-breb'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-brebkey'), '@juan')
      fireEvent.press(getByTestId('tucopramp-offramp-details-continue'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
      confirmEmail(getByTestId)
      fireEvent.press(getByTestId('tucopramp-offramp-step-owner/own'))
      expect(store.getActions().map((a) => a.type)).toContain('tucopramp/requestOfframpQuote')
    })

    describe('saved bank account type', () => {
      const accountA = {
        ...savedSale,
        bank_code: '007',
        bank_account_type: 'checking',
        bank_account_number: '1111111111',
      }
      const bankState = (mutate: (s: State) => void = () => undefined) =>
        tucopramp((s) => {
          s.offramp.activeCheckStatus = 'done'
          s.banks = [
            {
              code: '007',
              display_name: 'Banco Uno',
              supported_account_types: ['savings', 'checking'],
            },
          ] as any
          s.offramp.savedPayoutProfiles = [accountA] as any
          mutate(s)
        })
      const toAccount = (getByTestId: (id: string) => any, number: string) => {
        fireEvent.changeText(getByTestId('tucopramp-offramp-amount'), '150000')
        fireEvent.press(getByTestId('tucopramp-offramp-amount-continue'))
        fireEvent.press(getByTestId('tucopramp-offramp-payout-bank'))
        fireEvent.press(getByTestId('tucopramp-offramp-bank'))
        fireEvent.press(getByTestId('tucopramp-offramp-bank-option-007'))
        fireEvent.changeText(getByTestId('tucopramp-offramp-account-number'), number)
      }
      const pickType = (getByTestId: (id: string) => any, type: string) => {
        fireEvent.press(getByTestId('tucopramp-offramp-account-type'))
        fireEvent.press(getByTestId(`tucopramp-offramp-account-type-option-${type}`))
      }

      it('keeps the type the user picked when /me arrives later', () => {
        const { getByTestId, swapState } = renderSwappable(bankState())
        toAccount(getByTestId, '1111111111')
        expect(getByTestId('tucopramp-offramp-account-type')).toHaveTextContent(
          'tucopramp.accountType_checking'
        )
        pickType(getByTestId, 'savings')
        swapState(bankState((s) => (s.userProfile = profile)))
        expect(getByTestId('tucopramp-offramp-account-type')).toHaveTextContent(
          'tucopramp.accountType_savings'
        )
      })

      it('applies the saved type again when the user comes back to that account', () => {
        const { getByTestId } = renderSwappable(bankState((s) => (s.userProfile = profile)))
        toAccount(getByTestId, '1111111111')
        expect(getByTestId('tucopramp-offramp-account-type')).toHaveTextContent(
          'tucopramp.accountType_checking'
        )
        fireEvent.changeText(getByTestId('tucopramp-offramp-account-number'), '2222222222')
        pickType(getByTestId, 'savings')
        fireEvent.changeText(getByTestId('tucopramp-offramp-account-number'), '1111111111')
        expect(getByTestId('tucopramp-offramp-account-type')).toHaveTextContent(
          'tucopramp.accountType_checking'
        )
      })
    })

    it("does not carry a saved person's data to the holder of another key", () => {
      const { getByTestId } = renderSwappable(withState((s) => (s.userProfile = profile)))
      fireEvent.changeText(getByTestId('tucopramp-offramp-amount'), '150000')
      fireEvent.press(getByTestId('tucopramp-offramp-amount-continue'))
      fireEvent.press(getByTestId('tucopramp-offramp-payout-breb'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-brebkey'), '@rosagomez')
      fireEvent.changeText(getByTestId('tucopramp-offramp-brebkey'), '@otra')
      fireEvent.press(getByTestId('tucopramp-offramp-details-continue'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
      confirmEmail(getByTestId)
      fireEvent.press(getByTestId('tucopramp-offramp-step-owner/third_party'))
      expect(getByTestId('tucopramp-offramp-step-holder/name').props.value).toBe('')
      expect(getByTestId('tucopramp-offramp-step-holder/document').props.value).toBe('')
    })

    it('asks again when the user goes back and changes the account or key', async () => {
      const backHandler = jest.requireMock('react-native/Libraries/Utilities/BackHandler')
      jest.mocked(backHandler.addEventListener).mockClear()
      const { getByTestId } = renderSwappable(
        tucopramp((s) => {
          s.offramp.activeCheckStatus = 'done'
          s.userProfile = profile
        })
      )
      fireEvent.changeText(getByTestId('tucopramp-offramp-amount'), '150000')
      fireEvent.press(getByTestId('tucopramp-offramp-amount-continue'))
      fireEvent.press(getByTestId('tucopramp-offramp-payout-breb'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-brebkey'), '@juan')
      fireEvent.press(getByTestId('tucopramp-offramp-details-continue'))
      fireEvent.changeText(getByTestId('tucopramp-offramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-offramp-document-continue'))
      confirmEmail(getByTestId)
      fireEvent.press(getByTestId('tucopramp-offramp-step-owner/own'))
      // Android back runs the same step back as the header button.
      const pressStepBack = async () => {
        const calls = jest
          .mocked(backHandler.addEventListener)
          .mock.calls.filter(([event]: [string]) => event === 'hardwareBackPress')
        const handler = calls[calls.length - 1][1] as () => boolean
        await act(async () => {
          handler()
        })
      }
      // Back to the details step, one screen at a time.
      for (let i = 0; i < 5 && !getByTestIdSafe(getByTestId, 'tucopramp-offramp-brebkey'); i++) {
        await pressStepBack()
      }
      fireEvent.changeText(getByTestId('tucopramp-offramp-brebkey'), '@otra')
      fireEvent.press(getByTestId('tucopramp-offramp-details-continue'))
      expect(getByTestId('tucopramp-offramp-step-owner')).toBeTruthy()
    })
  })

  it('formats the amount with es-CO dots and accepts a pasted "100.000"', () => {
    const { getByTestId } = renderOfframp(tucopramp((s) => (s.offramp.activeCheckStatus = 'done')))
    const input = getByTestId('tucopramp-offramp-amount')
    fireEvent.changeText(input, '100.000')
    expect(input.props.value).toBe('COP$100.000')
    fireEvent.changeText(input, '1500000')
    expect(input.props.value).toBe('COP$1.500.000')
    fireEvent.changeText(input, '100,000')
    expect(input.props.value).toBe('COP$100.000')
  })

  it('does not preselect a bank', () => {
    const { getByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.activeCheckStatus = 'done'
        s.banks = [
          {
            code: 'bancolombia',
            display_name: 'Bancolombia',
            supported_account_types: ['savings', 'checking'],
          },
        ] as any
      })
    )
    passSellAmountStep(getByTestId)
    expect(getByTestId('tucopramp-offramp-bank')).toHaveTextContent('tucopramp.bankPickerDefault')
  })

  it('renders a resumed PROCESSING order without a local order and polls it', () => {
    const { getByTestId, store } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'processing'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.activeOrderId = processingDetail.id
        s.offramp.activeOrderDetail = processingDetail
      })
    )
    expect(getByTestId('tucopramp-offramp-status-heading')).toHaveTextContent(
      'rampWithdraw.progress.title'
    )
    expect(getByTestId('tucopramp-offramp-timeline/2/current')).toBeTruthy()
    expect(store.getActions()).toContainEqual(
      expect.objectContaining({
        type: 'tucopramp/pollOfframpOrder',
        payload: { orderId: 'off-9' },
      })
    )
  })

  it('shows "en camino" and no cancel once the deposit tx was broadcast', () => {
    const { getByTestId, queryByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'awaiting-deposit'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.currentOrder = offrampOrder
        s.offramp.depositTxHash = '0xabc'
        s.offramp.depositTxStatus = 'submitted'
      })
    )
    expect(getByTestId('tucopramp-offramp-status-heading')).toHaveTextContent(
      'rampWithdraw.progress.title'
    )
    expect(getByTestId('tucopramp-offramp-timeline/0/done')).toBeTruthy()
    expect(getByTestId('tucopramp-offramp-timeline/1/current')).toBeTruthy()
    expect(queryByTestId('tucopramp-offramp-cancel-order-button')).toBeNull()
  })

  it('shows a refused cancel with the payment in flight as on its way, not as an error', () => {
    const { getByTestId, queryByTestId, store } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'awaiting-deposit'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.currentOrder = offrampOrder
        s.offramp.depositTxHash = null
        s.offramp.depositTxStatus = 'submitted'
        s.offramp.errorCode = 'deposit_in_flight'
      })
    )
    expect(getByTestId('tucopramp-offramp-status-heading')).toHaveTextContent(
      'rampWithdraw.progress.title'
    )
    expect(getByTestId('tucopramp-offramp-cancel-in-flight')).toHaveTextContent(
      'tucopramp.errors.deposit_in_flight'
    )
    expect(queryByTestId('tucopramp-offramp-error-body')).toBeNull()
    expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/sendOfframpDeposit')
  })

  it('never prepares a deposit without the address the order pays to, and reloads on retry', () => {
    const withoutMultisig = { ...offrampOrder, multisig_address: undefined }
    const { getByTestId, store } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'awaiting-deposit'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.currentOrder = withoutMultisig
      })
    )
    expect(getByTestId('tucopramp-offramp-deposit-tx-error')).toHaveTextContent(
      'tucopramp.depositDetailsMissing'
    )
    expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/sendOfframpDeposit')
    store.clearActions()
    fireEvent.press(getByTestId('tucopramp-offramp-retry-deposit'))
    const types = store.getActions().map((a) => a.type)
    expect(types).toContain('tucopramp/checkActiveOfframpOrder')
    expect(types).not.toContain('tucopramp/offrampDepositRetry')
  })

  it('offers a resend (primary) and keeps cancel secondary after a failed deposit', () => {
    const { getByTestId, store } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'awaiting-deposit'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.currentOrder = offrampOrder
        s.offramp.depositTxStatus = 'failed'
        s.offramp.depositTxErrorCode = 'broadcast_failed'
      })
    )
    expect(getByTestId('tucopramp-offramp-status-heading')).toHaveTextContent(
      'rampWithdraw.sendFailed.titlePesos'
    )
    expect(getByTestId('tucopramp-offramp-status-heading')).toHaveTextContent(
      'rampCommon.moneyNotMoved'
    )
    expect(getByTestId('tucopramp-offramp-cancel-order-button')).toBeTruthy()
    fireEvent.press(getByTestId('tucopramp-offramp-retry-deposit'))
    expect(store.getActions()).toContainEqual({ type: 'tucopramp/offrampDepositRetry' })
  })

  it('never offers cancel when the deposit is in the sent-tx log, even after a reported failure', () => {
    const { queryByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'awaiting-deposit'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.currentOrder = offrampOrder
        s.offramp.depositTxStatus = 'failed'
        s.offramp.depositTxErrorCode = 'broadcast_failed'
      }),
      {
        byFlow: {
          [`offramp-deposit-${offrampOrder.order_id}`]: [
            {
              flowId: `offramp-deposit-${offrampOrder.order_id}`,
              index: 0,
              nonce: 4,
              hash: '0xsent',
              status: 'pending',
            },
          ],
        },
      }
    )
    expect(queryByTestId('tucopramp-offramp-cancel-order-button')).toBeNull()
  })

  it('shows a resumed order whose deposit was already broadcast as on its way, without cancel', () => {
    const { getByTestId, queryByTestId, queryAllByText } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'awaiting-deposit'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.activeOrderId = processingDetail.id
        s.offramp.activeOrderDetail = { ...processingDetail, status: 'AWAITING_DEPOSIT' }
        s.offramp.activeOrderMissingMultisig = true
        s.offramp.depositTxHash = '0xsent'
        s.offramp.depositTxStatus = 'submitted'
      })
    )
    expect(getByTestId('tucopramp-active-order-heading')).toHaveTextContent(
      'tucopramp.depositSubmittedHeading'
    )
    expect(queryAllByText('tucopramp.depositSubmittedBody')).toHaveLength(1)
    expect(queryByTestId('tucopramp-offramp-active-cancel')).toBeNull()
    expect(queryByTestId('tucopramp-active-order-cancel-hint')).toBeNull()
  })

  it('shows the per-order bounds, not the integrator cupo, on amount_limit_exceeded', () => {
    const { getByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'error'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.errorCode = 'amount_limit_exceeded'
        s.offramp.errorRemainingDailyCop = 50_000
        s.offramp.errorRemainingMonthlyCop = 1_200_000
      })
    )
    const limitsText = getByTestId('tucopramp-offramp-error-limits')
    expect(limitsText).toHaveTextContent(
      /tucopramp.orderLimitsSummary.*"min":"100.000".*"max":"2.000.000"/
    )
    expect(limitsText).not.toHaveTextContent(/1.200.000/)
  })

  it("explains a refusal by the person's own level with its numbers", () => {
    clearClientLimitErrors()
    rememberClientLimitError({
      code: 'client_limit_exceeded',
      check: 'day',
      service: 'p2p_offramp',
      currency: 'COP',
      level: 1,
      limit: '1000000',
      remaining: '200000',
      resets_at: '2026-12-11T05:00:00.000Z',
    })
    const { getByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'error'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.errorCode = 'client_limit_exceeded'
      })
    )
    const body = getByTestId('tucopramp-offramp-error-body')
    expect(body).toHaveTextContent(/clientLimits.errors.day/)
    expect(body).toHaveTextContent(/1\.000\.000/)
    expect(body).toHaveTextContent(/200\.000/)
    expect(body).toHaveTextContent(/clientLimits.errors.resetsAt/)
  })

  it('opens the level from the amount limit error instead of a level card', () => {
    const { getByTestId, queryByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.activeCheckStatus = 'done'
      })
    )
    expect(queryByTestId('client-level-card')).toBeNull()
    expect(queryByTestId('tucopramp-offramp-level-link')).toBeNull()
    fireEvent.changeText(getByTestId('tucopramp-offramp-amount'), '999999999')
    expect(getByTestId('tucopramp-offramp-amount-above-max')).toBeTruthy()
    fireEvent.press(getByTestId('tucopramp-offramp-level-link'))
    expect(navigate).toHaveBeenCalledWith(Screens.RampLevelScreen)
  })

  it('opens the level when the amount is over what the level has left', () => {
    jest.mocked(useClientLimits).mockReturnValue({
      level: 1,
      level_name: 'nuevo',
      manual: false,
      blocked: false,
      next_level: null,
      services: {
        p2p_offramp: {
          currency: 'COP',
          available: true,
          min_per_operation: '100000',
          max_per_operation: '500000',
          day: { limit: '1000000', used: '850000', remaining: '150000' },
          month: { limit: '2000000', used: '850000', remaining: '1150000' },
          open_operations: { limit: 1, current: 0 },
        },
      },
    })
    try {
      const { getByTestId, queryByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.activeCheckStatus = 'done'
        })
      )
      fireEvent.changeText(getByTestId('tucopramp-offramp-amount'), '120000')
      expect(queryByTestId('tucopramp-offramp-level-link')).toBeNull()
      fireEvent.changeText(getByTestId('tucopramp-offramp-amount'), '200000')
      fireEvent.press(getByTestId('tucopramp-offramp-level-link'))
      expect(navigate).toHaveBeenCalledWith(Screens.RampLevelScreen)
    } finally {
      jest.mocked(useClientLimits).mockReturnValue(null)
    }
  })

  describe('status (Retirar v5)', () => {
    it('shows the sending state while the Pesos are not out yet', () => {
      const { getByTestId, queryByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.status = 'awaiting-deposit'
          s.offramp.activeCheckStatus = 'done'
          s.offramp.currentOrder = offrampOrder
          s.offramp.depositTxStatus = 'submitting'
        })
      )
      expect(getByTestId('tucopramp-offramp-status-heading')).toHaveTextContent(
        /rampWithdraw\.sending\.title/
      )
      expect(queryByTestId('tucopramp-offramp-timeline')).toBeNull()
    })

    it('refreshes the order from the progress screen', () => {
      const { getByTestId, store } = renderOfframp(
        tucopramp((s) => {
          s.offramp.status = 'processing'
          s.offramp.activeCheckStatus = 'done'
          s.offramp.activeOrderId = processingDetail.id
          s.offramp.activeOrderDetail = processingDetail
        })
      )
      fireEvent.press(getByTestId('tucopramp-offramp-progress-refresh'))
      expect(
        store.getActions().filter((a) => a.type === 'tucopramp/pollOfframpOrder').length
      ).toBeGreaterThanOrEqual(1)
    })

    it('says how much arrived and where when the withdrawal is done', () => {
      const { getByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.status = 'completed'
          s.offramp.activeCheckStatus = 'done'
          s.offramp.activeOrderId = processingDetail.id
          s.offramp.activeOrderDetail = {
            ...processingDetail,
            status: 'COMPLETED',
            net_amount_to_user_cop: 195_000,
            payout: { method: 'bre_b_key', bre_b_key: '@juanaperez' },
          } as any
        })
      )
      const card = getByTestId('tucopramp-offramp-terminal')
      expect(card).toHaveTextContent(/rampWithdraw\.done\.title/)
      expect(card).toHaveTextContent(/rampWithdraw\.done\.bodyKey/)
      expect(card).toHaveTextContent(/@ju\*\*\*ez/)
      expect(card).toHaveTextContent(/195\.000/)
    })

    it('says the Pesos came back when the order was refunded', () => {
      const { getByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.status = 'refunded'
          s.offramp.activeCheckStatus = 'done'
          s.offramp.currentOrder = offrampOrder
        })
      )
      const card = getByTestId('tucopramp-offramp-terminal')
      expect(card).toHaveTextContent(/rampWithdraw\.failed\.title/)
      expect(card).toHaveTextContent(/rampWithdraw\.failed\.bodyPesos/)
    })

    it('offers a new order and help with the order id after a refund', () => {
      const { getByTestId, store } = renderOfframp(
        tucopramp((s) => {
          s.offramp.status = 'refunded'
          s.offramp.activeCheckStatus = 'done'
          s.offramp.currentOrder = offrampOrder
        })
      )
      expect(getByTestId('tucopramp-offramp-order-id')).toHaveTextContent(offrampOrder.order_id)
      fireEvent.press(getByTestId('tucopramp-offramp-help'))
      expect(navigate).toHaveBeenCalledWith(Screens.SupportContact, {
        prefilledText: expect.stringContaining(offrampOrder.order_id),
      })
      store.clearActions()
      fireEvent.press(getByTestId('tucopramp-offramp-retry'))
      expect(store.getActions().map((a) => a.type)).toEqual([
        'tucopramp/stopOfframpPolling',
        'tucopramp/offrampReset',
        'tucopramp/checkActiveOfframpOrder',
      ])
    })

    it('does not offer a new order while the refund is still owed', () => {
      const { getByTestId, queryByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.status = 'refund-owed'
          s.offramp.activeCheckStatus = 'done'
          s.offramp.currentOrder = offrampOrder
        })
      )
      expect(queryByTestId('tucopramp-offramp-retry')).toBeNull()
      expect(getByTestId('tucopramp-offramp-help')).toBeTruthy()
    })

    it('shows the payout receipt inside the app only when asked', async () => {
      jest.mocked(getProofFile).mockResolvedValue({ contentType: 'image/png', base64: 'iVBO' })
      const { getByTestId, findByTestId, queryByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.status = 'completed'
          s.offramp.activeCheckStatus = 'done'
          s.offramp.activeOrderId = processingDetail.id
          s.offramp.activeOrderDetail = { ...processingDetail, status: 'COMPLETED' } as any
        })
      )
      expect(getProofFile).not.toHaveBeenCalled()
      expect(queryByTestId('ProofViewer')).toBeNull()

      fireEvent.press(getByTestId('tucopramp-offramp-proof-open'))
      const image = await findByTestId('ProofViewer/Image')
      expect(image.props.source).toEqual({ uri: 'data:image/png;base64,iVBO' })
      expect(jest.mocked(getProofFile).mock.calls[0].slice(1)).toEqual([
        processingDetail.id,
        'operator_outgoing',
      ])
      fireEvent.press(getByTestId('ProofViewer/Close'))
      await waitFor(() => expect(queryByTestId('ProofViewer')).toBeNull())
    })

    it('opens Movimientos from a finished withdrawal', () => {
      const { getByTestId } = renderOfframp(
        tucopramp((s) => {
          s.offramp.status = 'completed'
          s.offramp.activeCheckStatus = 'done'
          s.offramp.currentOrder = offrampOrder
        })
      )
      fireEvent.press(getByTestId('tucopramp-offramp-view-activity'))
      expect(navigate).toHaveBeenCalledWith(Screens.TabActivity)
    })
  })

  describe('review (Retirar v5)', () => {
    const reviewState = (lastQuote: typeof quote) =>
      tucopramp((s) => {
        s.offramp.status = 'quote-ready'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.lastQuote = lastQuote
      })
    const keyPrefill = {
      prefill: {
        amountCop: '200000',
        payout: { method: 'bre_b_key' as const, breBKey: '@juanaperez' },
      },
    }

    it('shows what leaves, where it arrives and what the user receives', () => {
      const { getByTestId, getByText } = renderOfframp(
        reviewState({
          ...quote,
          fee_amount_cop: 2_000,
          fee_absorbed_by: 'tucop',
          net_amount_to_user_cop: 200_000,
        }),
        undefined,
        keyPrefill
      )
      expect(getByText('rampWithdraw.review.title')).toBeTruthy()
      expect(getByTestId('tucopramp-offramp-review-destination')).toHaveTextContent(/@ju\*\*\*ez/)
      expect(getByTestId('tucopramp-offramp-review')).toHaveTextContent(/rampCommon\.feeTucopPays/)
      expect(getByTestId('tucopramp-offramp-review-receive')).toHaveTextContent(/200/)
      expect(getByTestId('tucopramp-offramp-confirm')).toBeDisabled()
    })

    it('leaves only Editar in the footer when the Pesos do not cover the withdrawal', () => {
      const { getByTestId, queryByTestId } = renderOfframp(
        reviewState({ ...quote, gross_amount_copm: 2_000_000 }),
        undefined,
        keyPrefill
      )
      expect(getByTestId('tucopramp-offramp-quote-balance-error')).toBeTruthy()
      expect(queryByTestId('tucopramp-offramp-consent')).toBeNull()
      expect(queryByTestId('tucopramp-offramp-confirm')).toBeNull()
      expect(queryByTestId('tucopramp-offramp-requote')).toBeNull()
      expect(getByTestId('tucopramp-offramp-review-footer')).toContainElement(
        getByTestId('tucopramp-offramp-edit')
      )
    })

    it('keeps consent and confirm in the footer when the Pesos cover the withdrawal', () => {
      const { getByTestId, queryByTestId } = renderOfframp(
        reviewState(quote),
        undefined,
        keyPrefill
      )
      expect(queryByTestId('tucopramp-offramp-quote-balance-error')).toBeNull()
      expect(getByTestId('tucopramp-offramp-review-footer')).toContainElement(
        getByTestId('tucopramp-offramp-consent')
      )
      expect(getByTestId('tucopramp-offramp-review-footer')).toContainElement(
        getByTestId('tucopramp-offramp-confirm')
      )
    })

    it('says on the network fee row that it is charged apart from the Pesos', () => {
      const feeMock = jest.mocked(getFeeCurrencyAndAmounts)
      const actual = feeMock.getMockImplementation()
      feeMock.mockReturnValue({
        maxFeeAmount: new BigNumber(1200),
        estimatedFeeAmount: new BigNumber(1000),
        feeCurrency: { tokenId: COPM_TOKEN_ID_MAINNET },
      } as unknown as ReturnType<typeof getFeeCurrencyAndAmounts>)
      try {
        const { getByTestId } = renderOfframp(reviewState(quote), undefined, keyPrefill)
        const row = getByTestId('tucopramp-offramp-review-network-fee')
        expect(row).toHaveTextContent(/rampWithdraw\.review\.feeApart/)
        expect(row).toHaveTextContent(/rampCommon\.networkFee/)
      } finally {
        feeMock.mockImplementation(actual)
      }
    })

    it('explains the network fee from the info icon on its row', () => {
      const feeMock = jest.mocked(getFeeCurrencyAndAmounts)
      const actual = feeMock.getMockImplementation()
      feeMock.mockReturnValue({
        maxFeeAmount: new BigNumber(1200),
        estimatedFeeAmount: new BigNumber(1000),
        feeCurrency: { tokenId: COPM_TOKEN_ID_MAINNET },
      } as unknown as ReturnType<typeof getFeeCurrencyAndAmounts>)
      try {
        const { getByTestId, queryByText } = renderOfframp(
          reviewState(quote),
          undefined,
          keyPrefill
        )
        expect(queryByText('rampCommon.networkFeeInfo')).toBeNull()
        fireEvent.press(getByTestId('tucopramp-offramp-review-network-fee-info'))
        expect(queryByText('rampCommon.networkFeeInfo')).toBeTruthy()
      } finally {
        feeMock.mockImplementation(actual)
      }
    })

    it('shows the network fee in Pesos when another token pays it', () => {
      const feeMock = jest.mocked(getFeeCurrencyAndAmounts)
      const actual = feeMock.getMockImplementation()
      feeMock.mockReturnValue({
        maxFeeAmount: new BigNumber('0.01'),
        estimatedFeeAmount: new BigNumber('0.008'),
        feeCurrency: { tokenId: 'celo-mainnet:native', symbol: 'CELO', priceUsd: new BigNumber(1) },
      } as unknown as ReturnType<typeof getFeeCurrencyAndAmounts>)
      try {
        const { getByTestId } = renderOfframp(reviewState(quote), undefined, keyPrefill)
        const row = getByTestId('tucopramp-offramp-review-network-fee')
        expect(row).toHaveTextContent(/rampCommon\.networkFee/)
        expect(row).toHaveTextContent(/rampCommon\.networkFeeOtherBalance/)
        expect(row).not.toHaveTextContent(/CELO/)
      } finally {
        feeMock.mockImplementation(actual)
      }
    })

    it('keeps the network fee row without a number when there is no price to convert it', () => {
      const feeMock = jest.mocked(getFeeCurrencyAndAmounts)
      const actual = feeMock.getMockImplementation()
      feeMock.mockReturnValue({
        maxFeeAmount: new BigNumber('0.01'),
        estimatedFeeAmount: new BigNumber('0.008'),
        feeCurrency: { tokenId: 'celo-mainnet:native', symbol: 'CELO', priceUsd: null },
      } as unknown as ReturnType<typeof getFeeCurrencyAndAmounts>)
      try {
        const { getByTestId } = renderOfframp(reviewState(quote), undefined, keyPrefill)
        const row = getByTestId('tucopramp-offramp-review-network-fee')
        expect(row).toHaveTextContent(/rampCommon\.networkFeeOtherBalance/)
        expect(row).not.toHaveTextContent(/\u2248/)
        expect(row).not.toHaveTextContent(/CELO/)
      } finally {
        feeMock.mockImplementation(actual)
      }
    })

    it('keeps Editar in the footer as a text link on small phones', () => {
      mockWindowHeight = 568
      try {
        const { getByTestId, queryByTestId } = renderOfframp(
          reviewState(quote),
          undefined,
          keyPrefill
        )
        const footer = getByTestId('tucopramp-offramp-review-footer')
        expect(footer).toContainElement(getByTestId('tucopramp-offramp-consent'))
        expect(footer).toContainElement(getByTestId('tucopramp-offramp-confirm'))
        expect(footer).toContainElement(getByTestId('tucopramp-offramp-edit'))
        expect(footer).toContainElement(getByTestId('tucopramp-offramp-footer-receive'))
        expect(queryByTestId('tucopramp-offramp-review-receive')).toBeNull()
        expect(getByTestId('tucopramp-offramp-edit')).toHaveTextContent('tucopramp.editCta')
        expect(getByTestId('tucopramp-offramp-edit').props.hitSlop).toEqual({
          left: 16,
          right: 16,
          bottom: 12,
        })
      } finally {
        mockWindowHeight = 874
      }
    })

    it('refreshes a value that expired while on screen instead of creating the order', () => {
      const arrival = Date.parse('2030-01-01T00:00:00Z')
      const now = jest.spyOn(Date, 'now').mockReturnValue(arrival)
      try {
        const { getByTestId, store } = renderOfframp(
          reviewState({ ...quote, expires_at: '2030-01-01T00:01:00Z' }),
          undefined,
          keyPrefill
        )
        fireEvent.press(getByTestId('tucopramp-offramp-consent'))
        now.mockReturnValue(arrival + 61_000)
        fireEvent.press(getByTestId('tucopramp-offramp-confirm'))
        const types = store.getActions().map((a) => a.type)
        expect(types).not.toContain('tucopramp/submitOfframpOrder')
      } finally {
        now.mockRestore()
      }
    })

    it('counts down the value and swaps confirm for a refresh once it expires', async () => {
      jest.useFakeTimers({ now: new Date('2030-01-01T00:00:00Z') })
      try {
        const { getByTestId, queryByTestId } = renderOfframp(
          reviewState({ ...quote, expires_at: '2030-01-01T00:01:00Z' }),
          undefined,
          keyPrefill
        )
        expect(getByTestId('tucopramp-offramp-quote-countdown')).toHaveTextContent(/1:00/)
        await act(async () => {
          jest.advanceTimersByTime(61_000)
        })
        expect(getByTestId('tucopramp-offramp-quote-expired')).toBeTruthy()
        expect(getByTestId('tucopramp-offramp-requote')).toBeTruthy()
        expect(queryByTestId('tucopramp-offramp-confirm')).toBeNull()
      } finally {
        jest.useRealTimers()
      }
    })

    it('leaves a value that looked expired on arrival to the server (phone clock ahead)', () => {
      const { getByTestId, store } = renderOfframp(
        reviewState({ ...quote, expires_at: '2020-01-01T00:00:00Z' }),
        undefined,
        keyPrefill
      )
      fireEvent.press(getByTestId('tucopramp-offramp-consent'))
      fireEvent.press(getByTestId('tucopramp-offramp-confirm'))
      expect(store.getActions().map((a) => a.type)).toContain('tucopramp/submitOfframpOrder')
    })

    it('creates the order with a value that is still valid', () => {
      const { getByTestId, store } = renderOfframp(
        reviewState({ ...quote, expires_at: '2099-01-01T00:00:00Z' }),
        undefined,
        keyPrefill
      )
      fireEvent.press(getByTestId('tucopramp-offramp-consent'))
      fireEvent.press(getByTestId('tucopramp-offramp-confirm'))
      expect(store.getActions().map((a) => a.type)).toContain('tucopramp/submitOfframpOrder')
      const submit = store.getActions().find((a) => a.type === 'tucopramp/submitOfframpOrder')
      expect(submit?.payload.body).not.toHaveProperty('quote_id')
      expect(submit?.payload.body.destination).toEqual({ ownership: 'own' })
      expect(getByTestId('tucopramp-offramp-review-owner')).toHaveTextContent(
        /tucopramp.accountOwner.review.ownValue/
      )
    })

    it('asks whose account receives on the review when the answer was not kept', () => {
      const { getByTestId, store } = renderOfframp(
        reviewState({ ...quote, expires_at: '2099-01-01T00:00:00Z' })
      )
      fireEvent.press(getByTestId('tucopramp-offramp-consent'))
      expect(getByTestId('tucopramp-offramp-confirm')).toBeDisabled()
      fireEvent.press(getByTestId('tucopramp-offramp-review-owner-choice/third_party'))
      expect(store.getActions().map((a) => a.type)).toContain('tucopramp/offrampEditRequest')
    })

    it('always sends the email on the sale', () => {
      const { getByTestId, store } = renderOfframp(
        tucopramp((s) => {
          s.userProfile = {
            ...profile,
            cedula_last_4: '4050',
            primary_email: 'juana@correo.com',
          } as any
          s.offramp.status = 'quote-ready'
          s.offramp.activeCheckStatus = 'done'
          s.offramp.lastQuote = { ...quote, expires_at: '2099-01-01T00:00:00Z' }
          s.offramp.savedPayoutProfiles = [
            {
              method: 'bre_b_key',
              bre_b_key: '@juanaperez',
              bank_code: null,
              bank_account_type: null,
              bank_account_number: null,
              full_name: 'Juana  Perez',
              cedula: '1020304050',
              email: '',
              lastUsedAt: 1,
            },
          ] as any
        }),
        undefined,
        keyPrefill
      )
      fireEvent.press(getByTestId('tucopramp-offramp-consent'))
      fireEvent.press(getByTestId('tucopramp-offramp-confirm'))
      const submit = store.getActions().find((a) => a.type === 'tucopramp/submitOfframpOrder')
      expect(submit?.payload.body).toEqual(
        expect.objectContaining({ full_name: 'Juana Perez', cedula: '1020304050' })
      )
      expect(submit?.payload.body).toEqual(expect.objectContaining({ email: 'juana@correo.com' }))
    })

    it('asks for the value by itself when the personal data is already known', () => {
      const { getByTestId, store } = renderOfframp(
        tucopramp((s) => {
          s.offramp.activeCheckStatus = 'done'
          // The saved document ends in the user's last 4 digits: the account is the user's own.
          s.userProfile = { ...profile, cedula_last_4: '4050' }
          s.offramp.savedPayoutProfiles = [
            {
              method: 'bre_b_key',
              bre_b_key: '@juanaperez',
              bank_code: null,
              bank_account_type: null,
              bank_account_number: null,
              full_name: 'Juana Perez',
              cedula: '1020304050',
              email: 'juana@example.com',
              lastUsedAt: 1,
            },
          ] as any
        }),
        undefined,
        keyPrefill
      )
      expect(getByTestId('tucopramp-offramp-step-email')).toBeTruthy()
      confirmEmail(getByTestId)
      expect(store.getActions()).toContainEqual(
        expect.objectContaining({
          type: 'tucopramp/requestOfframpQuote',
          payload: expect.objectContaining({
            gross_amount_cop: 200000,
            payout_method: 'bre_b_key',
          }),
        })
      )
    })

    it('waits for the personal data before asking for the value', () => {
      const { store } = renderOfframp(
        tucopramp((s) => (s.offramp.activeCheckStatus = 'done')),
        undefined,
        keyPrefill
      )
      expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/requestOfframpQuote')
    })
  })

  it('never shows the integrator remaining tier on the offramp quote', () => {
    const { queryByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'quote-ready'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.lastQuote = quote
      })
    )
    expect(queryByTestId('tucopramp-offramp-remaining-limits')).toBeNull()
  })

  it('shows a refresh action when the poller gave up', () => {
    const { getByTestId, store } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'poll-timeout'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.currentOrder = offrampOrder
      })
    )
    fireEvent.press(getByTestId('tucopramp-offramp-poll-refresh'))
    expect(store.getActions()).toContainEqual(
      expect.objectContaining({ type: 'tucopramp/pollOfframpOrder', payload: { orderId: 'off-1' } })
    )
  })

  it('names the service on the sale and shows no step once it is cancelled', () => {
    const { getByText, queryByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'cancelled'
        s.offramp.activeCheckStatus = 'done'
      })
    )
    expect(getByText('rampProviders.tucopramp.name')).toBeTruthy()
    expect(queryByTestId('ramp-title')).toBeNull()
    expect(queryByTestId('ramp-step-badge-step')).toBeNull()
  })

  it('links to the document update when the profile has one', () => {
    const { getByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.activeCheckStatus = 'done'
        s.userProfile = profile
      }),
      undefined,
      { prefill: { amountCop: '150000', payout: { method: 'bre_b_key', breBKey: '@juanaperez' } } }
    )
    // The name came from the profile: the first question is the document.
    expect(getByTestId('tucopramp-offramp-step-document')).toBeTruthy()
    fireEvent.press(getByTestId('tucopramp-offramp-update-document'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampUpdateCedulaScreen)
  })

  it('stops polling and resets on unmount', () => {
    const { unmount, store } = renderOfframp(tucopramp())
    unmount()
    const types = store.getActions().map((a: { type: string }) => a.type)
    expect(types).toContain(stopOfframpPolling.type)
    expect(types).toContain(offrampReset.type)
  })
})

// The sell form asks the amount on its own step first, typed on the app keypad.
function passSellAmountStep(getByTestId: (id: string) => any) {
  fireEvent.changeText(getByTestId('tucopramp-offramp-amount'), '150000')
  fireEvent.press(getByTestId('tucopramp-offramp-amount-continue'))
}

describe('TuCOPRampOfframpFlow payout methods', () => {
  const idleForm = (mutate: (s: State) => void = () => undefined) =>
    tucopramp((s) => {
      s.offramp.activeCheckStatus = 'done'
      mutate(s)
    })

  function turnOffBreBKeyPayout() {
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) => gate !== StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP_BREB_KEY)
  }

  it('asks for a bank account only while payout to a Bre-B key is off', () => {
    turnOffBreBKeyPayout()
    const { getByTestId, queryByTestId } = renderOfframp(idleForm())
    passSellAmountStep(getByTestId)
    expect(getByTestId('tucopramp-offramp-payout-bank-only')).toHaveTextContent(
      'tucopramp.payoutBankOnlyNotice'
    )
    expect(getByTestId('tucopramp-offramp-account-number')).toBeTruthy()
    expect(queryByTestId('tucopramp-offramp-payout-bank')).toBeNull()
    expect(queryByTestId('tucopramp-offramp-payout-breb')).toBeNull()
    expect(queryByTestId('tucopramp-offramp-brebkey')).toBeNull()
  })

  it('does not bring back the Bre-B key of the last payout while that payout is off', () => {
    turnOffBreBKeyPayout()
    const { getByTestId, queryByTestId } = renderOfframp(
      idleForm((s) => {
        s.offramp.lastPayout = {
          method: 'bre_b_key',
          bank_code: null,
          bank_account_type: null,
          bank_account_number_last_4: null,
          bre_b_key: '@juan',
        }
      })
    )
    passSellAmountStep(getByTestId)
    expect(queryByTestId('tucopramp-offramp-brebkey')).toBeNull()
    expect(getByTestId('tucopramp-offramp-account-number')).toBeTruthy()
  })

  it('offers the bank account and the Bre-B key when the gate is on', () => {
    const { getByTestId, queryByTestId } = renderOfframp(idleForm())
    passSellAmountStep(getByTestId)
    expect(queryByTestId('tucopramp-offramp-payout-bank-only')).toBeNull()
    expect(getByTestId('tucopramp-offramp-payout-bank')).toBeTruthy()
    fireEvent.press(getByTestId('tucopramp-offramp-payout-breb'))
    expect(getByTestId('tucopramp-offramp-brebkey')).toBeTruthy()
    expect(queryByTestId('tucopramp-offramp-account-number')).toBeNull()
  })

  it('prefills the Bre-B key of the last payout when the gate is on', () => {
    const { getByTestId } = renderOfframp(
      idleForm((s) => {
        s.offramp.lastPayout = {
          method: 'bre_b_key',
          bank_code: null,
          bank_account_type: null,
          bank_account_number_last_4: null,
          bre_b_key: '@juan',
        }
      })
    )
    passSellAmountStep(getByTestId)
    expect(getByTestId('tucopramp-offramp-brebkey').props.value).toBe('@juan')
  })
})

describe('TuCOPRampOnrampFlow with the P2P purchase gate off', () => {
  const types = (store: { getActions: () => { type: string }[] }) =>
    store.getActions().map((a) => a.type)

  beforeEach(() => jest.mocked(getFeatureGate).mockReturnValue(false))

  it('goes back at once when there is no order to follow', () => {
    const { store } = renderOnramp(tucopramp())
    expect(navigateBack).toHaveBeenCalledTimes(1)
    expect(types(store)).not.toContain(checkActiveOnrampOrder.type)
  })

  it('opens an order from Mis ordenes', () => {
    const { store } = renderOnramp(tucopramp(), { orderId: 'ord_1' })
    expect(navigateBack).not.toHaveBeenCalled()
    expect(store.getActions()).toContainEqual(checkActiveOnrampOrder({ orderId: 'ord_1' }))
  })

  it('keeps the receipt upload of an order already open', () => {
    const { getByTestId } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'awaiting-proof-upload'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.currentOrder = onrampOrder
        s.onramp.proofUploadErrorCode = 'proof_too_large'
      })
    )
    expect(navigateBack).not.toHaveBeenCalled()
    expect(getByTestId('tucopramp-onramp-upload-proof')).toBeTruthy()
  })

  it('keeps the screen with a retry when the requested order could not be read', () => {
    const { getByTestId, queryByTestId, store } = renderOnramp(
      tucopramp((s) => {
        s.onramp.activeCheckStatus = 'failed'
      }),
      { orderId: 'ord_1' }
    )
    expect(navigateBack).not.toHaveBeenCalled()
    expect(queryByTestId('tucopramp-onramp-step-amount')).toBeNull()
    store.clearActions()
    fireEvent.press(getByTestId('tucopramp-onramp-check-failed/Retry'))
    expect(store.getActions()).toEqual([checkActiveOnrampOrder({ orderId: 'ord_1' })])
  })

  it('does not close when the check goes from running to failed', () => {
    const { rerender } = render(onrampScreen('checking'))
    rerender(onrampScreen('failed'))
    expect(navigateBack).not.toHaveBeenCalled()
  })

  it('closes instead of offering a new purchase once no order is left', () => {
    const { rerender } = render(onrampScreen('checking'))
    expect(navigateBack).not.toHaveBeenCalled()
    rerender(onrampScreen('done'))
    expect(navigateBack).toHaveBeenCalledTimes(1)
  })

  function onrampScreen(check: State['onramp']['activeCheckStatus']) {
    const state = tucopramp((s) => {
      s.onramp.activeCheckStatus = check
    })
    return (
      <Provider store={makeStore(state)}>
        <TuCOPRampOnrampFlow
          {...getMockStackScreenProps(Screens.TuCOPRampOnrampFlow, { orderId: 'ord_1' })}
        />
      </Provider>
    )
  }
})

describe('TuCOPRampOfframpFlow with the P2P withdrawal gate off', () => {
  beforeEach(() => jest.mocked(getFeatureGate).mockReturnValue(false))

  function offrampScreen(check: State['offramp']['activeCheckStatus']) {
    const state = tucopramp((s) => {
      s.offramp.activeCheckStatus = check
    })
    return (
      <Provider store={makeStore(state)}>
        <TuCOPRampOfframpFlow {...getMockStackScreenProps(Screens.TuCOPRampOfframpFlow)} />
      </Provider>
    )
  }

  it('closes without showing the form when there is no order left', () => {
    const { rerender, queryByTestId } = render(offrampScreen('checking'))
    expect(navigateBack).not.toHaveBeenCalled()
    rerender(offrampScreen('done'))
    expect(queryByTestId('tucopramp-offramp-amount')).toBeNull()
    expect(navigateBack).toHaveBeenCalledTimes(1)
  })

  it('offers a retry when the order could not be read', () => {
    const { getByTestId, queryByTestId, store } = renderOfframp(
      tucopramp((s) => {
        s.offramp.activeCheckStatus = 'failed'
      })
    )
    expect(navigateBack).not.toHaveBeenCalled()
    expect(queryByTestId('tucopramp-offramp-amount')).toBeNull()
    store.clearActions()
    fireEvent.press(getByTestId('tucopramp-offramp-check-failed/Retry'))
    expect(store.getActions()).toEqual([checkActiveOfframpOrder()])
  })

  it('keeps a refunded order on screen without offering a new one', () => {
    const { getByTestId, queryByTestId } = renderOfframp(
      tucopramp((s) => {
        s.offramp.status = 'refunded'
        s.offramp.activeCheckStatus = 'done'
        s.offramp.currentOrder = offrampOrder
      })
    )
    expect(getByTestId('tucopramp-offramp-terminal')).toBeTruthy()
    expect(getByTestId('tucopramp-offramp-close')).toBeTruthy()
    expect(queryByTestId('tucopramp-offramp-retry')).toBeNull()
    expect(navigateBack).not.toHaveBeenCalled()
  })
})

describe('TuCOPRampOnrampFlow', () => {
  it('shows the quote in pesos digitales, without COPm and no fee line without display_text', () => {
    const { getByTestId, queryByTestId, queryByText } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'quote-ready'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.lastQuote = { ...quote, display_text: '' }
      })
    )
    expect(getByTestId('tucopramp-onramp-quote-amount')).toHaveTextContent(
      /tucopramp.amountDigitalPesos.*200.000/
    )
    expect(queryByTestId('tucopramp-onramp-no-fee')).toBeNull()
    expect(queryByText(/COPm/)).toBeNull()
    expect(getByTestId('tucopramp-onramp-edit')).toBeTruthy()
    expect(queryByText(/tucopramp.remainingLimits/)).toBeNull()
  })

  it('keeps the terms box, Confirmar and Editar in a fixed footer, with Editar as a link on small phones', () => {
    const state = tucopramp((s) => {
      s.onramp.status = 'quote-ready'
      s.onramp.activeCheckStatus = 'done'
      s.onramp.lastQuote = quote
    })
    const footer = renderOnramp(state).getByTestId('tucopramp-onramp-review-footer')
    const { getByTestId } = within(footer)
    expect(getByTestId('tucopramp-onramp-consent')).toBeTruthy()
    expect(getByTestId('tucopramp-onramp-create-order')).toBeTruthy()
    expect(getByTestId('tucopramp-onramp-edit')).toBeTruthy()
    mockWindowHeight = 568
    try {
      const small = within(renderOnramp(state).getByTestId('tucopramp-onramp-review-footer'))
      expect(small.getByTestId('tucopramp-onramp-edit')).toHaveTextContent('tucopramp.editCta')
      expect(small.getByTestId('tucopramp-onramp-create-order')).toBeTruthy()
    } finally {
      mockWindowHeight = 874
    }
  })

  it('refreshes a value that expired while on screen instead of creating the order', () => {
    const arrival = Date.parse('2030-01-01T00:00:00Z')
    const now = jest.spyOn(Date, 'now').mockReturnValue(arrival)
    try {
      const { getByTestId, store } = renderOnramp(
        tucopramp((s) => {
          s.onramp.status = 'quote-ready'
          s.onramp.activeCheckStatus = 'done'
          s.onramp.lastQuote = { ...quote, expires_at: '2030-01-01T00:01:00Z' }
        })
      )
      fireEvent.press(getByTestId('tucopramp-onramp-consent'))
      fireEvent.press(getByTestId('tucopramp-onramp-review-origin-choice/own'))
      now.mockReturnValue(arrival + 61_000)
      fireEvent.press(getByTestId('tucopramp-onramp-create-order'))
      expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/submitOnrampOrder')
    } finally {
      now.mockRestore()
    }
  })

  it('creates the order with a value that is still valid, with no quote_id', () => {
    const { getByTestId, store } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'quote-ready'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.lastQuote = { ...quote, expires_at: '2099-01-01T00:00:00Z' }
      })
    )
    fireEvent.press(getByTestId('tucopramp-onramp-consent'))
    expect(getByTestId('tucopramp-onramp-create-order')).toBeDisabled()
    fireEvent.press(getByTestId('tucopramp-onramp-review-origin-choice/own'))
    expect(getByTestId('tucopramp-onramp-review-origin')).toHaveTextContent(
      /tucopramp.accountOwner.review.ownValue/
    )
    fireEvent.press(getByTestId('tucopramp-onramp-create-order'))
    const submit = store.getActions().find((a) => a.type === 'tucopramp/submitOnrampOrder')
    expect(submit).toBeTruthy()
    expect(submit?.payload.body).not.toHaveProperty('quote_id')
    expect(submit?.payload.body.origin).toEqual({ ownership: 'own' })
  })

  it('shows the fee text the quote returns instead of the hardcoded copy', () => {
    const { getByTestId } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'quote-ready'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.lastQuote = { ...quote, display_text: 'Comisión asumida por el servicio' }
      })
    )
    expect(getByTestId('tucopramp-onramp-no-fee')).toHaveTextContent(
      'Comisión asumida por el servicio'
    )
  })

  it('keeps the order on the upload step with an inline upload error', () => {
    const { getByTestId, queryByTestId } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'awaiting-proof-upload'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.currentOrder = onrampOrder
        s.onramp.proofUploadErrorCode = 'proof_too_large'
      })
    )
    expect(getByTestId('tucopramp-onramp-upload-error')).toBeTruthy()
    expect(getByTestId('tucopramp-onramp-upload-proof')).toBeTruthy()
    expect(queryByTestId('tucopramp-onramp-transfer-to')).toBeNull()
    fireEvent.press(getByTestId('tucopramp-onramp-back-to-pay'))
  })

  it('shows the key to pay, then the upload once the user says they paid', () => {
    const { getByTestId, queryByTestId } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'awaiting-proof-upload'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.currentOrder = onrampOrder
      })
    )
    expect(getByTestId('tucopramp-onramp-transfer-to')).toHaveTextContent('@tucop')
    expect(getByTestId('tucopramp-onramp-transfer-amount')).toHaveTextContent(
      /tucopramp.amountPesos.*200.000/
    )
    expect(queryByTestId('tucopramp-onramp-upload-proof')).toBeNull()
    fireEvent.press(getByTestId('tucopramp-onramp-copy-key'))
    expect(getByTestId('tucopramp-onramp-copy-key')).toHaveTextContent('tucopramp.steps.keyCopied')
    fireEvent.press(getByTestId('tucopramp-onramp-paid'))
    expect(getByTestId('tucopramp-onramp-upload-proof')).toBeTruthy()
    expect(queryByTestId('tucopramp-onramp-transfer-to')).toBeNull()
    fireEvent.press(getByTestId('tucopramp-onramp-back-to-pay'))
    expect(getByTestId('tucopramp-onramp-transfer-to')).toBeTruthy()
  })

  it('offers a reload instead of an empty key to pay to', () => {
    const withoutAccount = { ...onrampOrder, receiving_account: undefined }
    const { getByTestId, queryByTestId, store } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'awaiting-proof-upload'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.currentOrder = withoutAccount
      })
    )
    expect(queryByTestId('tucopramp-onramp-transfer-to')).toBeNull()
    expect(getByTestId('tucopramp-onramp-payment-details-missing')).toHaveTextContent(
      'tucopramp.paymentDetailsMissing'
    )
    fireEvent.press(getByTestId('tucopramp-onramp-payment-details-retry'))
    expect(store.getActions().map((a) => a.type)).toContain('tucopramp/checkActiveOnrampOrder')
  })

  describe('payment window from expires_at', () => {
    const now = new Date('2026-12-23T12:00:00Z')
    const twoHourOrder = { ...onrampOrder, expires_at: '2026-12-23T14:00:00Z' }
    const uploadState = () =>
      tucopramp((s) => {
        s.onramp.status = 'awaiting-proof-upload'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.currentOrder = twoHourOrder
      })

    beforeEach(() => {
      jest.useFakeTimers({ now })
    })
    afterEach(() => {
      jest.useRealTimers()
    })

    it('shows the deadline of a 2 h order in local time and keeps the upload on', async () => {
      const { getByTestId, queryByTestId } = renderOnramp(uploadState())
      const ms = Date.parse(twoHourOrder.expires_at)
      const appI18n = { language: 'en' } as unknown as i18nType
      expect(getByTestId('tucopramp-onramp-pay-by')).toHaveTextContent(
        `${formatShortDayMonth(ms, appI18n)}, ${formatHourMinute(ms, appI18n)}`
      )
      fireEvent.press(getByTestId('tucopramp-onramp-paid'))
      expect(getByTestId('tucopramp-onramp-upload-proof')).not.toBeDisabled()
      expect(queryByTestId('tucopramp-onramp-payment-window-closed')).toBeNull()
      expect(getByTestId('tucopramp-onramp-time-left')).toHaveTextContent(/2:00:00/)

      await act(async () => {
        jest.advanceTimersByTime(60 * 60 * 1000)
      })
      expect(getByTestId('tucopramp-onramp-upload-proof')).not.toBeDisabled()
      expect(getByTestId('tucopramp-onramp-time-left')).toHaveTextContent(/1:00:00/)
    })

    it('warns and asks for the order state once expires_at passes, keeping the upload', async () => {
      const { getByTestId, queryByTestId, store } = renderOnramp(uploadState())
      const polls = () =>
        store.getActions().filter((a) => a.type === 'tucopramp/pollOnrampOrder').length
      const before = polls()

      await act(async () => {
        jest.advanceTimersByTime(2 * 60 * 60 * 1000 + 1000)
      })
      expect(getByTestId('tucopramp-onramp-payment-window-closed')).toHaveTextContent(
        'tucopramp.paymentWindowClosed'
      )
      expect(polls()).toBe(before + 1)
      // Past the deadline the user may have paid: no cancel, the upload stays.
      expect(queryByTestId('tucopramp-onramp-cancel-order-button')).toBeNull()
      fireEvent.press(getByTestId('tucopramp-onramp-paid'))
      expect(getByTestId('tucopramp-onramp-payment-window-closed')).toBeTruthy()
      expect(getByTestId('tucopramp-onramp-upload-proof')).not.toBeDisabled()
    })

    it('never locks a live order on a phone clock 30 minutes ahead', async () => {
      jest.setSystemTime(new Date(now.getTime() + 30 * 60 * 1000))
      const { getByTestId } = renderOnramp(uploadState())

      await act(async () => {
        jest.advanceTimersByTime(90 * 60 * 1000 + 1000)
      })
      expect(getByTestId('tucopramp-onramp-payment-window-closed')).toBeTruthy()
      fireEvent.press(getByTestId('tucopramp-onramp-paid'))
      expect(getByTestId('tucopramp-onramp-upload-proof')).not.toBeDisabled()
    })

    it('keeps taking a late receipt when the server reports EXPIRED', () => {
      const { getByTestId, queryByTestId } = renderOnramp(
        tucopramp((s) => {
          s.onramp.status = 'expired'
          s.onramp.activeCheckStatus = 'done'
          s.onramp.currentOrder = { ...twoHourOrder, status: 'EXPIRED' }
        })
      )
      expect(getByTestId('tucopramp-onramp-final-heading')).toHaveTextContent(
        'tucopramp.lateProof.heading'
      )
      const appI18n = { language: 'en' } as unknown as i18nType
      const until = Date.parse(twoHourOrder.expires_at) + 7 * 24 * 60 * 60 * 1000
      expect(getByTestId('tucopramp-onramp-late-proof-until')).toHaveTextContent(
        getDatetimeDisplayString(until, appI18n)
      )
      expect(getByTestId('tucopramp-onramp-late-upload')).not.toBeDisabled()
      // Never the key to pay again on an expired order.
      expect(queryByTestId('tucopramp-onramp-transfer-to')).toBeNull()
      expect(queryByTestId('tucopramp-onramp-upload-proof')).toBeNull()
    })

    it('hides the late upload after the current ramp refuses it', () => {
      const { getByTestId, queryByTestId } = renderOnramp(
        tucopramp((s) => {
          s.onramp.status = 'expired'
          s.onramp.activeCheckStatus = 'done'
          s.onramp.currentOrder = { ...twoHourOrder, status: 'EXPIRED' }
          s.onramp.proofUploadErrorCode = 'late_proof_not_accepted'
        })
      )
      expect(getByTestId('tucopramp-onramp-upload-error')).toHaveTextContent(
        'tucopramp.errors.late_proof_not_accepted'
      )
      expect(queryByTestId('tucopramp-onramp-late-upload')).toBeNull()
      expect(getByTestId('tucopramp-onramp-reference')).toBeTruthy()
      expect(getByTestId('tucopramp-onramp-close')).toBeTruthy()
      expect(queryByTestId('tucopramp-onramp-transfer-to')).toBeNull()
    })

    it('says to write to support once the late window is closed', () => {
      const { getByTestId, queryByTestId } = renderOnramp(
        tucopramp((s) => {
          s.onramp.status = 'expired'
          s.onramp.activeCheckStatus = 'done'
          s.onramp.currentOrder = { ...twoHourOrder, status: 'EXPIRED' }
          s.onramp.proofUploadErrorCode = 'late_proof_window_closed'
        })
      )
      expect(getByTestId('tucopramp-onramp-upload-error')).toHaveTextContent(
        'tucopramp.errors.late_proof_window_closed'
      )
      expect(queryByTestId('tucopramp-onramp-late-upload')).toBeNull()
      expect(getByTestId('tucopramp-onramp-reference')).toBeTruthy()
    })

    it('shows the new deadline after a rejected receipt', () => {
      const retryOrder = { ...twoHourOrder, expires_at: '2026-12-23T15:30:00Z' }
      const { getByTestId } = renderOnramp(
        tucopramp((s) => {
          s.onramp.status = 'awaiting-proof-upload'
          s.onramp.activeCheckStatus = 'done'
          s.onramp.currentOrder = retryOrder
          s.onramp.proofRejectedForRetry = true
        })
      )
      const ms = Date.parse(retryOrder.expires_at)
      const appI18n = { language: 'en' } as unknown as i18nType
      expect(getByTestId('tucopramp-onramp-proof-rejected-banner')).toBeTruthy()
      expect(getByTestId('tucopramp-onramp-upload-by')).toHaveTextContent(
        `${formatShortDayMonth(ms, appI18n)}, ${formatHourMinute(ms, appI18n)}`
      )
    })

    it('asks only for a new receipt after a retry rejection, never to pay again', () => {
      const longReason = `Receipt is blurry. ${'x'.repeat(400)}`
      const { getByTestId, queryByTestId } = renderOnramp(
        tucopramp((s) => {
          s.onramp.status = 'awaiting-proof-upload'
          s.onramp.activeCheckStatus = 'done'
          s.onramp.currentOrder = twoHourOrder
          s.onramp.proofRejectedForRetry = true
          s.onramp.proofRejectedReason = longReason
        })
      )
      expect(getByTestId('tucopramp-onramp-do-not-pay')).toHaveTextContent(
        'tucopramp.retryProof.doNotPay'
      )
      const reason = getByTestId('tucopramp-onramp-rejected-reason')
      expect(reason).toHaveTextContent(/Receipt is blurry/)
      expect(reason).toHaveTextContent(/\.\.\./)
      expect(reason).not.toHaveTextContent(new RegExp('x{300}'))
      expect(getByTestId('tucopramp-onramp-upload-proof')).toBeTruthy()
      expect(getByTestId('tucopramp-onramp-upload-by')).toBeTruthy()
      expect(queryByTestId('tucopramp-onramp-transfer-to')).toBeNull()
      expect(queryByTestId('tucopramp-onramp-transfer-amount')).toBeNull()
      expect(queryByTestId('tucopramp-onramp-pay-by')).toBeNull()
      expect(queryByTestId('tucopramp-onramp-payment-details-missing')).toBeNull()
      expect(queryByTestId('tucopramp-onramp-cancel-order-button')).toBeNull()
      fireEvent.press(getByTestId('tucopramp-onramp-retry-support'))
      expect(navigateToURI).toHaveBeenCalledWith('mailto:support@tucop.org')
    })

    it('still shows where to pay on a fresh order', () => {
      const { getByTestId, queryByTestId } = renderOnramp(
        tucopramp((s) => {
          s.onramp.status = 'awaiting-proof-upload'
          s.onramp.activeCheckStatus = 'done'
          s.onramp.currentOrder = twoHourOrder
        })
      )
      expect(getByTestId('tucopramp-onramp-transfer-amount')).toBeTruthy()
      expect(getByTestId('tucopramp-onramp-pay-by')).toBeTruthy()
      expect(queryByTestId('tucopramp-onramp-do-not-pay')).toBeNull()
      expect(getByTestId('tucopramp-onramp-cancel-order-button')).toBeTruthy()
      expect(queryByTestId('tucopramp-onramp-retry-support')).toBeNull()
    })
  })

  it('polls during the upload step', () => {
    const { store } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'awaiting-proof-upload'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.currentOrder = onrampOrder
      })
    )
    expect(store.getActions()).toContainEqual(
      expect.objectContaining({ type: 'tucopramp/pollOnrampOrder', payload: { orderId: 'on-1' } })
    )
  })

  describe('steps before the quote', () => {
    const typeAmount = (getByTestId: (id: string) => any) => {
      fireEvent.changeText(getByTestId('tucopramp-onramp-amount'), '200000')
      fireEvent.press(getByTestId('tucopramp-onramp-amount-continue'))
    }

    it('asks only the amount on the first screen, with the range only once it is left', () => {
      const { getByTestId, queryByTestId } = renderOnramp(
        tucopramp((s) => (s.onramp.activeCheckStatus = 'done'))
      )
      expect(queryByTestId('tucopramp-onramp-amount-range')).toBeNull()
      expect(queryByTestId('tucopramp-onramp-amount-below-min')).toBeNull()
      expect(queryByTestId('tucopramp-onramp-cedula')).toBeNull()
      expect(queryByTestId('tucopramp-onramp-email')).toBeNull()
      expect(queryByTestId('client-level-card')).toBeNull()
      expect(getByTestId('tucopramp-onramp-amount-continue')).toBeDisabled()
      fireEvent.changeText(getByTestId('tucopramp-onramp-amount'), '50000')
      expect(getByTestId('tucopramp-onramp-amount-below-min')).toBeTruthy()
      expect(getByTestId('tucopramp-onramp-amount-continue')).toBeDisabled()
    })

    it('stops an amount above what the level has left today on the amount step', () => {
      jest.mocked(useClientLimits).mockReturnValue({
        level: 1,
        level_name: 'nuevo',
        manual: false,
        blocked: false,
        next_level: null,
        services: {
          p2p_onramp: {
            currency: 'COP',
            available: true,
            min_per_operation: '100000',
            max_per_operation: '500000',
            day: { limit: '1000000', used: '850000', remaining: '150000' },
            month: { limit: '2000000', used: '850000', remaining: '1150000' },
            open_operations: { limit: 1, current: 0 },
          },
        },
      })
      try {
        const { getByTestId, queryByTestId } = renderOnramp(
          tucopramp((s) => (s.onramp.activeCheckStatus = 'done'))
        )
        fireEvent.changeText(getByTestId('tucopramp-onramp-amount'), '120000')
        expect(queryByTestId('tucopramp-onramp-amount-above-remaining')).toBeNull()
        fireEvent.changeText(getByTestId('tucopramp-onramp-amount'), '200000')
        expect(getByTestId('tucopramp-onramp-amount-above-remaining')).toHaveTextContent(/150.000/)
        expect(getByTestId('tucopramp-onramp-amount-continue')).toBeDisabled()
        fireEvent.press(getByTestId('tucopramp-onramp-level-link'))
        expect(navigate).toHaveBeenCalledWith(Screens.RampLevelScreen)
      } finally {
        jest.mocked(useClientLimits).mockReturnValue(null)
      }
    })

    it('keeps Continuar at the bottom for a blocked level, with no amount or keypad', () => {
      jest.mocked(useClientLimits).mockReturnValue({
        level: 1,
        level_name: 'nuevo',
        manual: false,
        blocked: true,
        next_level: null,
        services: {},
      })
      try {
        const { getByTestId, queryByTestId, queryByText } = renderOnramp(
          tucopramp((s) => (s.onramp.activeCheckStatus = 'done'))
        )
        expect(queryByTestId('tucopramp-onramp-amount')).toBeNull()
        expect(queryByTestId('tucopramp-onramp-keypad')).toBeNull()
        // No question to answer and no disabled button: support is the way out.
        expect(queryByTestId('tucopramp-onramp-amount-continue')).toBeNull()
        expect(queryByText('tucopramp.steps.buyAmountTitle')).toBeNull()
        fireEvent.press(getByTestId('tucopramp-onramp-blocked-support'))
        expect(navigate).toHaveBeenCalledWith(Screens.SupportContact)
        // No step bar for a flow that cannot go on.
        expect(queryByTestId('ramp-step-badge-step')).toBeNull()
        // The support button sits on its own, not inside the amount footer's padding.
        expect(queryByTestId('tucopramp-onramp-amount-footer')).toBeNull()
      } finally {
        jest.mocked(useClientLimits).mockReturnValue(null)
      }
    })

    it('asks document, full name and email one per screen, then the quote', () => {
      const { getByTestId, queryByTestId, store } = renderOnramp(
        tucopramp((s) => (s.onramp.activeCheckStatus = 'done'))
      )
      typeAmount(getByTestId)
      expect(queryByTestId('tucopramp-onramp-amount')).toBeNull()
      fireEvent.changeText(getByTestId('tucopramp-onramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-onramp-document-continue'))
      fireEvent.changeText(getByTestId('tucopramp-onramp-fullname'), 'Ana')
      expect(getByTestId('tucopramp-onramp-fullname-incomplete')).toBeTruthy()
      expect(getByTestId('tucopramp-onramp-name-continue')).toBeDisabled()
      fireEvent.changeText(getByTestId('tucopramp-onramp-fullname'), 'Ana Perez')
      fireEvent.press(getByTestId('tucopramp-onramp-name-continue'))
      // The ramp needs the email on a purchase.
      expect(getByTestId('tucopramp-onramp-get-quote')).toBeDisabled()
      fireEvent.changeText(getByTestId('tucopramp-onramp-email'), 'ana@example.com')
      fireEvent.press(getByTestId('tucopramp-onramp-get-quote'))
      // Whose account pays is asked every time, never assumed.
      expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/requestOnrampQuote')
      fireEvent.press(getByTestId('tucopramp-onramp-step-origin/own'))
      expect(store.getActions()).toContainEqual(
        expect.objectContaining({
          type: 'tucopramp/requestOnrampQuote',
          payload: expect.objectContaining({ gross_amount_cop: 200000, cedula: '1012345678' }),
        })
      )
    })

    it('confirms the saved data in one screen when the profile holds it all', () => {
      const { getByTestId, queryByTestId, store } = renderOnramp(
        tucopramp((s) => {
          s.onramp.activeCheckStatus = 'done'
          s.userProfile = profile
          s.offramp.savedPayoutProfiles = [savedSale]
        })
      )
      typeAmount(getByTestId)
      const saved = getByTestId('tucopramp-onramp-saved-data')
      expect(saved).toHaveTextContent(/Ana Maria Perez Gomez/)
      expect(saved).toHaveTextContent(/\*\*\*\*5678/)
      expect(saved).toHaveTextContent(/ana@example.com/)
      expect(queryByTestId('tucopramp-onramp-cedula')).toBeNull()
      fireEvent.press(getByTestId('tucopramp-onramp-update-document'))
      expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampUpdateCedulaScreen)
      fireEvent.press(getByTestId('tucopramp-onramp-saved-continue'))
      fireEvent.press(getByTestId('tucopramp-onramp-step-origin/own'))
      expect(store.getActions().map((a) => a.type)).toContain('tucopramp/requestOnrampQuote')
    })

    it('asks who owns the paying account and checks the holder before the quote', () => {
      const { getByTestId, queryByTestId, store } = renderOnramp(
        tucopramp((s) => {
          s.onramp.activeCheckStatus = 'done'
          s.userProfile = profile
          s.offramp.savedPayoutProfiles = [savedSale]
        })
      )
      typeAmount(getByTestId)
      fireEvent.press(getByTestId('tucopramp-onramp-saved-continue'))
      fireEvent.press(getByTestId('tucopramp-onramp-step-origin/third_party'))
      expect(getByTestId('tucopramp-onramp-step-holder/continue')).toBeDisabled()
      fireEvent.changeText(getByTestId('tucopramp-onramp-step-holder/name'), 'Rosa')
      expect(getByTestId('tucopramp-onramp-step-holder/name-error')).toBeTruthy()
      fireEvent.changeText(getByTestId('tucopramp-onramp-step-holder/name'), 'Rosa Gomez')
      // The client's own document is refused as the holder's.
      fireEvent.changeText(getByTestId('tucopramp-onramp-step-holder/document'), '1012345678')
      expect(getByTestId('tucopramp-onramp-step-holder/is-client')).toBeTruthy()
      expect(getByTestId('tucopramp-onramp-step-holder/continue')).toBeDisabled()
      fireEvent.changeText(getByTestId('tucopramp-onramp-step-holder/document'), '52123456')
      expect(queryByTestId('tucopramp-onramp-step-holder/is-client')).toBeNull()
      expect(getByTestId('tucopramp-onramp-step-holder/footer')).toBeTruthy()
      fireEvent.press(getByTestId('tucopramp-onramp-step-holder/continue'))
      // The reason is its own question.
      expect(queryByTestId('tucopramp-onramp-step-holder/name')).toBeNull()
      expect(getByTestId('tucopramp-onramp-step-holder-reason/continue')).toBeDisabled()
      fireEvent.changeText(getByTestId('tucopramp-onramp-step-holder-reason/reason'), 'es mi mama')
      expect(store.getActions().map((a) => a.type)).not.toContain('tucopramp/requestOnrampQuote')
      fireEvent.press(getByTestId('tucopramp-onramp-step-holder-reason/continue'))
      expect(store.getActions().map((a) => a.type)).toContain('tucopramp/requestOnrampQuote')
    })

    it('lets the user change the saved data, starting from the document', () => {
      const { getByTestId } = renderOnramp(
        tucopramp((s) => {
          s.onramp.activeCheckStatus = 'done'
          s.userProfile = profile
          s.offramp.savedPayoutProfiles = [savedSale]
        })
      )
      typeAmount(getByTestId)
      fireEvent.press(getByTestId('tucopramp-onramp-saved-edit'))
      expect(getByTestId('tucopramp-onramp-cedula').props.value).toBe('1012345678')
      fireEvent.press(getByTestId('tucopramp-onramp-document-continue'))
      expect(getByTestId('tucopramp-onramp-fullname').props.value).toBe('Ana Maria Perez Gomez')
      fireEvent.press(getByTestId('tucopramp-onramp-name-continue'))
      expect(getByTestId('tucopramp-onramp-email').props.value).toBe('ana@example.com')
    })

    it('leaves the document empty when no saved number ends in the last 4', () => {
      const { getByTestId } = renderOnramp(
        tucopramp((s) => {
          s.onramp.activeCheckStatus = 'done'
          s.userProfile = profile
          s.offramp.savedPayoutProfiles = [{ ...savedSale, cedula: '1012349999' }]
        })
      )
      typeAmount(getByTestId)
      expect(getByTestId('tucopramp-onramp-cedula').props.value).toBe('')
    })

    it('fills nothing on a shared wallet', () => {
      const { getByTestId, queryByTestId } = renderOnramp(
        tucopramp((s) => {
          s.onramp.activeCheckStatus = 'done'
          s.userProfile = { ...profile, persons_count: 2 }
          s.offramp.savedPayoutProfiles = [savedSale]
        })
      )
      typeAmount(getByTestId)
      expect(getByTestId('tucopramp-onramp-shared-wallet')).toBeTruthy()
      expect(getByTestId('tucopramp-onramp-cedula').props.value).toBe('')
      expect(queryByTestId('tucopramp-onramp-update-document')).toBeNull()
      fireEvent.changeText(getByTestId('tucopramp-onramp-cedula'), '1012345678')
      fireEvent.press(getByTestId('tucopramp-onramp-document-continue'))
      expect(getByTestId('tucopramp-onramp-fullname').props.value).toBe('')
    })
  })

  it('shows the short review with what the user transfers and receives', () => {
    const { getByTestId, queryByTestId } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'quote-ready'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.lastQuote = {
          ...quote,
          fee_amount_cop: 2_000,
          fee_absorbed_by: 'user',
          net_amount_to_user_cop: 198_000,
        }
      })
    )
    expect(getByTestId('tucopramp-onramp-review')).toHaveTextContent(/tucopramp.steps.youTransfer/)
    expect(getByTestId('tucopramp-onramp-quote-fee')).toHaveTextContent(
      /rampCommon\.feeForYou.*2.000/
    )
    expect(getByTestId('tucopramp-onramp-quote-fee')).not.toHaveTextContent(
      /rampCommon\.feeTucopPays/
    )
    expect(getByTestId('tucopramp-onramp-quote-amount')).toHaveTextContent(/198.000/)
    expect(queryByTestId('tucopramp-onramp-no-fee')).toBeNull()
  })

  it('shows a fee TuCOP pays as zero for the person on the buy review', () => {
    const { getByTestId } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'quote-ready'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.lastQuote = {
          ...quote,
          gross_amount_cop: 500_000,
          fee_amount_cop: 10_000,
          fee_absorbed_by: 'tucop',
          net_amount_to_user_cop: 500_000,
        }
      })
    )
    const fee = getByTestId('tucopramp-onramp-quote-fee')
    expect(fee).toHaveTextContent(/rampCommon\.feeForYou/)
    expect(fee).toHaveTextContent(/rampCommon\.feeTucopPays.*10.000/)
    expect(getByTestId('tucopramp-onramp-quote-amount')).toHaveTextContent(/500.000/)
  })

  it('counts down the quote and swaps confirm for a refresh once it expires', async () => {
    jest.useFakeTimers({ now: new Date('2030-01-01T00:00:00Z') })
    try {
      const { getByTestId, queryByTestId } = renderOnramp(
        tucopramp((s) => {
          s.onramp.status = 'quote-ready'
          s.onramp.activeCheckStatus = 'done'
          s.onramp.lastQuote = { ...quote, expires_at: '2030-01-01T00:01:00Z' }
        })
      )
      expect(getByTestId('tucopramp-onramp-quote-countdown')).toHaveTextContent(/1:00/)
      await act(async () => {
        jest.advanceTimersByTime(61_000)
      })
      expect(getByTestId('tucopramp-onramp-quote-expired')).toBeTruthy()
      expect(getByTestId('tucopramp-onramp-requote')).toBeTruthy()
      expect(queryByTestId('tucopramp-onramp-create-order')).toBeNull()
    } finally {
      jest.useRealTimers()
    }
  })

  it('lets the user leave or open the order while the transfer is reviewed', () => {
    const { getByTestId, store } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'awaiting-review'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.currentOrder = { ...onrampOrder, status: 'AWAITING_REVIEW' }
      })
    )
    fireEvent.press(getByTestId('tucopramp-onramp-review-view-order'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOrderDetailScreen, { orderId: 'on-1' })
    fireEvent.press(getByTestId('tucopramp-onramp-review-close'))
    expect(store.getActions().map((a) => a.type)).toContain(stopOnrampPolling.type)
  })

  it('says how much arrived in the wallet when the purchase is done', () => {
    const { getByTestId } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'completed'
        s.onramp.currentOrder = { ...onrampOrder, status: 'COMPLETED' }
      })
    )
    expect(getByTestId('tucopramp-onramp-completed-body')).toHaveTextContent(
      /tucopramp.completedBody.*200.000/
    )
    expect(getByTestId('ramp-step-badge-step')).toBeTruthy()
  })

  it('shows no step on a rejected purchase', () => {
    const { queryByTestId } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'rejected'
        s.onramp.currentOrder = onrampOrder
      })
    )
    expect(queryByTestId('ramp-step-badge-step')).toBeNull()
  })

  it('loads the order opened from Mis ordenes, not another open one, also on retry', () => {
    const { getByTestId, store } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'awaiting-proof-upload'
        s.onramp.activeCheckStatus = 'done'
        s.onramp.currentOrder = { ...onrampOrder, receiving_account: undefined }
      }),
      { orderId: 'on-2' }
    )
    const checks = () =>
      store.getActions().filter((a) => a.type === 'tucopramp/checkActiveOnrampOrder')
    expect(checks()).toEqual([
      { type: 'tucopramp/checkActiveOnrampOrder', payload: { orderId: 'on-2' } },
    ])
    fireEvent.press(getByTestId('tucopramp-onramp-payment-details-retry'))
    expect(checks()[1]).toEqual({
      type: 'tucopramp/checkActiveOnrampOrder',
      payload: { orderId: 'on-2' },
    })
  })

  it('renders the REJECTED final state', () => {
    const { getByTestId } = renderOnramp(
      tucopramp((s) => {
        s.onramp.status = 'rejected'
        s.onramp.currentOrder = onrampOrder
      })
    )
    expect(getByTestId('tucopramp-onramp-final-heading')).toHaveTextContent('tucopramp.rejected')
    expect(getByTestId('tucopramp-onramp-reference')).toHaveTextContent(/on-1/)
  })

  it('checks for an open order on mount and stops polling on unmount', () => {
    const { unmount, store } = renderOnramp(tucopramp())
    expect(store.getActions()).toContainEqual({ type: 'tucopramp/checkActiveOnrampOrder' })
    unmount()
    const types = store.getActions().map((a: { type: string }) => a.type)
    expect(types).toContain(stopOnrampPolling.type)
    expect(types).toContain(onrampReset.type)
  })
})

describe('P2P refusals by the new client limit checks', () => {
  afterEach(() => {
    clearClientLimitErrors()
  })

  function refusal(
    service: 'p2p_onramp' | 'p2p_offramp',
    check: 'identity_mismatch' | 'service_paused' | 'capacity_reached',
    resetsAt: string | null
  ) {
    clearClientLimitErrors()
    rememberClientLimitError({
      code: 'client_limit_exceeded',
      check,
      service,
      currency: 'COP',
      level: check === 'capacity_reached' ? 5 : 1,
      limit: check === 'capacity_reached' ? '50000000' : null,
      remaining: check === 'capacity_reached' ? '0' : null,
      resets_at: resetsAt,
    })
  }

  const onrampError = () =>
    tucopramp((s) => {
      s.onramp.status = 'error'
      s.onramp.activeCheckStatus = 'done'
      s.onramp.errorCode = 'client_limit_exceeded'
    })

  const offrampError = () =>
    tucopramp((s) => {
      s.offramp.status = 'error'
      s.offramp.activeCheckStatus = 'done'
      s.offramp.errorCode = 'client_limit_exceeded'
    })

  it('sends an onramp identity_mismatch to support, with no amounts or reset time', () => {
    refusal('p2p_onramp', 'identity_mismatch', null)
    const body = renderOnramp(onrampError()).getByTestId('tucopramp-onramp-error-body')
    expect(body).toHaveTextContent(/clientLimits\.errors\.identity_mismatch/)
    expect(body).not.toHaveTextContent(/clientLimits\.errors\.resetsAt/)
    expect(body).not.toHaveTextContent(/clientLimits\.errors\.generic/)
  })

  it('shows the generic level copy for a bare refusal, without amounts or reset time', () => {
    clearClientLimitErrors()
    rememberClientLimitError({ code: 'client_limit_exceeded' })
    const onrampBody = renderOnramp(onrampError()).getByTestId('tucopramp-onramp-error-body')
    expect(onrampBody).toHaveTextContent('clientLimits.errors.generic')
    expect(onrampBody).not.toHaveTextContent(/resetsAt|undefined/)
    const offrampBody = renderOfframp(offrampError()).getByTestId('tucopramp-offramp-error-body')
    expect(offrampBody).toHaveTextContent('clientLimits.errors.generic')
    expect(offrampBody).not.toHaveTextContent(/resetsAt|undefined/)
  })

  it.each([
    ['onramp', 'minor_document_not_accepted'],
    ['offramp', 'minor_document_not_accepted'],
  ] as const)('maps %s %s to its own copy', (side, code) => {
    const state = tucopramp((s) => {
      s[side].status = 'error'
      s[side].activeCheckStatus = 'done'
      s[side].errorCode = code
    })
    const screen = side === 'onramp' ? renderOnramp(state) : renderOfframp(state)
    expect(screen.getByTestId(`tucopramp-${side}-error-body`)).toHaveTextContent(
      `tucopramp.errors.${code}`
    )
  })

  it.each(['onramp', 'offramp'] as const)(
    'gives the %s person limit its own screen: no amounts, no retry, a way out',
    (side) => {
      clearClientLimitErrors()
      const state = tucopramp((s) => {
        s[side].status = 'error'
        s[side].activeCheckStatus = 'done'
        s[side].errorCode = 'person_limit_exceeded'
      })
      const screen = side === 'onramp' ? renderOnramp(state) : renderOfframp(state)
      expect(screen.getByTestId(`tucopramp-${side}-error-heading`)).toHaveTextContent(
        'tucopramp.personLimitHeading'
      )
      const body = screen.getByTestId(`tucopramp-${side}-error-body`)
      expect(body).toHaveTextContent('tucopramp.errors.person_limit_exceeded')
      expect(body).not.toHaveTextContent(/clientLimits|undefined|\d/)
      expect(screen.queryByTestId(`tucopramp-${side}-error-limits`)).toBeNull()
      expect(screen.queryByTestId(`tucopramp-${side}-retry`)).toBeNull()
      expect(screen.getByTestId(`tucopramp-${side}-person-limit-close`)).toBeTruthy()
    }
  )

  it('keeps our own client limit refusal apart from the person limit', () => {
    clearClientLimitErrors()
    rememberClientLimitError({ code: 'client_limit_exceeded' })
    const screen = renderOnramp(onrampError())
    expect(screen.getByTestId('tucopramp-onramp-error-heading')).toHaveTextContent(
      'tucopramp.errorHeading'
    )
    expect(screen.queryByTestId('tucopramp-onramp-person-limit-close')).toBeNull()
    expect(screen.getByTestId('tucopramp-onramp-retry')).toBeTruthy()
  })

  it('sends an offramp identity_mismatch to support too', () => {
    refusal('p2p_offramp', 'identity_mismatch', null)
    const body = renderOfframp(offrampError()).getByTestId('tucopramp-offramp-error-body')
    expect(body).toHaveTextContent(/clientLimits\.errors\.identity_mismatch/)
  })

  it('says the onramp is paused until the date, without the level reset suffix', () => {
    refusal('p2p_onramp', 'service_paused', '2027-01-01T05:00:00.000Z')
    const body = renderOnramp(onrampError()).getByTestId('tucopramp-onramp-error-body')
    expect(body).toHaveTextContent(/clientLimits\.errors\.service_paused, \{"time":/)
    expect(body).not.toHaveTextContent(/clientLimits\.errors\.resetsAt/)
  })

  it('uses the paused copy without a date on the offramp when resets_at is missing', () => {
    refusal('p2p_offramp', 'service_paused', null)
    const body = renderOfframp(offrampError()).getByTestId('tucopramp-offramp-error-body')
    expect(body).toHaveTextContent(/clientLimits\.errors\.service_pausedNoTime/)
  })

  it('tells a commerce client on the offramp when the shared capacity renews', () => {
    refusal('p2p_offramp', 'capacity_reached', '2026-12-12T05:00:00.000Z')
    const body = renderOfframp(offrampError()).getByTestId('tucopramp-offramp-error-body')
    expect(body).toHaveTextContent(/clientLimits\.errors\.capacity_reached, \{"time":/)
    expect(body).not.toHaveTextContent(/clientLimits\.errors\.resetsAt/)
  })

  it('never shows a refusal remembered for the other direction', () => {
    refusal('p2p_offramp', 'identity_mismatch', null)
    const body = renderOnramp(onrampError()).getByTestId('tucopramp-onramp-error-body')
    expect(body).toHaveTextContent(/clientLimits\.errors\.generic/)
    expect(body).not.toHaveTextContent(/identity_mismatch/)
  })
})

describe('P2P TuCOP amounts on the app keypad', () => {
  it('leaves the title to the header on the buy amount step', () => {
    const { queryByTestId, getByTestId } = renderOnramp(
      tucopramp((s) => (s.onramp.activeCheckStatus = 'done'))
    )
    expect(queryByTestId('ramp-title')).toBeNull()
    expect(getByTestId('ramp-step-badge-step')).toBeTruthy()
  })

  it('types the buy amount on the keypad, with Continuar in the footer', () => {
    const { getByTestId } = renderOnramp(tucopramp((s) => (s.onramp.activeCheckStatus = 'done')))
    expect(getByTestId('tucopramp-onramp-amount').props.showSoftInputOnFocus).toBe(false)
    expect(getByTestId('tucopramp-onramp-amount').props.placeholder).toBe('COP$0')
    // The amount sits above the keypad, outside the scrolling step.
    expect(getByTestId('tucopramp-onramp-step-amount')).not.toContainElement(
      getByTestId('tucopramp-onramp-amount')
    )
    for (const d of ['2', '0', '0', '0', '0', '0']) fireEvent.press(getByTestId(`digit${d}`))
    expect(getByTestId('tucopramp-onramp-amount').props.value).toBe('COP$200.000')
    fireEvent.press(getByTestId('Backspace'))
    expect(getByTestId('tucopramp-onramp-amount').props.value).toBe('COP$20.000')
    expect(getByTestId('tucopramp-onramp-amount-footer')).toContainElement(
      getByTestId('tucopramp-onramp-amount-continue')
    )
  })

  it('asks the sell amount on its own step, then the payout', () => {
    const { getByTestId, queryByTestId } = renderOfframp(
      tucopramp((s) => (s.offramp.activeCheckStatus = 'done'))
    )
    expect(queryByTestId('tucopramp-offramp-step-details')).toBeNull()
    expect(getByTestId('tucopramp-offramp-amount-continue')).toBeDisabled()
    for (const d of ['1', '5', '0', '0', '0', '0']) fireEvent.press(getByTestId(`digit${d}`))
    expect(getByTestId('tucopramp-offramp-amount').props.value).toBe('COP$150.000')
    fireEvent.press(getByTestId('tucopramp-offramp-amount-continue'))
    expect(getByTestId('tucopramp-offramp-step-details')).toBeTruthy()
    expect(queryByTestId('tucopramp-offramp-keypad')).toBeNull()
    expect(getByTestId('ramp-step-badge-step').props.accessibilityValue).toEqual(
      expect.objectContaining({ now: 2, max: 5 })
    )
    // Continuar sits in the fixed footer, outside the scrolling step.
    expect(getByTestId('tucopramp-offramp-step-details')).not.toContainElement(
      getByTestId('tucopramp-offramp-details-continue')
    )
  })
})
