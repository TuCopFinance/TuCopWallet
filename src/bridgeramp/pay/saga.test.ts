import BigNumber from 'bignumber.js'
import { fork } from 'redux-saga/effects'
import { expectSaga } from 'redux-saga-test-plan'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents, TransactionEvents } from 'src/analytics/Events'
import { Destination } from 'src/bridgeramp/api'
import { USDC_ADDRESS_CELO } from 'src/bridgeramp/mentoRouter'
import * as payApi from 'src/bridgeramp/pay/api'
import { Payment, PayQuote } from 'src/bridgeramp/pay/api'
import {
  abandonSaga,
  assertPayDeposit,
  confirmRecipientSaga,
  copForUsdc,
  effectiveRateFromQuote,
  isValidOwnerName,
  normalizeBreBKey,
  payConfirmRecipient,
  payPoll,
  payRegisterRecipient,
  payRequestQuote,
  paySend,
  paymentPollMaxAttempts,
  PENDING_PAYMENT_MAX_AGE_MS,
  pollPaymentSaga,
  resumePaymentSaga,
  registerRecipientSaga,
  requestQuoteSaga,
  sendSaga,
  toPayError,
} from 'src/bridgeramp/pay/saga'
import {
  getPayState,
  initialPayState,
  resetPayState,
  updatePayState,
} from 'src/bridgeramp/pay/store'
import { ensurePartySession } from 'src/bridgeramp/saga'
import { bridgeRampPendingPaymentSelector } from 'src/bridgeramp/selectors'
import {
  payeeSaved,
  payPendingCleared,
  payPendingSaved,
  payPendingTxHash,
  payRecordDropped,
} from 'src/bridgeramp/slice'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import { TucopRampError } from 'src/tucopramp/types'
import { withLiveSpendBalances } from 'src/viem/feeCurrencyAtSend'
import { prepareERC20TransferTransaction } from 'src/viem/prepareTransactions'
import { sendPreparedTransactions } from 'src/viem/saga'
import { findRecordByIndexSelector, sentLogByFlowSelector } from 'src/viem/sentTransactionLog'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

jest.mock('src/swap/referencePrices', () => ({
  swapReferencePricesSelector: () => ({ goldPriceUsd: null, goldPriceFetchedAt: null }),
}))
jest.mock('src/utils/Logger')
jest.mock('src/sentry/captureBusinessError', () => ({ captureBusinessError: jest.fn() }))
// The pure helpers stay real but are required lazily: requiring the actual
// module inside the factory re-enters it through the root saga import chain
// and hands the saga a second, unconfigured mock.
jest.mock('src/bridgeramp/pay/api', () => ({
  paymentOutcome: (...args: any[]) =>
    jest.requireActual('src/bridgeramp/pay/api').paymentOutcome(...args),
  quoteUsdcToSend: (...args: any[]) =>
    jest.requireActual('src/bridgeramp/pay/api').quoteUsdcToSend(...args),
  createThirdPartyDestination: jest.fn(),
  getPayDestination: jest.fn(),
  confirmPayDestination: jest.fn(),
  createPayQuote: jest.fn(),
  createPayment: jest.fn(),
  getPayment: jest.fn(),
  cancelPayment: jest.fn(),
}))

const api = jest.mocked(payApi)

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'
const DEPOSIT = '0xe2d21f9bd38d4555c340395d31af39ee3b11a995'

const pendingDestination: Destination = {
  id: 'dst_1',
  ownership: 'third_party',
  rail: 'bre_b',
  status: 'pending',
  key_masked: '****4567',
  owner_name: 'Ana Perez',
  holder: null,
  rejection_reason: null,
  verified_at: null,
  confirmed_at: null,
  created_at: '2026-12-10T00:00:00Z',
  updated_at: '2026-12-10T00:00:00Z',
}
const verifiedDestination: Destination = {
  ...pendingDestination,
  status: 'verified',
  holder: { name: 'ANA PEREZ', bank: 'Banco X', document_last4: '1234' },
  verified_at: '2026-12-10T00:01:00Z',
}
const confirmedDestination: Destination = {
  ...verifiedDestination,
  confirmed_at: '2026-12-10T00:02:00Z',
}

