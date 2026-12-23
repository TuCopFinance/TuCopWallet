import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { throwError } from 'redux-saga-test-plan/providers'
import * as api from 'src/tucopramp/api'
import {
  fetchLimitsSaga,
  fetchOfframpProofUrlSaga,
  isOfframpTerminal,
  isOnrampTerminal,
  submitCedulaUpdateSaga,
  submitOfframpOrderSaga,
  submitOnrampOrderSaga,
} from 'src/tucopramp/saga'
import {
  cedulaUpdateFailed,
  cedulaUpdateSucceeded,
  cedulaUpdating,
  limitsFetched,
  offrampOrderCreated,
  offrampProofUrlFailed,
  offrampProofUrlLoaded,
  offrampProofUrlLoading,
  offrampQuoting,
  onrampOrderCreated,
  onrampQuoting,
} from 'src/tucopramp/slice'
import type {
  OfframpOrderRequest,
  OnrampOrderRequest,
  QuoteResponse,
  TucopRampLimits,
} from 'src/tucopramp/types'
import { getKeychainAccounts } from 'src/web3/contracts'
import type { KeychainAccounts } from 'src/web3/KeychainAccounts'
import { createMockStore } from 'test/utils'
import { mockAccount } from 'test/values'

jest.mock('src/utils/Logger')
jest.mock('src/sentry/captureBusinessError', () => ({
  captureBusinessError: jest.fn(),
}))
jest.mock('src/web3/contracts', () => ({
  getKeychainAccounts: jest.fn(),
}))

const { captureBusinessError } = jest.requireMock('src/sentry/captureBusinessError') as {
  captureBusinessError: jest.Mock
}

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000
const LIMITS: TucopRampLimits = {
  min_order_cop: 100_000,
  max_order_cop: 500_000,
  max_daily_cop: 1_000_000,
  max_monthly_cop: 3_000_000,
}

const mockKeychainAccounts = {
  getAccounts: () => [mockAccount],
  isUnlocked: () => true,
  unlock: async () => true,
} as unknown as KeychainAccounts

function buildState(
  overrides: {
    fetchedAt?: number | null
    offrampLastQuote?: QuoteResponse | null
    onrampLastQuote?: QuoteResponse | null
  } = {}
) {
  const base = createMockStore({}).getState()
  return {
    ...base,
    web3: {
      ...base.web3,
      account: mockAccount,
    },
    tucopramp: {
      ...base.tucopramp,
      limits: { value: null, fetchedAt: overrides.fetchedAt ?? null },
      offramp: {
        ...base.tucopramp.offramp,
        lastQuote: overrides.offrampLastQuote ?? null,
      },
      onramp: {
        ...base.tucopramp.onramp,
        lastQuote: overrides.onrampLastQuote ?? null,
      },
    },
  }
}

describe('fetchLimitsSaga', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('fetches + persists on cold cache (fetchedAt=null)', async () => {
    // Assert on action type + value shape; the fetchedAt field is Date.now()
    // at dispatch time and cannot be mocked cleanly across the saga boundary.
    // .put.like ignores unspecified payload fields (fetchedAt).
    await expectSaga(fetchLimitsSaga)
      .withState(buildState({ fetchedAt: null }))
      .provide([[matchers.call.fn(api.getLimitsWithMeta), { value: LIMITS, serverMaxAgeMs: null }]])
      .put.like({
        action: { type: limitsFetched.type, payload: { value: LIMITS } },
      })
      .run()
  })

  it('skips fetch on fresh cache (within server max-age)', async () => {
    const getLimitsSpy = jest.spyOn(api, 'getLimitsWithMeta')
    // fetchedAt seconds ago -> well within the default max-age (300s).
    // Stale-while-revalidate should NOT fire; put must not happen either.
    const nowIsh = Date.now()
    await expectSaga(fetchLimitsSaga)
      .withState(buildState({ fetchedAt: nowIsh - 10_000 }))
      .not.put.actionType(limitsFetched.type)
      .run()
    expect(getLimitsSpy).not.toHaveBeenCalled()
  })

  it('re-fetches when the previous fetch is older than the 12h TTL', async () => {
    // fetchedAt more than 12h in the past relative to real Date.now
    const nowIsh = Date.now()
    await expectSaga(fetchLimitsSaga)
      .withState(buildState({ fetchedAt: nowIsh - TWELVE_HOURS_MS - 60_000 }))
      .provide([[matchers.call.fn(api.getLimitsWithMeta), { value: LIMITS, serverMaxAgeMs: null }]])
      .put.actionType(limitsFetched.type)
      .run()
  })

  it('on fetch failure keeps hardcoded fallback + reports via captureBusinessError', async () => {
    const err = new Error('network down')
    await expectSaga(fetchLimitsSaga)
      .withState(buildState({ fetchedAt: null }))
      .provide([[matchers.call.fn(api.getLimitsWithMeta), throwError(err)]])
      .not.put.actionType(limitsFetched.type)
      .run()
    expect(captureBusinessError).toHaveBeenCalledWith(
      err,
      expect.objectContaining({
        feature: 'tucopramp',
        provider: 'ramp',
        action: 'get_limits',
      })
    )
  })
})

