import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { dynamic, throwError } from 'redux-saga-test-plan/providers'
import * as api from 'src/tucopramp/api'
import {
  cancelOfframpOrderSaga,
  checkActiveOfframpOrderSaga,
  checkActiveOnrampOrderSaga,
  orderRequestFingerprint,
  pollOfframpOrder,
  POLL_GIVE_UP_AFTER_MS,
  pollDelayMs,
  pollOfframpOrderSaga,
  pollOnrampOrderSaga,
  sendOfframpDepositSaga,
  submitOfframpOrderSaga,
  submitOnrampOrderSaga,
  uploadOnrampProofSaga,
} from 'src/tucopramp/saga'
import reducer, {
  offrampActiveCheckFailed,
  offrampActiveResumed,
  offrampAdvance,
  offrampCancelling,
  offrampCancelRefusedInFlight,
  offrampDepositBroadcast,
  offrampDepositFailed,
  offrampError,
  offrampNoActiveFound,
  offrampPendingIdempotencyKeyCleared,
  offrampPollTimedOut,
  offrampReset,
  offrampRetryAfterError,
  onrampActiveResumed,
  onrampAdvance,
  onrampError,
  onrampNoActiveFound,
  onrampProofRejectedForRetry,
  onrampProofUploadFailed,
  onrampProofUploaded,
  onrampReset,
  onrampUploadingProof,
  OfframpFlowStatus,
  OnrampFlowStatus,
  SavedPayoutProfile,
  State,
} from 'src/tucopramp/slice'
import {
  OfframpOrderCreateBody,
  OfframpOrderResponse,
  OnrampOrderResponse,
  OrderDetail,
  QuoteResponse,
  TucopRampError,
} from 'src/tucopramp/types'
import { sendPreparedTransactions } from 'src/viem/saga'
import {
  SentTxRecord,
  clearFlow,
  recordSent,
  sentTransactionLogReducer,
} from 'src/viem/sentTransactionLog'
import { put } from 'redux-saga/effects'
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
jest.mock('src/viem/saga', () => ({
  sendPreparedTransactions: jest.fn(),
}))
jest.mock('src/viem', () => ({
  publicClient: { celo: { waitForTransactionReceipt: jest.fn() } },
}))

const { captureBusinessError } = jest.requireMock('src/sentry/captureBusinessError') as {
  captureBusinessError: jest.Mock
}
const { publicClient } = jest.requireMock('src/viem') as {
  publicClient: { celo: { waitForTransactionReceipt: jest.Mock } }
}

const mockKeychainAccounts = {
  getAccounts: () => [mockAccount],
  isUnlocked: () => true,
  unlock: async () => true,
} as unknown as KeychainAccounts

// redux-saga's delay() resolves through the internal delayP; skip the waits.
const skipDelays = {
  call: ({ fn }: any, next: () => unknown) => (fn.name === 'delayP' ? null : next()),
}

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
  multisig_address: '0xmultisig',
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
  instructions: 'Transfer exactly 200.000',
}

function makeDetail(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: 'off-1',
    order_type: 'offramp',
    status: 'AWAITING_DEPOSIT',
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
    ...overrides,
  }
}

function makeQuote(overrides: Partial<QuoteResponse> = {}): QuoteResponse {
  return {
    quote_id: 'q-1',
    gross_amount_cop: 150_000,
    gross_amount_copm: 150_000,
    fee_percent: 0,
    fee_amount_cop: 0,
    fee_absorbed_by: 'tucop',
    net_amount_to_user_cop: 150_000,
    display_text: '',
    remaining_daily_cop: 850_000,
    remaining_monthly_cop: 2_850_000,
    expires_at: new Date(Date.now() + 300_000).toISOString(),
    ...overrides,
  }
}

const savedProfile: SavedPayoutProfile = {
  method: 'bre_b_key',
  bre_b_key: '@ana',
  bank_code: null,
  bank_account_type: null,
  bank_account_number: null,
  full_name: 'Ana Perez',
  cedula: '1017123456',
  email: 'ana@example.com',
  lastUsedAt: 1,
}

// Deep copy: the reducer returns a frozen state, and tests mutate it.
function baseSliceState(): State {
  return JSON.parse(JSON.stringify(reducer(undefined, { type: 'init' })))
}

function rootState(mutate: (s: State) => void = () => undefined) {
  const base = createMockStore({}).getState()
  const tucopramp = baseSliceState()
  mutate(tucopramp)
  return { ...base, web3: { ...base.web3, account: mockAccount }, tucopramp }
}