function quote(overrides: Partial<PayQuote> = {}): PayQuote {
  return {
    id: 'qt_1',
    product: 'pay',
    destination_id: 'dst_1',
    destination_amount: { amount: '100000.00', asset: 'COP' },
    source_amount: { amount: '25.00', asset: 'USDC' },
    fees: { tucop: { amount: '0.50', asset: 'USDC' } },
    total_amount: { amount: '25.00', asset: 'USDC' },
    rate: { value: '4080', base: 'USDC', quote: 'COP' },
    expires_at: new Date(Date.now() + 120_000).toISOString(),
    created_at: new Date().toISOString(),
    ...overrides,
  }
}

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'pay_1',
    product: 'pay',
    status: 'awaiting_funds',
    quote_id: 'qt_1',
    destination_id: 'dst_1',
    destination_amount: { amount: '200000.00', asset: 'COP' },
    source_amount: { amount: '50.00', asset: 'USDC' },
    deposit: {
      address: DEPOSIT,
      chain: 'eip155:42220',
      asset: 'USDC',
      token_contract: USDC_ADDRESS_CELO,
      amount: { amount: '50.00', asset: 'USDC' },
    },
    return_address: USER,
    error_code: null,
    created_at: '2026-12-10T00:00:00Z',
    updated_at: '2026-12-10T00:00:00Z',
    ...overrides,
  }
}

function apiError(httpStatus: number, code: string, extra: object = {}) {
  return new TucopRampError({
    httpStatus,
    code,
    message: code,
    request_id: 'req_1',
    envelope: { code, ...extra },
  })
}

const usdcToken = {
  tokenId: networkConfig.usdcTokenId,
  address: USDC_ADDRESS_CELO,
  decimals: 6,
  balance: new BigNumber(100),
}

// One dynamic provider for every effect the pay sagas use.
function providers(receiptStatus: 'success' | 'reverted' = 'success') {
  return {
    call(effect: any, next: () => any) {
      if (effect.fn && effect.fn.name === 'delayP') return undefined
      if (effect.fn === ensurePartySession) return 'tps_1'
      if (effect.fn === prepareERC20TransferTransaction) {
        return { type: 'possible', transactions: [{ from: USER, to: USDC_ADDRESS_CELO }] }
      }
      if (effect.fn === withLiveSpendBalances) {
        return {
          spendToken: effect.args[0].spendToken,
          feeCurrencies: effect.args[0].feeCurrencies,
        }
      }
      if (effect.fn === sendPreparedTransactions) return ['0xabc']
      if (effect.args?.[0]?.hash === '0xabc') return { status: receiptStatus }
      return next()
    },
    select(effect: any, next: () => any) {
      if (effect.selector === walletAddressSelector) return USER
      if (effect.selector === findRecordByIndexSelector) return undefined
      if (effect.selector === sentLogByFlowSelector) return undefined
      if (effect.selector === tokensByIdSelector) {
        return { [networkConfig.usdcTokenId]: usdcToken }
      }
      if (effect.selector === feeCurrenciesSelector) return [usdcToken]
      return next()
    },
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  resetPayState()
})

