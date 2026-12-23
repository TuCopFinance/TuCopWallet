import {
  cancelPayment,
  confirmPayDestination,
  createPayQuote,
  createPayment,
  createThirdPartyDestination,
  getPayment,
  listClientPayments,
  paymentOutcome,
  quoteUsdcToSend,
} from 'src/bridgeramp/pay/api'
import { TucopRampError } from 'src/tucopramp/types'

jest.mock('src/utils/Logger')

const BASE = 'https://proxy.test/api/tucopramp'

function response(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function lastCall(fetchImpl: jest.Mock) {
  const [url, init] = fetchImpl.mock.calls[fetchImpl.mock.calls.length - 1]
  return {
    url,
    method: init.method,
    headers: init.headers as Record<string, string>,
    body: init.body ? JSON.parse(init.body) : undefined,
  }
}

describe('pay api', () => {
  it('registers a third-party destination with owner name', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(202, { id: 'dst_1', status: 'pending' }))
    const result = await createThirdPartyDestination(
      'tps_1',
      { breBKey: '3001234567', ownerName: 'Ana Perez' },
      'idem-1',
      { baseUrl: BASE, fetchImpl }
    )
    expect(result).toEqual({ id: 'dst_1', status: 'pending' })
    const req = lastCall(fetchImpl)
    expect(req.url).toBe(`${BASE}/direct/destinations`)
    expect(req.method).toBe('POST')
    expect(req.headers['X-TuCOPRamp-Party-Session']).toBe('tps_1')
    expect(req.headers['Idempotency-Key']).toBe('idem-1')
    expect(req.body).toEqual({
      ownership: 'third_party',
      bre_b_key: '3001234567',
      owner_name: 'Ana Perez',
    })
  })

  it('confirms a destination', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200, { id: 'dst_1' }))
    await confirmPayDestination('tps_1', 'dst_1', 'idem-2', { baseUrl: BASE, fetchImpl })
    const req = lastCall(fetchImpl)
    expect(req.url).toBe(`${BASE}/direct/destinations/dst_1/confirm`)
    expect(req.method).toBe('POST')
    expect(req.body).toBeUndefined()
  })

  it('asks a pay quote in COP', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(201, { id: 'qt_1' }))
    await createPayQuote('tps_1', { destinationId: 'dst_1', amountCop: '200000.00' }, 'idem-3', {
      baseUrl: BASE,
      fetchImpl,
    })
    const req = lastCall(fetchImpl)
    expect(req.url).toBe(`${BASE}/direct/quotes`)
    expect(req.body).toEqual({
      product: 'pay',
      destination_id: 'dst_1',
      destination_amount: { amount: '200000.00', asset: 'COP' },
    })
  })

  it('creates a payment from a quote, funded from Celo', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(201, { id: 'pay_1' }))
    await createPayment(
      'tps_1',
      { quoteId: 'qt_1', returnAddress: '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856' },
      'idem-4',
      { baseUrl: BASE, fetchImpl }
    )
    const req = lastCall(fetchImpl)
    expect(req.url).toBe(`${BASE}/direct/payments`)
    expect(req.body).toEqual({
      quote_id: 'qt_1',
      source_chain: 'celo',
      return_address: '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856',
    })
  })

  it('reads and cancels a payment', async () => {
    const fetchImpl = jest.fn().mockImplementation(async () => response(200, { id: 'pay 1' }))
    await getPayment('tps_1', 'pay 1', { baseUrl: BASE, fetchImpl })
    expect(lastCall(fetchImpl).url).toBe(`${BASE}/direct/payments/pay%201`)
    await cancelPayment('tps_1', 'pay_1', 'idem-5', { baseUrl: BASE, fetchImpl })
    expect(lastCall(fetchImpl).url).toBe(`${BASE}/direct/payments/pay_1/cancel`)
  })

  it("lists the client's payments from the backend, not upstream", async () => {
    const fetchImpl = jest
      .fn()
      .mockImplementation(async () => response(200, { items: [], next_cursor: null }))
    const page = await listClientPayments('tps_1', { limit: 20 }, { baseUrl: BASE, fetchImpl })
    expect(page).toEqual({ items: [], next_cursor: null })
    const req = lastCall(fetchImpl)
    expect(req.url).toBe(`${BASE}/client-payments?limit=20`)
    expect(req.method).toBe('GET')
    expect(req.headers['X-TuCOPRamp-Party-Session']).toBe('tps_1')
    await listClientPayments('tps_1', { before: 'c/1+2' }, { baseUrl: BASE, fetchImpl })
    expect(lastCall(fetchImpl).url).toBe(`${BASE}/client-payments?before=c%2F1%2B2`)
    await listClientPayments('tps_1', undefined, { baseUrl: BASE, fetchImpl })
    expect(lastCall(fetchImpl).url).toBe(`${BASE}/client-payments`)
  })

  it('throws a TucopRampError with the envelope on failure', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      response(422, {
        code: 'pay_limit_exceeded',
        check: 'per_operation',
        limit: '500.00',
        request_id: 'req_9',
      })
    )
    const error = await createPayQuote(
      'tps_1',
      { destinationId: 'dst_1', amountCop: '9000000.00' },
      'idem-6',
      { baseUrl: BASE, fetchImpl }
    ).catch((e) => e)
    expect(error).toBeInstanceOf(TucopRampError)
    expect(error.code).toBe('pay_limit_exceeded')
    expect(error.httpStatus).toBe(422)
    expect((error.envelope as any).check).toBe('per_operation')
  })

  it('reads the USDC to send from total_amount, else source_amount', () => {
    const base = {
      source_amount: { amount: '50.00', asset: 'USDC' },
    } as any
    expect(quoteUsdcToSend(base)).toBe('50.00')
    expect(quoteUsdcToSend({ ...base, total_amount: { amount: '50.75', asset: 'USDC' } })).toBe(
      '50.75'
    )
  })

  it('maps payment statuses to outcomes', () => {
    expect(paymentOutcome({ status: 'awaiting_funds' })).toBe('pending')
    expect(paymentOutcome({ status: 'processing' })).toBe('pending')
    expect(paymentOutcome({ status: 'completed' })).toBe('completed')
    expect(paymentOutcome({ status: 'refunded' })).toBe('refunded')
    expect(paymentOutcome({ status: 'canceled' })).toBe('canceled')
    expect(paymentOutcome({ status: 'failed' })).toBe('failed')
  })
})