function expiredQuote(): QuoteResponse {
  return {
    quote_id: 'q-old',
    gross_amount_cop: 100_000,
    gross_amount_copm: 100_000,
    fee_percent: 0,
    fee_amount_cop: 0,
    fee_absorbed_by: 'tucop',
    net_amount_to_user_cop: 100_000,
    display_text: '',
    remaining_daily_cop: 900_000,
    remaining_monthly_cop: 2_900_000,
    expires_at: new Date(Date.now() - 60_000).toISOString(),
  }
}

describe('submitOfframpOrderSaga body', () => {
  ;(getKeychainAccounts as jest.Mock).mockResolvedValue(mockKeychainAccounts)

  const baseBody: OfframpOrderRequest = {
    gross_amount_cop: 100_000,
    cedula: '1234567',
    full_name: 'Test User',
    email: 'test@example.com',
    payout_method: 'bank_account',
    bank_code: 'bancolombia',
    bank_account_type: 'savings',
    bank_account_number: '12345678',
    consent_accepted: true,
  }

  const orderResponse = {
    order_id: 'o-1',
    status: 'AWAITING_DEPOSIT' as const,
    auth_mode: 'wallet' as const,
    external_reference: null,
    gross_amount_cop: 100_000,
    fee_percent: 0,
    fee_amount_cop: 0,
    fee_absorbed_by: 'tucop' as const,
    net_amount_to_user_cop: 100_000,
    multisig_address: '0xaa',
    chain_id: 42220,
    gross_amount_copm: 100_000,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  // The create body is strict (400 invalid_body on any extra field, quote_id
  // included) and the server prices the order again, so an expired quote is
  // never refetched and the body goes out exactly as built.
  it('sends the body as is, with no quote_id and no refetch, even after the quote expired', async () => {
    const { effects } = await expectSaga(submitOfframpOrderSaga, {
      type: 'x',
      payload: { body: baseBody, idempotencyKey: 'idem-1' },
    })
      .withState(buildState({ offrampLastQuote: expiredQuote() }))
      .provide([[matchers.call.fn(api.createOfframpOrder), orderResponse]])
      .not.put(offrampQuoting())
      .not.call.fn(api.getOfframpQuote)
      .put(offrampOrderCreated(orderResponse))
      .run()

    const createOrderEffect = (effects.call ?? []).find(
      (e: any) => e.payload.fn === api.createOfframpOrder
    )
    expect(createOrderEffect?.payload.args[1]).toStrictEqual(baseBody)
    expect(createOrderEffect?.payload.args[1]).not.toHaveProperty('quote_id')
    expect(createOrderEffect?.payload.args[2]).toBe('idem-1')
  })
})

describe('submitOnrampOrderSaga body', () => {
  ;(getKeychainAccounts as jest.Mock).mockResolvedValue(mockKeychainAccounts)

  // The screen-facing payload: wallet_address is injected by the api layer
  // from the signing wallet, so the body built in the UI never carries it.
  const baseBody: Omit<OnrampOrderRequest, 'wallet_address'> = {
    gross_amount_cop: 100_000,
    cedula: '1234567',
    full_name: 'Test User',
    email: 'test@example.com',
    consent_accepted: true,
  }

  const orderResponse = {
    order_id: 'o-1',
    status: 'AWAITING_PROOF' as const,
    auth_mode: 'wallet' as const,
    external_reference: null,
    gross_amount_copm: 100_000,
    fee_percent: 0,
    fee_amount_cop: 0,
    fee_absorbed_by: 'tucop' as const,
    net_amount_to_user_cop: 100_000,
    receiving_account: {
      kind: 'bre_b_key' as const,
      bre_b_key: '@tucop',
      display_name: 'TuCop',
    },
    gross_amount_cop: 100_000,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    proof_upload_required: true as const,
    instructions: 'transfer',
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('sends the body as is, with no quote_id and no refetch, even after the quote expired', async () => {
    const { effects } = await expectSaga(submitOnrampOrderSaga, {
      type: 'x',
      payload: { body: baseBody, idempotencyKey: 'idem-5' },
    })
      .withState(buildState({ onrampLastQuote: expiredQuote() }))
      .provide([[matchers.call.fn(api.createOnrampOrder), orderResponse]])
      .not.put(onrampQuoting())
      .not.call.fn(api.getOnrampQuote)
      .put(onrampOrderCreated(orderResponse))
      .run()

    const createOrderEffect = (effects.call ?? []).find(
      (e: any) => e.payload.fn === api.createOnrampOrder
    )
    expect(createOrderEffect?.payload.args[1]).toStrictEqual(baseBody)
    expect(createOrderEffect?.payload.args[1]).not.toHaveProperty('quote_id')
    expect(createOrderEffect?.payload.args[2]).toBe('idem-5')
  })
})

describe('submitCedulaUpdateSaga', () => {
  ;(getKeychainAccounts as jest.Mock).mockResolvedValue(mockKeychainAccounts)

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('dispatches updating -> succeeded on 200 and re-fetches user profile', async () => {
    const updated = { userId: 'u1', updated_at: '2026-09-03T10:00:00Z' }
    const meResponse = { user_id: 'u1', full_name: 'X', cedula_last_4: '4567' }

    await expectSaga(submitCedulaUpdateSaga, {
      type: 'x',
      payload: { new_cedula: '1234567', reason: 'first order had wrong id' },
    })
      .withState(buildState())
      .provide([
        [matchers.call.fn(api.updateCedula), updated],
        [matchers.call.fn(api.getMe), meResponse],
      ])
      .put(cedulaUpdating())
      .put(cedulaUpdateSucceeded())
      .run()
  })

  it('dispatches cedulaUpdateFailed with the specific code on 409 lock', async () => {
    const err = new (require('src/tucopramp/types').TucopRampError)({
      httpStatus: 409,
      code: 'cedula_locked_by_active_order',
      message: 'locked',
      envelope: { code: 'cedula_locked_by_active_order' },
    })

    await expectSaga(submitCedulaUpdateSaga, {
      type: 'x',
      payload: { new_cedula: '1234567', reason: 'x' },
    })
      .withState(buildState())
      .provide([[matchers.call.fn(api.updateCedula), throwError(err)]])
      .put(cedulaUpdating())
      .put(cedulaUpdateFailed({ code: 'cedula_locked_by_active_order' }))
      .not.put(cedulaUpdateSucceeded())
      .run()
  })
})

describe('fetchOfframpProofUrlSaga', () => {
  ;(getKeychainAccounts as jest.Mock).mockResolvedValue(mockKeychainAccounts)

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('dispatches loading -> loaded on 200 with the {url, expires_at} shape', async () => {
    const proof = {
      url: 'https://api.ramp.tucop.xyz/p2p/proofs/xyz?ts=1&sig=abc',
      expires_at: '2026-09-03T20:00:00Z',
    }
    await expectSaga(fetchOfframpProofUrlSaga, {
      type: 'x',
      payload: { orderId: 'o-1', kind: 'operator_outgoing' as const },
    })
      .withState(buildState())
      .provide([[matchers.call.fn(api.getProofUrl), proof]])
      .put(offrampProofUrlLoading())
      .put(offrampProofUrlLoaded(proof))
      .run()
  })

  it('dispatches failed with the code on error (e.g. 404 order_not_found)', async () => {
    const err = new (require('src/tucopramp/types').TucopRampError)({
      httpStatus: 404,
      code: 'order_not_found',
      message: 'not found',
      envelope: { code: 'order_not_found' },
    })
    await expectSaga(fetchOfframpProofUrlSaga, {
      type: 'x',
      payload: { orderId: 'o-1', kind: 'operator_outgoing' as const },
    })
      .withState(buildState())
      .provide([[matchers.call.fn(api.getProofUrl), throwError(err)]])
      .put(offrampProofUrlLoading())
      .put(offrampProofUrlFailed({ code: 'order_not_found' }))
      .not.put.actionType(offrampProofUrlLoaded.type)
      .run()
  })
})

describe('submitOfframpOrderSaga idempotency persist', () => {
  ;(getKeychainAccounts as jest.Mock).mockResolvedValue(mockKeychainAccounts)

  const baseBody: OfframpOrderRequest = {
    gross_amount_cop: 100_000,
    cedula: '1234567',
    full_name: 'Test User',
    email: 'test@example.com',
    payout_method: 'bank_account',
    bank_code: 'bancolombia',
    bank_account_type: 'savings',
    bank_account_number: '12345678',
    consent_accepted: true,
  }
  const orderResponse = {
    order_id: 'o-1',
    status: 'AWAITING_DEPOSIT' as const,
    auth_mode: 'wallet' as const,
    external_reference: null,
    gross_amount_cop: 100_000,
    fee_percent: 0,
    fee_amount_cop: 0,
    fee_absorbed_by: 'tucop' as const,
    net_amount_to_user_cop: 100_000,
    multisig_address: '0xaa',
    chain_id: 42220,
    gross_amount_copm: 100_000,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  }
  const validQuote = {
    quote_id: 'q-fresh',
    gross_amount_cop: 100_000,
    gross_amount_copm: 100_000,
    fee_percent: 0,
    fee_amount_cop: 0,
    fee_absorbed_by: 'tucop' as const,
    net_amount_to_user_cop: 100_000,
    display_text: '',
    remaining_daily_cop: 900_000,
    remaining_monthly_cop: 2_900_000,
    expires_at: new Date(Date.now() + 300_000).toISOString(),
  }

  beforeEach(() => jest.clearAllMocks())

  it('reuses the persisted pendingIdempotencyKey when present (cross-restart retry)', async () => {
    const stored = 'persisted-uuid-abc'
    const state = buildState({ offrampLastQuote: validQuote })
    state.tucopramp.offramp.pendingIdempotencyKey = stored

    const { effects } = await expectSaga(submitOfframpOrderSaga, {
      type: 'x',
      payload: { body: baseBody },
    })
      .withState(state)
      .provide([[matchers.call.fn(api.createOfframpOrder), orderResponse]])
      .run()

    const createCall = (effects.call ?? []).find(
      (e: any) => e.payload.fn === api.createOfframpOrder
    )
    // The persisted key must have been reused (3rd arg to createOfframpOrder).
    expect(createCall?.payload.args[2]).toBe(stored)
  })

  it('generates a fresh UUID when no persisted key exists', async () => {
    const state = buildState({ offrampLastQuote: validQuote })
    // pendingIdempotencyKey stays null (default)

    const { effects } = await expectSaga(submitOfframpOrderSaga, {
      type: 'x',
      payload: { body: baseBody },
    })
      .withState(state)
      .provide([[matchers.call.fn(api.createOfframpOrder), orderResponse]])
      .run()

    const createCall = (effects.call ?? []).find(
      (e: any) => e.payload.fn === api.createOfframpOrder
    )
    // Fresh UUID: 36 chars with dashes.
    expect(createCall?.payload.args[2]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}/i)
  })

  it('caller-provided idempotencyKey wins over persisted', async () => {
    const stored = 'persisted-uuid-abc'
    const explicit = 'caller-uuid-xyz'
    const state = buildState({ offrampLastQuote: validQuote })
    state.tucopramp.offramp.pendingIdempotencyKey = stored

    const { effects } = await expectSaga(submitOfframpOrderSaga, {
      type: 'x',
      payload: { body: baseBody, idempotencyKey: explicit },
    })
      .withState(state)
      .provide([[matchers.call.fn(api.createOfframpOrder), orderResponse]])
      .run()

    const createCall = (effects.call ?? []).find(
      (e: any) => e.payload.fn === api.createOfframpOrder
    )
    expect(createCall?.payload.args[2]).toBe(explicit)
  })
})

describe('terminal-state predicates (Ramp state machine, 2026-11 alignment)', () => {
  it('REFUND_OWED is never terminal: the refund is still under way', () => {
    expect(isOfframpTerminal('REFUND_OWED')).toBe(false)
    expect(isOnrampTerminal('REFUND_OWED')).toBe(false)
  })

  it('REFUNDED is terminal on both directions', () => {
    expect(isOfframpTerminal('REFUNDED')).toBe(true)
    expect(isOnrampTerminal('REFUNDED')).toBe(true)
  })

  it('a status this build does not know is NOT terminal (keep following the order)', () => {
    // `status` is a plain string in the spec and Ramp ships no versioning:
    // a new state must keep the poller alive, not freeze the order as done.
    expect(isOfframpTerminal('SOME_FUTURE_STATE' as never)).toBe(false)
    expect(isOnrampTerminal('SOME_FUTURE_STATE' as never)).toBe(false)
    expect(isOfframpTerminal('DRAFT')).toBe(false)
    expect(isOnrampTerminal('DRAFT')).toBe(false)
  })

  it('the known finals stay final', () => {
    for (const s of ['COMPLETED', 'CANCELLED', 'EXPIRED'] as const) {
      expect(isOfframpTerminal(s)).toBe(true)
      expect(isOnrampTerminal(s)).toBe(true)
    }
    expect(isOnrampTerminal('REJECTED')).toBe(true)
  })
})