describe('helpers', () => {
  it('normalizes keys and validates names', () => {
    expect(normalizeBreBKey(' 300 123 4567 ')).toBe('3001234567')
    expect(normalizeBreBKey('Ana@Mail.com')).toBe('ana@mail.com')
    expect(isValidOwnerName('Ana Perez')).toBe(true)
    expect(isValidOwnerName('Ana')).toBe(false)
    expect(isValidOwnerName('A B')).toBe(false)
  })

  it('derives the effective rate and the COP to ask for', () => {
    expect(effectiveRateFromQuote(quote())).toBe('4000')
    expect(copForUsdc('50', '4000')).toBe('200000.00')
    expect(copForUsdc('12.345', '4000.7')).toBe('49388.00')
  })

  it('stretches the poll budget to the settlement window', () => {
    expect(paymentPollMaxAttempts(undefined)).toBe(220)
    expect(paymentPollMaxAttempts(30)).toBe(220)
    expect(paymentPollMaxAttempts(60)).toBe(340)
  })

  it('maps API errors to screen errors', () => {
    expect(
      toPayError(
        apiError(422, 'amount_below_minimum', { minimum: { amount: '15.00', asset: 'USDC' } }),
        'quote',
        'x'
      ).limit
    ).toBe('15.00')
    expect(
      toPayError(
        apiError(422, 'amount_below_minimum', { minimum: { amount: '4000.00', asset: 'COP' } }),
        'quote',
        'x'
      )
    ).toMatchObject({ limit: '4000.00', limitAsset: 'COP' })
    expect(toPayError(apiError(409, 'payment_open_for_payer'), 'payment', 'x').code).toBe(
      'open_payment'
    )
    expect(toPayError(apiError(409, 'quote_already_used'), 'payment', 'x').code).toBe(
      'quote_expired'
    )
    expect(toPayError(apiError(409, 'destination_not_confirmed'), 'payment', 'x').code).toBe(
      'destination_not_confirmed'
    )
    expect(toPayError(apiError(429, 'rate_limited_party_session'), 'quote', 'x').code).toBe(
      'rate_limited'
    )
    expect(
      toPayError(
        apiError(422, 'pay_limit_exceeded', { check: 'integrator_day', limit: '7000' }),
        'quote',
        'x'
      )
    ).toEqual({
      scope: 'quote',
      code: 'pay_limit_exceeded',
      requestId: 'req_1',
      check: 'integrator_day',
      limit: '7000',
    })
    expect(toPayError(new Error('boom'), 'send', 'fallback')).toEqual({
      scope: 'send',
      code: 'fallback',
    })
  })

  it("keeps the person's own level limit apart from the integrator limits", () => {
    const body = {
      check: 'day',
      service: 'pay',
      currency: 'USDC',
      level: 2,
      limit: '200',
      remaining: '15.5',
      resets_at: '2026-12-11T05:00:00.000Z',
    }
    const bare = toPayError(apiError(409, 'client_limit_exceeded', {}), 'quote', 'x')
    expect(bare.code).toBe('client_limit_exceeded')
    expect(bare.clientLimit).toBeNull()
    const error = toPayError(apiError(409, 'client_limit_exceeded', body), 'payment', 'x')
    expect(error.code).toBe('client_limit_exceeded')
    expect(error.clientLimit).toEqual({
      check: 'day',
      service: 'pay',
      currency: 'USDC',
      level: 2,
      limit: '200',
      remaining: '15.5',
      resets_at: '2026-12-11T05:00:00.000Z',
    })
    // A quote refused for the level is the same 409.
    expect(
      toPayError(
        apiError(409, 'client_limit_exceeded', { ...body, check: 'above_maximum' }),
        'quote',
        'x'
      ).clientLimit?.check
    ).toBe('above_maximum')
    // An unknown check still maps to the code, without detail.
    expect(
      toPayError(apiError(409, 'client_limit_exceeded', { check: 'weekly' }), 'quote', 'x')
        .clientLimit
    ).toBeNull()
    expect(toPayError(apiError(503, 'client_limits_unavailable'), 'quote', 'x').code).toBe(
      'client_limits_unavailable'
    )
    expect(
      toPayError(apiError(409, 'pay_limit_exceeded'), 'quote', 'x').clientLimit
    ).toBeUndefined()
  })

  it('guards the deposit before sending', () => {
    expect(assertPayDeposit(payment(), '50.00')).toBe('50000000')
    expect(assertPayDeposit(payment(), '50.00', 'qt_1')).toBe('50000000')
    expect(() => assertPayDeposit(payment({ quote_id: 'qt_other' }), '50.00', 'qt_1')).toThrow(
      'another quote'
    )
    expect(() =>
      assertPayDeposit(
        payment({ deposit: { ...payment().deposit!, amount: { amount: '51.00', asset: 'USDC' } } }),
        '50.00'
      )
    ).toThrow('above the reviewed')
    expect(() =>
      assertPayDeposit(
        payment({ deposit: { ...payment().deposit!, amount: { amount: '50.00', asset: 'COP' } } }),
        '50.00'
      )
    ).toThrow('not in USDC')
    expect(() =>
      assertPayDeposit(payment({ deposit: { ...payment().deposit!, chain: 'stellar' } }), '50')
    ).toThrow('not Celo')
    expect(() =>
      assertPayDeposit(
        payment({ deposit: { ...payment().deposit!, token_contract: DEPOSIT } }),
        '50'
      )
    ).toThrow('not USDC on Celo')
  })
})