function rampError(code: string, httpStatus = 400, envelope: Record<string, unknown> = {}) {
  return new TucopRampError({
    httpStatus,
    code,
    message: code,
    envelope: { code, ...envelope },
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(getKeychainAccounts as jest.Mock).mockResolvedValue(mockKeychainAccounts)
})

describe('offrampReset', () => {
  it('keeps saved profiles, the pending key and an open order with its deposit tx', () => {
    let state = baseSliceState()
    state.offramp.savedPayoutProfiles = [savedProfile]
    state.offramp.pendingIdempotencyKey = 'key-1'
    state.offramp.pendingRequestFingerprint = 'fp-1'
    state.offramp.currentOrder = offrampOrder
    state.offramp.status = 'awaiting-deposit'
    state = reducer(state, offrampDepositBroadcast({ txHash: '0xhash' }))
    state = reducer(state, offrampError({ code: 'internal_error' }))

    const next = reducer(state, offrampReset())

    expect(next.offramp.status).toBe('idle')
    expect(next.offramp.errorCode).toBeNull()
    expect(next.offramp.savedPayoutProfiles).toEqual([savedProfile])
    expect(next.offramp.pendingIdempotencyKey).toBe('key-1')
    expect(next.offramp.pendingRequestFingerprint).toBe('fp-1')
    expect(next.offramp.currentOrder).toEqual(offrampOrder)
    expect(next.offramp.depositTxHash).toBe('0xhash')
    expect(next.offramp.depositTxStatus).toBe('submitted')
  })

  it.each<OfframpFlowStatus>(['completed', 'cancelled', 'expired', 'refunded'])(
    'drops the order once it is %s, but still keeps the saved profiles',
    (status) => {
      const state = baseSliceState()
      state.offramp.savedPayoutProfiles = [savedProfile]
      state.offramp.currentOrder = offrampOrder
      state.offramp.depositTxHash = '0xhash'
      state.offramp.status = status

      const next = reducer(state, offrampReset())

      expect(next.offramp.currentOrder).toBeNull()
      expect(next.offramp.depositTxHash).toBeNull()
      expect(next.offramp.savedPayoutProfiles).toEqual([savedProfile])
    }
  )
})

describe('offrampRetryAfterError', () => {
  it('goes back to the confirm step after a failed create (same quote, same key)', () => {
    const state = baseSliceState()
    state.offramp.lastQuote = makeQuote()
    state.offramp.pendingIdempotencyKey = 'key-1'
    state.offramp.status = 'error'
    state.offramp.errorCode = 'http_504'

    const next = reducer(state, offrampRetryAfterError())

    expect(next.offramp.status).toBe('quote-ready')
    expect(next.offramp.errorCode).toBeNull()
    expect(next.offramp.pendingIdempotencyKey).toBe('key-1')
  })

  it('goes back to the form for any other error', () => {
    const state = baseSliceState()
    state.offramp.status = 'error'
    state.offramp.errorCode = 'amount_limit_exceeded'

    expect(reducer(state, offrampRetryAfterError()).offramp.status).toBe('idle')
  })
})

describe('offrampActiveResumed / offrampNoActiveFound', () => {
  it('resumes PROCESSING without a local order and without the cancel-only flag', () => {
    const next = reducer(
      baseSliceState(),
      offrampActiveResumed({
        detail: makeDetail({ status: 'PROCESSING' }),
        currentOrder: null,
        status: 'processing',
      })
    )
    expect(next.offramp.status).toBe('processing')
    expect(next.offramp.activeOrderId).toBe('off-1')
    expect(next.offramp.activeOrderMissingMultisig).toBe(false)
  })

  it('flags the cancel-only view for AWAITING_DEPOSIT without the multisig', () => {
    const next = reducer(
      baseSliceState(),
      offrampActiveResumed({ detail: makeDetail(), currentOrder: null, status: 'awaiting-deposit' })
    )
    expect(next.offramp.activeOrderMissingMultisig).toBe(true)
  })

  it('drops a kept local order when the server has no open order anymore', () => {
    const state = baseSliceState()
    state.offramp.currentOrder = offrampOrder
    state.offramp.depositTxHash = '0xhash'
    const next = reducer(state, offrampNoActiveFound({ lastPayout: null }))
    expect(next.offramp.currentOrder).toBeNull()
    expect(next.offramp.depositTxHash).toBeNull()
  })

  it('closes a sale that ended while away, so its notice goes away', () => {
    const state = baseSliceState()
    state.offramp.currentOrder = offrampOrder
    state.offramp.status = 'processing'
    const next = reducer(state, offrampNoActiveFound({ lastPayout: null }))
    expect(next.offramp.status).toBe('idle')
  })

  it('leaves a sale that is not open as it is', () => {
    const state = baseSliceState()
    state.offramp.status = 'quote-ready'
    expect(reducer(state, offrampNoActiveFound({ lastPayout: null })).offramp.status).toBe(
      'quote-ready'
    )
  })
})

describe('onrampNoActiveFound', () => {
  it('closes a purchase in review that ended while away, so its notice goes away', () => {
    const state = baseSliceState()
    state.onramp.currentOrder = onrampOrder
    state.onramp.status = 'awaiting-review'
    const next = reducer(state, onrampNoActiveFound())
    expect(next.onramp.status).toBe('idle')
    expect(next.onramp.currentOrder).toBeNull()
  })

  it('leaves a purchase that is not open as it is', () => {
    const state = baseSliceState()
    state.onramp.status = 'quote-ready'
    expect(reducer(state, onrampNoActiveFound()).onramp.status).toBe('quote-ready')
  })
})

describe('active check failure', () => {
  it('resumes a kept off-ramp order with a sent deposit when the server check fails', () => {
    const state = baseSliceState()
    state.offramp.currentOrder = offrampOrder
    state.offramp.depositTxHash = '0xhash'
    state.offramp.depositTxStatus = 'submitted'
    const next = reducer(state, offrampActiveCheckFailed())
    expect(next.offramp.status).toBe('awaiting-deposit')
  })

  it('does not resume (and so never auto-sends to) an unconfirmed order without a deposit', () => {
    const state = baseSliceState()
    state.offramp.currentOrder = offrampOrder
    expect(reducer(state, offrampActiveCheckFailed()).offramp.status).toBe('idle')
  })
})

describe('onrampReset', () => {
  it('keeps the pending key and an open order', () => {
    const state = baseSliceState()
    state.onramp.pendingIdempotencyKey = 'key-on'
    state.onramp.currentOrder = onrampOrder
    state.onramp.status = 'awaiting-review'

    const next = reducer(state, onrampReset())

    expect(next.onramp.status).toBe('idle')
    expect(next.onramp.pendingIdempotencyKey).toBe('key-on')
    expect(next.onramp.currentOrder).toEqual(onrampOrder)
  })

  it.each<OnrampFlowStatus>(['completed', 'rejected', 'cancelled', 'expired'])(
    'drops the order once it is %s',
    (status) => {
      const state = baseSliceState()
      state.onramp.currentOrder = onrampOrder
      state.onramp.status = status
      expect(reducer(state, onrampReset()).onramp.currentOrder).toBeNull()
    }
  )
})

describe('orderRequestFingerprint', () => {
  const body: OfframpOrderCreateBody = {
    gross_amount_cop: 150_000,
    cedula: '1017123456',
    full_name: 'Ana Perez',
    email: 'ana@example.com',
    payout_method: 'bre_b_key',
    bre_b_key: '@ana',
    consent_accepted: true,
    destination: { ownership: 'own' },
  }

  it('ignores key order', () => {
    const { gross_amount_cop, ...rest } = body
    expect(orderRequestFingerprint({ ...rest, gross_amount_cop })).toBe(
      orderRequestFingerprint(body)
    )
  })

  it('changes when the request changes', () => {
    expect(orderRequestFingerprint({ ...body, gross_amount_cop: 160_000 })).not.toBe(
      orderRequestFingerprint(body)
    )
  })

  it('changes when the receiving account changes owner', () => {
    const thirdParty: OfframpOrderCreateBody = {
      ...body,
      destination: {
        ownership: 'third_party',
        holder: {
          full_name: 'Rosa Gomez',
          document_type: 'CC',
          document_number: '52123456',
          reason: 'es mi mama',
        },
      },
    }
    expect(orderRequestFingerprint(thirdParty)).not.toBe(orderRequestFingerprint(body))
    // The holder is not kept in clear inside the fingerprint.
    expect(orderRequestFingerprint(thirdParty)).not.toContain('Rosa')
  })
})

describe('submitOfframpOrderSaga idempotency', () => {
  const body: OfframpOrderCreateBody = {
    gross_amount_cop: 150_000,
    cedula: '1017123456',
    full_name: 'Ana Perez',
    email: 'ana@example.com',
    payout_method: 'bre_b_key',
    bre_b_key: '@ana',
    consent_accepted: true,
    destination: { ownership: 'own' },
  }

  async function submittedKey(state: ReturnType<typeof rootState>) {
    const { effects } = await expectSaga(submitOfframpOrderSaga, {
      type: 'x',
      payload: { body },
    })
      .withState(state)
      .provide([[matchers.call.fn(api.createOfframpOrder), offrampOrder]])
      .run()
    const createCall = (effects.call ?? []).find(
      (e: any) => e.payload.fn === api.createOfframpOrder
    )
    return createCall?.payload.args[2]
  }

  it('reuses the pending key for a retry of the same request', async () => {
    const state = rootState((s) => {
      s.offramp.pendingIdempotencyKey = 'key-1'
      s.offramp.pendingRequestFingerprint = orderRequestFingerprint(body)
    })
    expect(await submittedKey(state)).toBe('key-1')
  })

  it('uses a new key once the user changed the request', async () => {
    const state = rootState((s) => {
      s.offramp.pendingIdempotencyKey = 'key-1'
      s.offramp.pendingRequestFingerprint = orderRequestFingerprint({
        ...body,
        gross_amount_cop: 999_000,
      })
    })
    const key = await submittedKey(state)
    expect(key).not.toBe('key-1')
    expect(key).toMatch(/^[0-9a-f]{8}-/)
  })

  it('on idempotency_key_reuse drops the key and resumes the order an earlier attempt created', async () => {
    const detail = makeDetail()
    await expectSaga(submitOfframpOrderSaga, { type: 'x', payload: { body } })
      .withReducer(
        (state: any, action: any) => ({ ...state, tucopramp: reducer(state.tucopramp, action) }),
        rootState((st) => (st.offramp.pendingIdempotencyKey = 'key-1'))
      )
      .provide([
        [matchers.call.fn(api.createOfframpOrder), throwError(rampError('idempotency_key_reuse'))],
        [
          matchers.call.fn(api.listOrders),
          { orders: [{ ...detail, order_type: 'offramp' }], next_cursor: null },
        ],
        [matchers.call.fn(api.getOrder), detail],
      ])
      .put(offrampPendingIdempotencyKeyCleared())
      .put.actionType(offrampActiveResumed.type)
      .not.put.actionType(offrampError.type)
      .run()
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('shows person_limit_exceeded as a refusal, keeps the key and reports nothing', async () => {
    const { storeState } = await expectSaga(submitOfframpOrderSaga, {
      type: 'x',
      payload: { body },
    })
      .withReducer(
        (state: any, action: any) => ({ ...state, tucopramp: reducer(state.tucopramp, action) }),
        rootState((st) => {
          st.offramp.pendingIdempotencyKey = 'key-1'
          st.offramp.pendingRequestFingerprint = orderRequestFingerprint(body)
        })
      )
      .provide([
        [
          matchers.call.fn(api.createOfframpOrder),
          throwError(rampError('person_limit_exceeded', 409)),
        ],
      ])
      .put.like({ action: { type: offrampError.type, payload: { code: 'person_limit_exceeded' } } })
      .run()
    expect(storeState.tucopramp.offramp.errorCode).toBe('person_limit_exceeded')
    expect(storeState.tucopramp.offramp.pendingIdempotencyKey).toBe('key-1')
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('shows person_limit_exceeded on a purchase the same way', async () => {
    const onrampBody = {
      gross_amount_cop: 150_000,
      cedula: '1017123456',
      full_name: 'Ana Perez',
      email: 'ana@example.com',
      consent_accepted: true,
    } as any
    const { storeState } = await expectSaga(submitOnrampOrderSaga, {
      type: 'x',
      payload: { body: onrampBody },
    })
      .withReducer(
        (state: any, action: any) => ({ ...state, tucopramp: reducer(state.tucopramp, action) }),
        rootState()
      )
      .provide([
        [
          matchers.call.fn(api.createOnrampOrder),
          throwError(rampError('person_limit_exceeded', 409)),
        ],
      ])
      .put.like({ action: { type: onrampError.type, payload: { code: 'person_limit_exceeded' } } })
      .run()
    expect(storeState.tucopramp.onramp.errorCode).toBe('person_limit_exceeded')
    expect(storeState.tucopramp.onramp.pendingIdempotencyKey).toBeTruthy()
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('carries the remaining limits of an amount_limit_exceeded error', async () => {
    await expectSaga(submitOfframpOrderSaga, { type: 'x', payload: { body } })
      .withState(rootState())
      .provide([
        [
          matchers.call.fn(api.createOfframpOrder),
          throwError(
            rampError('amount_limit_exceeded', 409, {
              details: { remaining_daily_cop: 50_000, remaining_monthly_cop: 1_200_000 },
            })
          ),
        ],
      ])
      .put(
        offrampError({
          code: 'amount_limit_exceeded',
          retryAfterSeconds: null,
          request_id: null,
          remainingDailyCop: 50_000,
          remainingMonthlyCop: 1_200_000,
        })
      )
      .run()
  })
})

describe('checkActiveOfframpOrderSaga', () => {
  it('resumes a PROCESSING order without a local copy from the server detail', async () => {
    const detail = makeDetail({ status: 'PROCESSING' })
    await expectSaga(checkActiveOfframpOrderSaga)
      .withState(rootState())
      .provide([
        [
          matchers.call.fn(api.listOrders),
          { orders: [{ ...detail, order_type: 'offramp' }], next_cursor: null },
        ],
        [matchers.call.fn(api.getOrder), detail],
      ])
      .put(offrampActiveResumed({ detail, currentOrder: null, status: 'processing' }))
      .run()
  })

  it('reattaches the kept local order (multisig + tx hash) when it is the open one', async () => {
    const detail = makeDetail()
    await expectSaga(checkActiveOfframpOrderSaga)
      .withState(rootState((s) => (s.offramp.currentOrder = offrampOrder)))
      .provide([
        [
          matchers.call.fn(api.listOrders),
          { orders: [{ ...detail, order_type: 'offramp' }], next_cursor: null },
        ],
        [matchers.call.fn(api.getOrder), detail],
      ])
      .put(offrampActiveResumed({ detail, currentOrder: offrampOrder, status: 'awaiting-deposit' }))
      .run()
  })
})

describe('checkActiveOfframpOrderSaga after an app kill mid-deposit', () => {
  it('treats the order as submitted when its deposit is in the sent-tx log', async () => {
    const detail = makeDetail()
    const state = {
      ...rootState(),
      sentTransactionLog: {
        byFlow: {
          'offramp-deposit-off-1': [
            {
              flowId: 'offramp-deposit-off-1',
              index: 0,
              nonce: 4,
              hash: '0xsent',
              status: 'pending' as const,
            },
          ],
        },
      },
    }
    const { storeState } = await expectSaga(checkActiveOfframpOrderSaga)
      .withReducer(
        (st: any, action: any) => ({ ...st, tucopramp: reducer(st.tucopramp, action) }),
        state
      )
      .provide([
        [
          matchers.call.fn(api.listOrders),
          { orders: [{ ...detail, order_type: 'offramp' }], next_cursor: null },
        ],
        [matchers.call.fn(api.getOrder), detail],
      ])
      .put(
        offrampActiveResumed({
          detail,
          currentOrder: null,
          status: 'awaiting-deposit',
          sentDepositTxHash: '0xsent',
        })
      )
      .run()
    expect(storeState.tucopramp.offramp).toMatchObject({
      status: 'awaiting-deposit',
      depositTxHash: '0xsent',
      depositTxStatus: 'submitted',
    })
  })

  it('keeps a sale whose Pesos already left when the server does not list it yet', async () => {
    const { storeState } = await expectSaga(checkActiveOfframpOrderSaga)
      .withReducer(
        (st: any, action: any) => ({ ...st, tucopramp: reducer(st.tucopramp, action) }),
        rootState((s) => {
          s.offramp.currentOrder = offrampOrder
          s.offramp.status = 'awaiting-deposit'
          s.offramp.depositTxHash = '0xsent'
          s.offramp.depositTxStatus = 'submitted'
        })
      )
      .provide([[matchers.call.fn(api.listOrders), { orders: [], next_cursor: null }]])
      .not.put(offrampNoActiveFound({ lastPayout: null }))
      .put(offrampActiveCheckFailed())
      .run()
    expect(storeState.tucopramp.offramp).toMatchObject({
      status: 'awaiting-deposit',
      depositTxHash: '0xsent',
    })
    expect(storeState.tucopramp.offramp.currentOrder).not.toBeNull()
  })

  it('drops a sale whose Pesos left once the server lists it as finished', async () => {
    const { storeState } = await expectSaga(checkActiveOfframpOrderSaga)
      .withReducer(
        (st: any, action: any) => ({ ...st, tucopramp: reducer(st.tucopramp, action) }),
        rootState((s) => {
          s.offramp.currentOrder = offrampOrder
          s.offramp.status = 'processing'
          s.offramp.depositTxHash = '0xsent'
          s.offramp.depositTxStatus = 'submitted'
        })
      )
      .provide([
        [
          matchers.call.fn(api.listOrders),
          {
            orders: [{ ...makeDetail({ id: offrampOrder.order_id, status: 'COMPLETED' }) }],
            next_cursor: null,
          },
        ],
        [
          matchers.call.fn(api.getOrder),
          makeDetail({ id: offrampOrder.order_id, status: 'COMPLETED' }),
        ],
      ])
      .put.like({ action: { type: offrampNoActiveFound.type } })
      .run()
    expect(storeState.tucopramp.offramp.status).toBe('idle')
    expect(storeState.tucopramp.offramp.currentOrder).toBeNull()
  })

  it('closes a finished sale when the server has no open order and nothing was sent', async () => {
    const { storeState } = await expectSaga(checkActiveOfframpOrderSaga)
      .withReducer(
        (st: any, action: any) => ({ ...st, tucopramp: reducer(st.tucopramp, action) }),
        rootState((s) => {
          s.offramp.status = 'processing'
        })
      )
      .provide([[matchers.call.fn(api.listOrders), { orders: [], next_cursor: null }]])
      .put(offrampNoActiveFound({ lastPayout: null }))
      .run()
    expect(storeState.tucopramp.offramp.status).toBe('idle')
  })

  it('drops the pending idempotency key when the server has no open order', async () => {
    const { storeState } = await expectSaga(checkActiveOfframpOrderSaga)
      .withReducer(
        (st: any, action: any) => ({ ...st, tucopramp: reducer(st.tucopramp, action) }),
        rootState((s) => {
          s.offramp.pendingIdempotencyKey = 'key-old'
          s.offramp.pendingRequestFingerprint = 'fp'
        })
      )
      .provide([[matchers.call.fn(api.listOrders), { orders: [], next_cursor: null }]])
      .put(offrampNoActiveFound({ lastPayout: null }))
      .run()
    expect(storeState.tucopramp.offramp.pendingIdempotencyKey).toBeNull()
    expect(storeState.tucopramp.offramp.pendingRequestFingerprint).toBeNull()
  })
})

describe('offrampActiveResumed with a sent deposit', () => {
  it('marks a kept local order whose send reported a failure as submitted', () => {
    const state = baseSliceState()
    state.offramp.currentOrder = offrampOrder
    state.offramp.depositTxStatus = 'failed'
    state.offramp.depositTxErrorCode = 'broadcast_failed'
    const next = reducer(
      state,
      offrampActiveResumed({
        detail: makeDetail(),
        currentOrder: offrampOrder,
        status: 'awaiting-deposit',
        sentDepositTxHash: '0xsent',
      })
    )
    expect(next.offramp).toMatchObject({
      depositTxStatus: 'submitted',
      depositTxHash: '0xsent',
      depositTxErrorCode: null,
    })
  })
})

describe('offrampActiveResumed with a local order missing its address', () => {
  it('drops the local order and shows the open order as missing its address', () => {
    const withoutMultisig = { ...offrampOrder, multisig_address: undefined }
    const state = baseSliceState()
    state.offramp.currentOrder = withoutMultisig
    const next = reducer(
      state,
      offrampActiveResumed({
        detail: makeDetail(),
        currentOrder: withoutMultisig,
        status: 'awaiting-deposit',
      })
    )
    expect(next.offramp.currentOrder).toBeNull()
    expect(next.offramp.activeOrderMissingMultisig).toBe(true)
  })

  it('keeps a local order past the deposit even without the address', () => {
    const withoutMultisig = { ...offrampOrder, multisig_address: undefined }
    const next = reducer(
      baseSliceState(),
      offrampActiveResumed({
        detail: makeDetail({ status: 'PROCESSING' }),
        currentOrder: withoutMultisig,
        status: 'processing',
      })
    )
    expect(next.offramp.currentOrder).toEqual(withoutMultisig)
    expect(next.offramp.activeOrderMissingMultisig).toBe(false)
  })
})

describe('cancelOfframpOrderSaga refused with deposit_in_flight', () => {
  const txHash = '0x' + 'ab'.repeat(32)

  it('shows the order as on its way, keeps polling and reports nothing', async () => {
    await expectSaga(cancelOfframpOrderSaga, {
      type: 'x',
      payload: { orderId: 'off-1', idempotencyKey: 'cancel-1' },
    })
      .withState(rootState())
      .provide([
        [
          matchers.call.fn(api.cancelOrder),
          throwError(rampError('deposit_in_flight', 409, { details: { tx_hash: txHash } })),
        ],
      ])
      .put(offrampCancelling())
      .put(offrampCancelRefusedInFlight({ txHash }))
      .put(pollOfframpOrder({ orderId: 'off-1' }))
      .not.put.actionType(offrampError.type)
      .run()
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('ignores a tx_hash that is not a transaction hash', async () => {
    await expectSaga(cancelOfframpOrderSaga, {
      type: 'x',
      payload: { orderId: 'off-1', idempotencyKey: 'cancel-2' },
    })
      .withState(rootState())
      .provide([
        [
          matchers.call.fn(api.cancelOrder),
          throwError(rampError('deposit_in_flight', 409, { details: { tx_hash: 'nope' } })),
        ],
      ])
      .put(offrampCancelRefusedInFlight({ txHash: null }))
      .run()
  })

  it('marks the deposit as sent so it is never sent a second time', () => {
    const before = baseSliceState()
    before.offramp.status = 'cancelling'
    before.offramp.currentOrder = offrampOrder
    before.offramp.depositTxStatus = 'idle'
    const after = reducer(before, offrampCancelRefusedInFlight({ txHash }))
    expect(after.offramp.status).toBe('awaiting-deposit')
    expect(after.offramp.depositTxStatus).toBe('submitted')
    expect(after.offramp.depositTxHash).toBe(txHash)
    expect(after.offramp.errorCode).toBe('deposit_in_flight')
  })
})

describe('pollDelayMs', () => {
  // Polling is a safety net behind the backend's p2p_order.updated webhook:
  // Ramp asked for 2 to 5 minutes, never the old 15-second cadence.
  it('starts at 2 min and backs off to a 5 min cap', () => {
    expect(pollDelayMs(0, false)).toBe(2 * 60_000)
    expect(pollDelayMs(3 * 60_000, false)).toBe(2 * 60_000)
    expect(pollDelayMs(15 * 60_000, false)).toBe(5 * 60_000)
    expect(pollDelayMs(2 * 60 * 60_000, false)).toBe(5 * 60_000)
  })

  it('never polls faster than 2 min once the operator has the order', () => {
    expect(pollDelayMs(0, true)).toBe(2 * 60_000)
  })
})

describe('pollOfframpOrderSaga', () => {
  it('stops without writing when the order is no longer tracked (screen reset)', async () => {
    await expectSaga(pollOfframpOrderSaga, { type: 'x', payload: { orderId: 'off-1' } })
      .withState(rootState())
      .provide([[matchers.call.fn(api.getOrder), makeDetail({ status: 'PROCESSING' })]])
      .not.put.actionType(offrampAdvance.type)
      .run()
  })

  it('does not overwrite a cancel in flight with a stale AWAITING_DEPOSIT', async () => {
    let calls = 0
    await expectSaga(pollOfframpOrderSaga, { type: 'x', payload: { orderId: 'off-1' } })
      .withState(
        rootState((s) => {
          s.offramp.currentOrder = offrampOrder
          s.offramp.status = 'cancelling'
        })
      )
      .provide([
        skipDelays,
        {
          call: ({ fn }: any, next: any) =>
            fn === api.getOrder
              ? makeDetail({ status: calls++ === 0 ? 'AWAITING_DEPOSIT' : 'CANCELLED' })
              : next(),
        },
      ])
      .not.put(offrampAdvance({ status: 'awaiting-deposit' }))
      .put(offrampAdvance({ status: 'cancelled' }))
      .run()
  })

  it('moves to poll-timeout after 24 h of backoff instead of spinning forever', async () => {
    const result = await expectSaga(pollOfframpOrderSaga, {
      type: 'x',
      payload: { orderId: 'off-1' },
    })
      .withState(rootState((s) => (s.offramp.currentOrder = offrampOrder)))
      .provide([[matchers.call.fn(api.getOrder), makeDetail({ status: 'PROCESSING' })], skipDelays])
      .put(offrampPollTimedOut())
      .run()
    const getOrderCalls = (result.effects.call ?? []).filter(
      (e: any) => e.payload.fn === api.getOrder
    )
    // 15 s / 30 s / 60 s ramp, then every 5 min for the rest of the 24 h.
    expect(getOrderCalls.length).toBeGreaterThan(250)
    expect(getOrderCalls.length).toBeLessThan(POLL_GIVE_UP_AFTER_MS / 30_000)
  })
})

describe('pollOnrampOrderSaga', () => {
  it('treats REJECTED as final', async () => {
    await expectSaga(pollOnrampOrderSaga, { type: 'x', payload: { orderId: 'on-1' } })
      .withState(
        rootState((s) => {
          s.onramp.currentOrder = onrampOrder
          s.onramp.status = 'awaiting-review'
          s.onramp.proofUploaded = true
        })
      )
      .provide([
        [matchers.call.fn(api.getOrder), makeDetail({ id: 'on-1', status: 'REJECTED' })],
        skipDelays,
      ])
      .put(onrampAdvance({ status: 'rejected' }))
      .run()
  })

  it('ignores a stale AWAITING_PROOF while the upload is in flight', async () => {
    const statuses = ['AWAITING_PROOF', 'AWAITING_REVIEW', 'COMPLETED']
    await expectSaga(pollOnrampOrderSaga, { type: 'x', payload: { orderId: 'on-1' } })
      .withState(
        rootState((s) => {
          s.onramp.currentOrder = onrampOrder
          s.onramp.status = 'uploading-proof'
        })
      )
      .provide([
        skipDelays,
        {
          call: ({ fn }: any, next: any) =>
            fn === api.getOrder
              ? makeDetail({ id: 'on-1', status: statuses.shift() ?? 'COMPLETED' })
              : next(),
        },
      ])
      .not.put(onrampAdvance({ status: 'awaiting-proof-upload' }))
      .put(onrampAdvance({ status: 'awaiting-review' }))
      .put(onrampAdvance({ status: 'completed' }))
      .run()
  })

  it('flags a rejection when a restarted poll sees AWAITING_PROOF after the upload', async () => {
    const statuses = ['AWAITING_PROOF', 'CANCELLED']
    await expectSaga(pollOnrampOrderSaga, { type: 'x', payload: { orderId: 'on-1' } })
      .withState(
        rootState((s) => {
          s.onramp.currentOrder = onrampOrder
          s.onramp.status = 'awaiting-review'
          s.onramp.proofUploaded = true
        })
      )
      .provide([
        skipDelays,
        {
          call: ({ fn }: any, next: any) =>
            fn === api.getOrder
              ? makeDetail({ id: 'on-1', status: statuses.shift() ?? 'CANCELLED' })
              : next(),
        },
      ])
      .put(
        onrampProofRejectedForRetry({ expiresAt: makeDetail().expires_at, rejectedReason: null })
      )
      .run()
  })

  it('flags a retry from rejected_reason on AWAITING_PROOF without seeing the review', async () => {
    const statuses = ['AWAITING_PROOF', 'CANCELLED']
    await expectSaga(pollOnrampOrderSaga, { type: 'x', payload: { orderId: 'on-1' } })
      .withState(
        rootState((s) => {
          s.onramp.currentOrder = onrampOrder
          s.onramp.status = 'awaiting-proof-upload'
        })
      )
      .provide([
        skipDelays,
        {
          call: ({ fn }: any, next: any) =>
            fn === api.getOrder
              ? makeDetail({
                  id: 'on-1',
                  status: statuses.shift() ?? 'CANCELLED',
                  rejected_reason: 'Receipt is blurry',
                })
              : next(),
        },
      ])
      .put(
        onrampProofRejectedForRetry({
          expiresAt: makeDetail().expires_at,
          rejectedReason: 'Receipt is blurry',
        })
      )
      .run()
  })

  it('does not flag a fresh order without rejected_reason', async () => {
    const statuses = ['AWAITING_PROOF', 'CANCELLED']
    await expectSaga(pollOnrampOrderSaga, { type: 'x', payload: { orderId: 'on-1' } })
      .withState(
        rootState((s) => {
          s.onramp.currentOrder = onrampOrder
          s.onramp.status = 'awaiting-proof-upload'
        })
      )
      .provide([
        skipDelays,
        {
          call: ({ fn }: any, next: any) =>
            fn === api.getOrder
              ? makeDetail({ id: 'on-1', status: statuses.shift() ?? 'CANCELLED' })
              : next(),
        },
      ])
      .not.put.actionType(onrampProofRejectedForRetry.type)
      .run()
  })
})

describe('checkActiveOnrampOrderSaga', () => {
  it('rebuilds an AWAITING_PROOF order with the receiving account and exact amount', async () => {
    const detail = makeDetail({
      id: 'on-9',
      order_type: 'onramp',
      status: 'AWAITING_PROOF',
      gross_amount_cop: 250_000,
    })
    const account = { kind: 'bre_b_key' as const, bre_b_key: '@tucop', display_name: 'TuCOP' }
    await expectSaga(checkActiveOnrampOrderSaga)
      .withState(rootState((s) => (s.receivingAccount = account)))
      .provide([
        [
          matchers.call.fn(api.listOrders),
          { orders: [{ ...detail, order_type: 'onramp' }], next_cursor: null },
        ],
        [matchers.call.fn(api.getOrder), detail],
      ])
      .put(
        onrampActiveResumed({
          currentOrder: {
            order_id: 'on-9',
            status: 'AWAITING_PROOF',
            auth_mode: 'wallet' as const,
            external_reference: null,
            gross_amount_copm: detail.gross_amount_copm,
            fee_percent: 0,
            fee_amount_cop: 0,
            fee_absorbed_by: 'tucop' as const,
            net_amount_to_user_cop: detail.net_amount_to_user_cop,
            receiving_account: account,
            gross_amount_cop: 250_000,
            expires_at: detail.expires_at,
            proof_upload_required: true,
            instructions: '',
          },
          status: 'awaiting-proof-upload',
          rejectedReason: null,
        })
      )
      .run()
  })

  it('resumes a retry after a restart from rejected_reason on AWAITING_PROOF', async () => {
    const detail = makeDetail({
      id: 'on-6',
      order_type: 'onramp',
      status: 'AWAITING_PROOF',
      rejected_reason: 'Receipt is blurry',
    })
    const { effects } = await expectSaga(checkActiveOnrampOrderSaga)
      .withState(rootState())
      .provide([
        [
          matchers.call.fn(api.listOrders),
          { orders: [{ ...detail, order_type: 'onramp' }], next_cursor: null },
        ],
        [matchers.call.fn(api.getOrder), detail],
        [matchers.call.fn(api.getReceivingAccount), throwError(new Error('down'))],
      ])
      .run()
    const resumed = (effects.put ?? []).find(
      (e: any) => e.payload.action.type === onrampActiveResumed.type
    )
    expect(resumed?.payload.action.payload).toMatchObject({
      status: 'awaiting-proof-upload',
      rejectedReason: 'Receipt is blurry',
    })
    const next = reducer(baseSliceState(), resumed!.payload.action)
    expect(next.onramp.proofRejectedForRetry).toBe(true)
    expect(next.onramp.proofRejectedReason).toBe('Receipt is blurry')
  })

  it('leaves the receiving account out when it cannot be loaded, never an empty key', async () => {
    const detail = makeDetail({ id: 'on-8', order_type: 'onramp', status: 'AWAITING_PROOF' })
    const { effects } = await expectSaga(checkActiveOnrampOrderSaga)
      .withState(rootState())
      .provide([
        [
          matchers.call.fn(api.listOrders),
          { orders: [{ ...detail, order_type: 'onramp' }], next_cursor: null },
        ],
        [matchers.call.fn(api.getOrder), detail],
        [matchers.call.fn(api.getReceivingAccount), throwError(new Error('down'))],
      ])
      .run()
    const resumed = (effects.put ?? []).find(
      (e: any) => e.payload.action.type === onrampActiveResumed.type
    )
    expect(resumed?.payload.action.payload.currentOrder).not.toHaveProperty('receiving_account')
  })

  it('loads the requested order, never the other open order kept on the device', async () => {
    const other = makeDetail({ id: 'on-2', order_type: 'onramp', status: 'AWAITING_PROOF' })
    const account = { kind: 'bre_b_key' as const, bre_b_key: '@tucop', display_name: 'TuCOP' }
    const { effects } = await expectSaga(checkActiveOnrampOrderSaga, {
      type: 'tucopramp/checkActiveOnrampOrder',
      payload: { orderId: 'on-2' },
    })
      .withState(
        rootState((s) => {
          s.receivingAccount = account
          s.onramp.currentOrder = { ...onrampOrder, order_id: 'on-1' }
          s.onramp.status = 'awaiting-proof-upload'
        })
      )
      .provide([
        [
          matchers.call.fn(api.getOrder),
          dynamic(({ args }) => {
            if (args[1] !== 'on-2') throw new Error('wrong order')
            return other
          }),
        ],
        [matchers.call.fn(api.listOrders), throwError(new Error('must not list'))],
      ])
      .run()
    const resumed = (effects.put ?? []).find(
      (e: any) => e.payload.action.type === onrampActiveResumed.type
    )
    expect(resumed?.payload.action.payload.currentOrder).toMatchObject({
      order_id: 'on-2',
      gross_amount_cop: other.gross_amount_cop,
    })
  })

  it('closes a purchase in review that completed while away', async () => {
    const { storeState } = await expectSaga(checkActiveOnrampOrderSaga)
      .withReducer(
        (st: any, action: any) => ({ ...st, tucopramp: reducer(st.tucopramp, action) }),
        rootState((s) => {
          s.onramp.status = 'awaiting-review'
          s.onramp.currentOrder = onrampOrder
        })
      )
      .provide([
        [
          matchers.call.fn(api.listOrders),
          {
            orders: [{ ...makeDetail({ status: 'COMPLETED' }), order_type: 'onramp' }],
            next_cursor: null,
          },
        ],
      ])
      .put(onrampNoActiveFound())
      .run()
    expect(storeState.tucopramp.onramp.status).toBe('idle')
    expect(storeState.tucopramp.onramp.currentOrder).toBeNull()
  })

  it('reports no open order', async () => {
    await expectSaga(checkActiveOnrampOrderSaga)
      .withState(rootState())
      .provide([
        [
          matchers.call.fn(api.listOrders),
          {
            orders: [{ ...makeDetail({ status: 'COMPLETED' }), order_type: 'onramp' }],
            next_cursor: null,
          },
        ],
      ])
      .put(onrampNoActiveFound())
      .run()
  })
})

describe('late receipt and retry deadline', () => {
  const expired = makeDetail({ id: 'on-7', order_type: 'onramp', status: 'EXPIRED' })
  const file = { uri: 'file://r.jpg', name: 'r.jpg', type: 'image/jpeg' }

  it('resumes the order named from Mis ordenes, even when EXPIRED, without listing', async () => {
    const account = { kind: 'bre_b_key' as const, bre_b_key: '@tucop', display_name: 'TuCOP' }
    const { effects } = await expectSaga(checkActiveOnrampOrderSaga, {
      type: 'tucopramp/checkActiveOnrampOrder',
      payload: { orderId: 'on-7' },
    })
      .withState(rootState((s) => (s.receivingAccount = account)))
      .provide([
        [matchers.call.fn(api.getOrder), expired],
        [matchers.call.fn(api.listOrders), throwError(new Error('must not list'))],
      ])
      .run()
    const resumed = (effects.put ?? []).find(
      (e: any) => e.payload.action.type === onrampActiveResumed.type
    )
    expect(resumed?.payload.action.payload).toMatchObject({
      status: 'expired',
      currentOrder: { order_id: 'on-7', expires_at: expired.expires_at },
    })
  })

  it('maps a 409 past the 7 days to late_proof_window_closed and stays expired', async () => {
    const closed = rampError('proof_not_acceptable_in_state', 409, {
      details: { reason: 'late_proof_window_closed' },
    })
    await expectSaga(uploadOnrampProofSaga, { type: 'x', payload: { orderId: 'on-7', file } })
      .withState(
        rootState((s) => {
          s.onramp.currentOrder = { ...onrampOrder, order_id: 'on-7' }
          s.onramp.status = 'expired'
        })
      )
      .provide([
        [matchers.call.fn(api.uploadProof), throwError(closed)],
        [matchers.call.fn(api.getOrder), expired],
      ])
      .put(onrampProofUploadFailed({ code: 'late_proof_window_closed', status: 'expired' }))
      .run()
  })

  it('turns any 409 of a ramp without late receipts into one clear refusal', async () => {
    const today = rampError('proof_not_acceptable_in_state', 409)
    await expectSaga(uploadOnrampProofSaga, { type: 'x', payload: { orderId: 'on-7', file } })
      .withState(
        rootState((s) => {
          s.onramp.currentOrder = { ...onrampOrder, order_id: 'on-7' }
          s.onramp.status = 'expired'
        })
      )
      .provide([
        [matchers.call.fn(api.uploadProof), throwError(today)],
        [matchers.call.fn(api.getOrder), expired],
      ])
      .put(onrampProofUploadFailed({ code: 'late_proof_not_accepted', status: 'expired' }))
      .run()

    const other = rampError('order_not_cancelable', 409)
    await expectSaga(uploadOnrampProofSaga, { type: 'x', payload: { orderId: 'on-7', file } })
      .withState(
        rootState((s) => {
          s.onramp.currentOrder = { ...onrampOrder, order_id: 'on-7' }
          s.onramp.status = 'expired'
        })
      )
      .provide([[matchers.call.fn(api.uploadProof), throwError(other)]])
      .put(onrampProofUploadFailed({ code: 'late_proof_not_accepted', status: 'expired' }))
      .run()
  })

  it('keeps a failed late upload on the expired step, never the pay step', () => {
    const state = baseSliceState()
    state.onramp.status = 'expired'
    const next = reducer(state, onrampProofUploadFailed({ code: 'proof_picker_failed' }))
    expect(next.onramp.status).toBe('expired')
    expect(next.onramp.proofUploadErrorCode).toBe('proof_picker_failed')
  })

  it('takes the new expires_at of a rejected receipt', () => {
    const state = baseSliceState()
    state.onramp.currentOrder = { ...onrampOrder, expires_at: '2026-12-23T14:00:00Z' }
    const next = reducer(state, onrampProofRejectedForRetry({ expiresAt: '2026-12-23T17:00:00Z' }))
    expect(next.onramp.currentOrder?.expires_at).toBe('2026-12-23T17:00:00Z')
    expect(next.onramp.status).toBe('awaiting-proof-upload')
    expect(next.onramp.proofRejectedForRetry).toBe(true)
  })

  it('keeps the retry through a failed upload and clears it once the receipt is in', () => {
    const state = baseSliceState()
    state.onramp.currentOrder = onrampOrder
    const rejected = reducer(
      state,
      onrampProofRejectedForRetry({ rejectedReason: 'Receipt is blurry' })
    )
    const failed = reducer(
      reducer(rejected, onrampUploadingProof()),
      onrampProofUploadFailed({ code: 'proof_upload_failed' })
    )
    expect(failed.onramp.status).toBe('awaiting-proof-upload')
    expect(failed.onramp.proofRejectedForRetry).toBe(true)
    expect(failed.onramp.proofRejectedReason).toBe('Receipt is blurry')
    const uploaded = reducer(failed, onrampProofUploaded())
    expect(uploaded.onramp.proofRejectedForRetry).toBe(false)
    expect(uploaded.onramp.proofRejectedReason).toBeNull()
  })

  it('drops the retry when the resumed order has no rejected_reason', () => {
    const state = baseSliceState()
    state.onramp.proofRejectedForRetry = true
    state.onramp.proofRejectedReason = 'old'
    const next = reducer(
      state,
      onrampActiveResumed({
        currentOrder: onrampOrder,
        status: 'awaiting-proof-upload',
        rejectedReason: null,
      })
    )
    expect(next.onramp.proofRejectedForRetry).toBe(false)
    expect(next.onramp.proofRejectedReason).toBeNull()
  })
})

describe('uploadOnrampProofSaga', () => {
  it('keeps the order on the upload step with an inline error on failure', async () => {
    await expectSaga(uploadOnrampProofSaga, {
      type: 'x',
      payload: {
        orderId: 'on-1',
        file: { uri: 'file://r.jpg', name: 'r.jpg', type: 'image/jpeg' },
      },
    })
      .withState(rootState((s) => (s.onramp.currentOrder = onrampOrder)))
      .provide([[matchers.call.fn(api.uploadProof), throwError(rampError('proof_too_large'))]])
      .put(onrampProofUploadFailed({ code: 'proof_too_large' }))
      .not.put.actionType(onrampError.type)
      .run()
  })
})

describe('sendOfframpDepositSaga', () => {
  const payload = {
    orderId: 'off-1',
    multisigAddress: '0xmultisig',
    amountCopm: 150_000,
    serializablePreparedTransaction: {} as any,
  }
  const flowId = 'offramp-deposit-off-1'
  const NOW_MS = Date.parse('2026-10-13T12:00:00Z')
  // The server still waits for this deposit.
  const openOrder = [matchers.call.fn(api.getOrder), makeDetail()] as any

  function stateWithLog(records: SentTxRecord[] = []) {
    const state = rootState()
    return { ...state, sentTransactionLog: { byFlow: records.length ? { [flowId]: records } : {} } }
  }
  const withLog = (state: any, action: any) => ({
    ...state,
    tucopramp: reducer(state.tucopramp, action),
    sentTransactionLog: sentTransactionLogReducer(state.sentTransactionLog, action),
  })

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW_MS)
  })

  it('keeps the deposit submitted when only the receipt wait fails', async () => {
    publicClient.celo.waitForTransactionReceipt.mockRejectedValue(new Error('rpc timeout'))
    await expectSaga(sendOfframpDepositSaga, { type: 'x', payload })
      .withState(stateWithLog())
      .provide([openOrder, [matchers.call.fn(sendPreparedTransactions), ['0xhash']]])
      .put(offrampDepositBroadcast({ txHash: '0xhash' }))
      .not.put.actionType(offrampDepositFailed.type)
      // Outcome unknown: the record stays, a retry only waits for 0xhash.
      .not.put.actionType(clearFlow.type)
      .run()
  })

  it('fails as broadcast_failed when the broadcast itself fails', async () => {
    await expectSaga(sendOfframpDepositSaga, { type: 'x', payload })
      .withState(stateWithLog())
      .provide([
        openOrder,
        [matchers.call.fn(sendPreparedTransactions), throwError(new Error('nonce'))],
      ])
      .put(offrampDepositFailed({ code: 'broadcast_failed' }))
      .not.put.actionType(offrampDepositBroadcast.type)
      .run()
  })

  it('follows the transfer instead of failing when the send errored after the broadcast', async () => {
    publicClient.celo.waitForTransactionReceipt.mockResolvedValue({ status: 'success' })
    // sendPreparedTransactions logged the transfer, then threw (mempool poll).
    await expectSaga(sendOfframpDepositSaga, { type: 'x', payload })
      .withReducer(withLog, stateWithLog())
      .provide([
        openOrder,
        [
          matchers.call.fn(sendPreparedTransactions),
          dynamic(function* () {
            yield put(recordSent({ flowId, index: 0, nonce: 4, hash: '0xsent' }))
            throw new Error('mempool poll failed')
          }),
        ],
      ])
      .put(offrampDepositBroadcast({ txHash: '0xsent' }))
      .not.put.actionType(offrampDepositFailed.type)
      .run()
  })

  it('fails as reverted and clears the sent record so "Intentar de nuevo" signs again', async () => {
    publicClient.celo.waitForTransactionReceipt.mockResolvedValue({ status: 'reverted' })
    const { storeState } = await expectSaga(sendOfframpDepositSaga, { type: 'x', payload })
      .withReducer(withLog, stateWithLog())
      .provide([
        openOrder,
        [
          matchers.call.fn(sendPreparedTransactions),
          dynamic(function* () {
            yield put(recordSent({ flowId, index: 0, nonce: 4, hash: '0xhash' }))
            return ['0xhash']
          }),
        ],
      ])
      .put(clearFlow({ flowId }))
      .put(offrampDepositFailed({ code: 'reverted' }))
      .run()
    expect(storeState.sentTransactionLog.byFlow[flowId]).toBeUndefined()
  })

  it('does not send to an order that expired', async () => {
    await expectSaga(sendOfframpDepositSaga, { type: 'x', payload })
      .withState(stateWithLog())
      .provide([
        [matchers.call.fn(api.getOrder), makeDetail({ expires_at: '2026-10-13T11:59:00Z' })],
      ])
      .not.call.fn(sendPreparedTransactions)
      .put(offrampDepositFailed({ code: 'order_not_open' }))
      .put(offrampAdvance({ status: 'expired' }))
      .run()
  })

  it('does not send to an order the server no longer waits on', async () => {
    await expectSaga(sendOfframpDepositSaga, { type: 'x', payload })
      .withState(stateWithLog())
      .provide([[matchers.call.fn(api.getOrder), makeDetail({ status: 'CANCELLED' })]])
      .not.call.fn(sendPreparedTransactions)
      .put(offrampDepositFailed({ code: 'order_not_open' }))
      .put(offrampAdvance({ status: 'cancelled' }))
      .run()
  })

  it('does not send when the order cannot be checked', async () => {
    await expectSaga(sendOfframpDepositSaga, { type: 'x', payload })
      .withState(stateWithLog())
      .provide([[matchers.call.fn(api.getOrder), throwError(rampError('upstream_error', 502))]])
      .not.call.fn(sendPreparedTransactions)
      .put(offrampDepositFailed({ code: 'order_check_failed' }))
      .run()
  })

  it('only waits for a deposit already sent for the order, without re-checking it', async () => {
    publicClient.celo.waitForTransactionReceipt.mockResolvedValue({ status: 'success' })
    await expectSaga(sendOfframpDepositSaga, { type: 'x', payload })
      .withState(stateWithLog([{ flowId, index: 0, nonce: 4, hash: '0xsent', status: 'pending' }]))
      .provide([[matchers.call.fn(sendPreparedTransactions), ['0xsent']]])
      .not.call.fn(api.getOrder)
      .put(offrampDepositBroadcast({ txHash: '0xsent' }))
      .run()
  })
})

describe('error reporting', () => {
  it('does not report any rate_limited_* bucket to Sentry', async () => {
    await expectSaga(submitOfframpOrderSaga, {
      type: 'x',
      payload: {
        body: {
          gross_amount_cop: 150_000,
          cedula: '1',
          full_name: 'A B',
          payout_method: 'bre_b_key',
          bre_b_key: '@a',
          consent_accepted: true,
          destination: { ownership: 'own' },
        },
      },
    })
      .withState(rootState())
      .provide([
        [
          matchers.call.fn(api.createOfframpOrder),
          throwError(rampError('rate_limited_wallet', 429)),
        ],
      ])
      .put.actionType(offrampError.type)
      .run()
    expect(captureBusinessError).not.toHaveBeenCalled()
  })
})