describe('registerRecipientSaga', () => {
  it('polls the destination until verified', async () => {
    api.createThirdPartyDestination.mockResolvedValue(pendingDestination)
    api.getPayDestination
      .mockResolvedValueOnce(pendingDestination)
      .mockResolvedValueOnce(verifiedDestination)
    await expectSaga(
      registerRecipientSaga,
      payRegisterRecipient({
        breBKey: '300 123 4567',
        ownerName: ' Ana  Perez ',
        idempotencyKey: 'k',
      })
    )
      .provide(providers())
      .run()
    expect(api.createThirdPartyDestination).toHaveBeenCalledWith(
      'tps_1',
      { breBKey: '3001234567', ownerName: 'Ana Perez' },
      'k'
    )
    expect(getPayState().step).toBe('confirm_recipient')
    expect(getPayState().destination).toEqual(verifiedDestination)
  })

  it('goes back with the rejection reason', async () => {
    api.createThirdPartyDestination.mockResolvedValue({
      ...pendingDestination,
      status: 'rejected',
      rejection_reason: 'directory_no_match',
    })
    await expectSaga(
      registerRecipientSaga,
      payRegisterRecipient({ breBKey: '3001234567', ownerName: 'Ana Perez', idempotencyKey: 'k' })
    )
      .provide(providers())
      .run()
    expect(getPayState().step).toBe('recipient')
    expect(getPayState().error).toEqual({ scope: 'recipient', code: 'directory_no_match' })
  })

  it('refuses the user own key', async () => {
    api.createThirdPartyDestination.mockResolvedValue({
      ...verifiedDestination,
      ownership: 'first_party',
    })
    await expectSaga(
      registerRecipientSaga,
      payRegisterRecipient({ breBKey: '3001234567', ownerName: 'Ana Perez', idempotencyKey: 'k' })
    )
      .provide(providers())
      .run()
    expect(getPayState().error?.code).toBe('own_key')
  })

  it('marks the service unavailable when pay is not enabled', async () => {
    api.createThirdPartyDestination.mockRejectedValue(apiError(403, 'product_not_enabled'))
    await expectSaga(
      registerRecipientSaga,
      payRegisterRecipient({ breBKey: '3001234567', ownerName: 'Ana Perez', idempotencyKey: 'k' })
    )
      .provide(providers())
      .run()
    expect(getPayState().unavailable).toBe(true)
  })
})

describe('confirm, estimate and quote', () => {
  it('confirms the holder, fetches the estimate rate and skips the pick with only Dolares', async () => {
    updatePayState({ step: 'confirm_recipient', destination: verifiedDestination })
    api.confirmPayDestination.mockResolvedValue(confirmedDestination)
    api.createPayQuote.mockResolvedValue(quote())
    await expectSaga(confirmRecipientSaga, payConfirmRecipient({ idempotencyKey: 'k' }))
      .provide(providers())
      .run()
    expect(api.confirmPayDestination).toHaveBeenCalledWith('tps_1', 'dst_1', 'k')
    expect(api.createPayQuote).toHaveBeenCalledWith(
      'tps_1',
      { destinationId: 'dst_1', amountCop: '100000.00' },
      expect.stringMatching(/^estimate-dst_1-/)
    )
    expect(getPayState()).toMatchObject({ step: 'amount', funding: 'usdc', fundingSkipped: true })
    expect(getPayState().effectiveRate).toBe('4000')
  })

  it('rejects amounts outside the starter range without calling the API', async () => {
    updatePayState({ step: 'amount', destination: confirmedDestination, effectiveRate: '4000' })
    await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '600', idempotencyKey: 'k' }))
      .provide(providers())
      .run()
    expect(api.createPayQuote).not.toHaveBeenCalled()
    expect(getPayState().error?.code).toBe('out_of_range')
  })

  it('quotes the COP equivalent of the typed dollars', async () => {
    updatePayState({ step: 'amount', destination: confirmedDestination, effectiveRate: '4000' })
    const q = quote({
      id: 'qt_2',
      destination_amount: { amount: '200000.00', asset: 'COP' },
      total_amount: { amount: '50.00', asset: 'USDC' },
    })
    api.createPayQuote.mockResolvedValue(q)
    await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '50', idempotencyKey: 'k' }))
      .provide(providers())
      .run()
    expect(api.createPayQuote).toHaveBeenCalledWith(
      'tps_1',
      { destinationId: 'dst_1', amountCop: '200000.00' },
      'k'
    )
    expect(getPayState()).toMatchObject({ step: 'review', quote: q, usdc: '50', busy: false })
  })

  it('shows the limit error from the server', async () => {
    updatePayState({ step: 'amount', destination: confirmedDestination, effectiveRate: '4000' })
    api.createPayQuote.mockRejectedValue(
      apiError(422, 'pay_limit_exceeded', { check: 'integrator_month', limit: '20000' })
    )
    await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '50', idempotencyKey: 'k' }))
      .provide(providers())
      .run()
    expect(getPayState().error).toMatchObject({
      code: 'pay_limit_exceeded',
      check: 'integrator_month',
    })
    expect(getPayState().step).toBe('amount')
  })

  it('shows a limit error from the estimate instead of a missing rate', async () => {
    updatePayState({ step: 'amount', destination: confirmedDestination, effectiveRate: null })
    api.createPayQuote.mockRejectedValue(
      apiError(422, 'pay_limit_exceeded', { check: 'per_operation', limit: '500' })
    )
    await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '50', idempotencyKey: 'k' }))
      .provide(providers())
      .run()
    expect(api.createPayQuote).toHaveBeenCalledTimes(1)
    expect(getPayState().error).toMatchObject({
      scope: 'estimate',
      code: 'pay_limit_exceeded',
      check: 'per_operation',
    })
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('reports a failed quote by name and code only', async () => {
    updatePayState({ step: 'amount', destination: confirmedDestination, effectiveRate: '4000' })
    api.createPayQuote.mockRejectedValue(apiError(500, 'internal_error'))
    await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '50', idempotencyKey: 'k' }))
      .provide(providers())
      .run()
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'pay_quote_failed: internal_error' }),
      expect.objectContaining({ action: 'pay_quote_failed', errorCode: 'internal_error' })
    )
  })
})

describe('sendSaga', () => {
  const reviewQuote = quote({
    destination_amount: { amount: '200000.00', asset: 'COP' },
    total_amount: { amount: '50.00', asset: 'USDC' },
  })

  function review() {
    updatePayState({
      step: 'review',
      destination: confirmedDestination,
      quote: reviewQuote,
      usdc: '50',
    })
  }

  it('creates the payment, sends the USDC and follows it to completion', async () => {
    review()
    api.createPayment.mockResolvedValue(payment())
    api.getPayment
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(payment({ status: 'processing' }))
      .mockResolvedValueOnce(payment({ status: 'completed' }))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers())
      .put.like({
        action: {
          type: payPendingSaved.type,
          payload: { paymentId: 'pay_1', walletAddress: USER },
        },
      })
      .put(payPendingTxHash({ paymentId: 'pay_1', txHash: '0xabc' }))
      .put(payPendingCleared({ paymentId: 'pay_1' }))
      .not.put(payRecordDropped({ paymentId: 'pay_1' }))
      .call.like({
        fn: prepareERC20TransferTransaction,
        args: [
          {
            fromWalletAddress: USER,
            toWalletAddress: DEPOSIT,
            sendToken: usdcToken,
            amount: BigInt(50_000_000),
            feeCurrencies: [usdcToken],
          },
        ],
      })
      .run()
    expect(api.createPayment).toHaveBeenCalledWith(
      'tps_1',
      { quoteId: 'qt_1', returnAddress: USER },
      'k-payment'
    )
    expect(getPayState()).toMatchObject({ step: 'done', txHash: '0xabc' })
    expect(getPayState().payment?.status).toBe('completed')
    expect(api.cancelPayment).not.toHaveBeenCalled()
    const track = jest.mocked(AppAnalytics.track)
    expect(track.mock.calls.map((c) => c[0])).toEqual([
      FiatExchangeEvents.pay_send_start,
      TransactionEvents.tx_confirmed,
      FiatExchangeEvents.pay_send_success,
      FiatExchangeEvents.pay_payout_result,
    ])
    expect(track).toHaveBeenCalledWith(TransactionEvents.tx_confirmed, {
      flow: 'pay',
      status: 'success',
      durationMs: expect.any(Number),
    })
    expect(track).toHaveBeenCalledWith(FiatExchangeEvents.pay_payout_result, {
      outcome: 'completed',
      status: 'completed',
      durationMs: expect.any(Number),
    })
  })

  it('tells the user about another open payment', async () => {
    review()
    api.createPayment.mockRejectedValue(apiError(409, 'payment_already_open'))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers())
      .run()
    expect(getPayState().error).toMatchObject({ scope: 'payment', code: 'open_payment' })
    expect(getPayState().step).toBe('amount')
  })

  it('does not create a payment from an expired quote', async () => {
    updatePayState({
      step: 'review',
      destination: confirmedDestination,
      quote: quote({ expires_at: new Date(Date.now() - 1000).toISOString() }),
    })
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers())
      .run()
    expect(api.createPayment).not.toHaveBeenCalled()
    expect(getPayState().error?.code).toBe('quote_expired')
    expect(getPayState().step).toBe('review')
  })

  it('cancels and sends nothing when the deposit amount moved up', async () => {
    review()
    api.createPayment.mockResolvedValue(payment())
    api.getPayment.mockResolvedValue(
      payment({ deposit: { ...payment().deposit!, amount: { amount: '55.00', asset: 'USDC' } } })
    )
    api.cancelPayment.mockResolvedValue(payment({ status: 'canceled' }))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers())
      .not.call.fn(sendPreparedTransactions)
      .run()
    expect(api.cancelPayment).toHaveBeenCalledWith('tps_1', 'pay_1', 'cancel-pay_1')
    expect(getPayState().error?.code).toBe('invalid_deposit')
  })

  it('cancels the payment when it cannot be read after creation', async () => {
    review()
    api.createPayment.mockResolvedValue(payment())
    api.getPayment.mockRejectedValue(apiError(500, 'internal_error'))
    api.cancelPayment.mockResolvedValue(payment({ status: 'canceled' }))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers())
      .not.call.fn(sendPreparedTransactions)
      .not.put.like({ action: { type: payPendingSaved.type } })
      .run()
    expect(api.cancelPayment).toHaveBeenCalledWith('tps_1', 'pay_1', 'cancel-pay_1')
    expect(getPayState().error?.code).toBe('payment_create_failed')
    expect(getPayState().step).toBe('amount')
  })

  it('creates no payment when the network fee cannot be paid', async () => {
    review()
    const base = providers()
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide({
        ...base,
        call(effect: any, next: () => any) {
          if (effect.fn === prepareERC20TransferTransaction) {
            return { type: 'not-enough-balance-for-gas', feeCurrencies: [usdcToken] }
          }
          return base.call(effect, next)
        },
      })
      .run()
    expect(api.createPayment).not.toHaveBeenCalled()
    expect(getPayState().error).toMatchObject({ scope: 'send', code: 'insufficient_gas' })
    expect(getPayState().step).toBe('amount')
  })

  it('cancels the payment when the transfer reverts', async () => {
    review()
    api.createPayment.mockResolvedValue(payment())
    api.getPayment.mockResolvedValue(payment())
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers('reverted'))
      .put(payPendingCleared({ paymentId: 'pay_1' }))
      .put(payRecordDropped({ paymentId: 'pay_1' }))
      .run()
    expect(api.cancelPayment).toHaveBeenCalled()
    expect(getPayState().error?.code).toBe('reverted')
    expect(getPayState()).toMatchObject({ step: 'problem', problem: 'send_failed' })
    expect(AppAnalytics.track).toHaveBeenCalledWith(TransactionEvents.tx_confirmed, {
      flow: 'pay',
      status: 'reverted',
      durationMs: expect.any(Number),
    })
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.pay_send_failed, {
      step: 'receipt',
      errorCode: 'reverted',
    })
    expect(AppAnalytics.track).not.toHaveBeenCalledWith(FiatExchangeEvents.pay_send_success)
  })
})

describe('pollPaymentSaga and abandonSaga', () => {
  it('ends on a payment canceled unfunded', async () => {
    updatePayState({ step: 'tracking' })
    api.getPayment.mockResolvedValue(
      payment({ status: 'canceled', error_code: 'expired_unfunded' })
    )
    await expectSaga(pollPaymentSaga, payPoll({ paymentId: 'pay_1' }))
      .provide(providers())
      .run()
    expect(getPayState().step).toBe('done')
    expect(getPayState().payment?.error_code).toBe('expired_unfunded')
  })

  it('cancels an unfunded payment when the user backs out', async () => {
    updatePayState({ step: 'amount', payment: payment() })
    api.cancelPayment.mockResolvedValue(payment({ status: 'canceled' }))
    await expectSaga(abandonSaga).provide(providers()).run()
    expect(api.cancelPayment).toHaveBeenCalled()
    expect(getPayState()).toEqual(initialPayState)
  })

  it('reports to Sentry and keeps the payment when the poll gives up', async () => {
    updatePayState({ step: 'tracking' })
    api.getPayment.mockResolvedValue(payment({ status: 'processing' }))
    await expectSaga(pollPaymentSaga, payPoll({ paymentId: 'pay_1' }))
      .provide(providers())
      .not.put(payPendingCleared({ paymentId: 'pay_1' }))
      .run()
    expect(getPayState().error).toMatchObject({ scope: 'tracking', code: 'poll_timeout' })
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ action: 'pay_poll_exhausted', errorCode: 'poll_timeout' })
    )
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.pay_payout_result, {
      outcome: 'timeout',
    })
  })

  it('saves the payee with the masked key and the amount once the payment completes', async () => {
    api.getPayment.mockResolvedValue(payment({ status: 'completed' }))
    updatePayState({
      breBKey: ' @Tienda.Rosa ',
      ownerName: 'Rosa   Martinez ',
      destination: { id: 'dst_1', key_masked: '@tie***osa' } as Destination,
    })
    const result = await expectSaga(pollPaymentSaga, payPoll({ paymentId: 'pay_1' }))
      .provide(providers())
      .run()
    const saved = result.effects.put
      ?.map((effect: any) => effect.payload.action)
      .find((action: any) => action.type === payeeSaved.type)
    expect(saved?.payload).toMatchObject({
      name: 'Rosa Martinez',
      walletAddress: USER,
      keyMasked: '@tie***osa',
    })
    expect(saved?.payload.key).not.toMatch(/^\s|\s$/)
  })

  it('saves no payee for a payment that did not complete', async () => {
    api.getPayment.mockResolvedValue(payment({ status: 'refunded' }))
    updatePayState({ breBKey: '@tienda.rosa', ownerName: 'Rosa Martinez' })
    const result = await expectSaga(pollPaymentSaga, payPoll({ paymentId: 'pay_1' }))
      .provide(providers())
      .run()
    const types = (result.effects.put ?? []).map((effect: any) => effect.payload.action.type)
    expect(types).not.toContain(payeeSaved.type)
  })

  it('resumes tracking a payment saved before the app was killed', async () => {
    const base = providers()
    api.getPayment.mockResolvedValue(payment({ status: 'completed' }))
    await expectSaga(resumePaymentSaga)
      .provide({
        ...base,
        select(effect: any, next: () => any) {
          if (effect.selector === bridgeRampPendingPaymentSelector) {
            return { paymentId: 'pay_1', txHash: '0xabc', createdAt: Date.now() }
          }
          return base.select(effect, next)
        },
      })
      .put(payPendingCleared({ paymentId: 'pay_1' }))
      .run()
    expect(api.getPayment).toHaveBeenCalledWith('tps_1', 'pay_1')
    expect(getPayState()).toMatchObject({ step: 'done', txHash: '0xabc' })
  })

  it('does not resume when nothing is pending', async () => {
    const base = providers()
    await expectSaga(resumePaymentSaga)
      .provide({
        ...base,
        select(effect: any, next: () => any) {
          if (effect.selector === bridgeRampPendingPaymentSelector) return null
          return base.select(effect, next)
        },
      })
      .run()
    expect(api.getPayment).not.toHaveBeenCalled()
    expect(getPayState()).toEqual(initialPayState)
  })

  it('drops a pending payment past the max age with the support code', async () => {
    const base = providers()
    await expectSaga(resumePaymentSaga)
      .provide({
        ...base,
        select(effect: any, next: () => any) {
          if (effect.selector === bridgeRampPendingPaymentSelector) {
            return {
              paymentId: 'pay_1',
              txHash: '0xabc',
              createdAt: Date.now() - PENDING_PAYMENT_MAX_AGE_MS - 1000,
            }
          }
          return base.select(effect, next)
        },
      })
      .put(payPendingCleared({ paymentId: 'pay_1' }))
      .run()
    expect(api.getPayment).not.toHaveBeenCalled()
    expect(getPayState()).toMatchObject({ step: 'problem', problem: 'lost' })
    expect(getPayState().error).toMatchObject({
      scope: 'tracking',
      code: 'pending_expired',
      requestId: 'pay_1',
    })
  })

  it('stops polling once the pending payment passes the max age', async () => {
    updatePayState({ step: 'tracking', payment: payment({ status: 'processing' }) })
    await expectSaga(
      pollPaymentSaga,
      payPoll({ paymentId: 'pay_1', createdAt: Date.now() - PENDING_PAYMENT_MAX_AGE_MS - 1000 })
    )
      .provide(providers())
      .put(payPendingCleared({ paymentId: 'pay_1' }))
      .run()
    expect(api.getPayment).not.toHaveBeenCalled()
    expect(getPayState().error).toMatchObject({ scope: 'tracking', code: 'pending_expired' })
    expect(getPayState()).toMatchObject({
      step: 'problem',
      problem: 'lost',
      payment: null,
      txHash: null,
    })
  })

  it.each([404, 403])('drops the pending payment when the API answers %i', async (status) => {
    updatePayState({ step: 'tracking', payment: payment({ status: 'processing' }) })
    api.getPayment.mockRejectedValue(apiError(status, 'payment_not_found'))
    await expectSaga(pollPaymentSaga, payPoll({ paymentId: 'pay_1', createdAt: Date.now() }))
      .provide(providers())
      .put(payPendingCleared({ paymentId: 'pay_1' }))
      .run()
    expect(api.getPayment).toHaveBeenCalledTimes(1)
    expect(getPayState().error).toMatchObject({
      scope: 'tracking',
      code: 'payment_not_found',
      requestId: 'pay_1',
    })
    expect(getPayState()).toMatchObject({
      step: 'problem',
      problem: 'lost',
      payment: null,
      txHash: null,
    })
  })

  it('does not poll again on re-entry after dropping the payment', async () => {
    updatePayState({ step: 'tracking', payment: payment({ status: 'processing' }) })
    api.getPayment.mockRejectedValue(apiError(404, 'payment_not_found'))
    await expectSaga(pollPaymentSaga, payPoll({ paymentId: 'pay_1', createdAt: Date.now() }))
      .provide(providers())
      .run()
    const base = providers()
    await expectSaga(resumePaymentSaga)
      .provide({
        ...base,
        select(effect: any, next: () => any) {
          if (effect.selector === bridgeRampPendingPaymentSelector) return null
          return base.select(effect, next)
        },
      })
      .run()
    expect(api.getPayment).toHaveBeenCalledTimes(1)
    expect(getPayState().step).toBe('problem')
  })

  it('runs a single poll loop per payment', async () => {
    updatePayState({ step: 'tracking' })
    api.getPayment.mockResolvedValue(payment({ status: 'completed' }))
    function* pollTwice() {
      yield fork(pollPaymentSaga, payPoll({ paymentId: 'pay_1' }))
      yield fork(pollPaymentSaga, payPoll({ paymentId: 'pay_1' }))
    }
    await expectSaga(pollTwice).provide(providers()).run()
    expect(api.getPayment).toHaveBeenCalledTimes(1)
    expect(getPayState().step).toBe('done')
  })

  it('clears the timeout notice when the person refreshes', async () => {
    updatePayState({ step: 'tracking', error: { scope: 'tracking', code: 'poll_timeout' } })
    api.getPayment.mockResolvedValue(payment({ status: 'completed' }))
    await expectSaga(pollPaymentSaga, payPoll({ paymentId: 'pay_1' }))
      .provide(providers())
      .run()
    expect(getPayState().error).toBeNull()
  })

  it('never drops a payment that is being tracked', async () => {
    updatePayState({ step: 'tracking', payment: payment({ status: 'processing' }) })
    await expectSaga(abandonSaga).provide(providers()).run()
    expect(api.cancelPayment).not.toHaveBeenCalled()
    expect(getPayState().step).toBe('tracking')
  })
})
