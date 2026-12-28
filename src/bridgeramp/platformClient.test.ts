import {
  createDepositAccount,
  createFirstPartyDestination,
  createWithdrawQuote,
  createWithdrawal,
  getParty,
  partyCanTransact,
  listDestinations,
} from 'src/bridgeramp/api'
import {
  forgetUnsettledWrites,
  openWalletPartySession,
  platformFetch,
  revokePartySession,
} from 'src/bridgeramp/platformClient'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import {
  forgetIdentityLimit,
  isIdentityLimitLocked,
  rememberIdentityLimit,
} from 'src/tucopramp/identityLimit'
import { TucopRampError } from 'src/tucopramp/types'
import { sleep } from 'src/utils/sleep'

jest.mock('src/utils/Logger')
jest.mock('src/utils/sleep', () => ({ sleep: jest.fn(() => Promise.resolve()) }))
jest.mock('src/sentry/captureBusinessError', () => ({
  captureBusinessError: jest.fn(),
}))
jest.mock('src/fiatconnect/clients', () => ({
  getSiweSigningFunction: jest.fn(() => async (message: string) => `0xsig:${message}`),
}))

const BASE = 'https://proxy.test/api/tucopramp'
const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'

function response(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

describe('platformFetch', () => {
  it('sends the party session and idempotency key and parses JSON', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200, { ok: true }))
    const result = await platformFetch<{ ok: boolean }>({
      method: 'POST',
      path: '/destinations',
      body: { ownership: 'first_party' },
      partySession: 'tps_abc',
      idempotencyKey: 'idem-1',
      baseUrl: BASE,
      fetchImpl,
      requestId: 'req-1',
    })
    expect(result).toEqual({ ok: true })
    expect(fetchImpl).toHaveBeenCalledWith(`${BASE}/direct/destinations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TuCOPRamp-Party-Session': 'tps_abc',
        'Idempotency-Key': 'idem-1',
        'X-Request-Id': 'req-1',
        'X-TuCOP-Device-Check': 'unsupported',
      },
      body: JSON.stringify({ ownership: 'first_party' }),
    })
  })

  it('omits optional headers and returns undefined on an empty body', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(204))
    const result = await platformFetch<void>({
      method: 'DELETE',
      path: '/destinations/dst_1',
      baseUrl: BASE,
      fetchImpl,
    })
    expect(result).toBeUndefined()
    expect(fetchImpl.mock.calls[0][1].headers).toEqual({
      'X-Request-Id': expect.any(String),
      'X-TuCOP-Device-Check': 'unsupported',
    })
  })

  it('throws a TucopRampError with the server code on non-2xx', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        response(
          409,
          { code: 'party_not_verified', detail: 'finish KYC', request_id: 'req_1' },
          { 'Retry-After': '30' }
        )
      )
    await expect(
      platformFetch({ method: 'GET', path: '/parties/me', baseUrl: BASE, fetchImpl })
    ).rejects.toMatchObject<Partial<TucopRampError>>({
      httpStatus: 409,
      code: 'party_not_verified',
      message: 'finish KYC',
      request_id: 'req_1',
      retryAfterSeconds: 30,
    })
  })

  it('reports a service-wide refusal with its code', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(response(403, { code: 'api_key_suspended', request_id: 'req_2' }))
    await expect(
      platformFetch({ method: 'POST', path: '/quotes', baseUrl: BASE, fetchImpl })
    ).rejects.toMatchObject({ httpStatus: 403, code: 'api_key_suspended' })
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(TucopRampError),
      expect.objectContaining({
        feature: 'bridgeramp',
        action: 'ramp_service_refused',
        errorCode: 'api_key_suspended',
      })
    )
  })

  it('refuses paths that are not upstream platform paths', async () => {
    await expect(
      platformFetch({ method: 'GET', path: '/api/tucopramp/parties/me', fetchImpl: jest.fn() })
    ).rejects.toThrow('upstream platform path')
  })
})

describe('listDestinations pagination', () => {
  it('walks pages with starting_after until has_more is false and returns a flat array', async () => {
    const page = (ids: string[], hasMore: boolean) =>
      response(200, { data: ids.map((id) => ({ id })), has_more: hasMore })
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(page(['dst_1', 'dst_2'], true))
      .mockResolvedValueOnce(page(['dst_3'], false))
    const result = await listDestinations('tps_1', { baseUrl: BASE, fetchImpl })
    expect(result.map((d) => d.id)).toEqual(['dst_1', 'dst_2', 'dst_3'])
    expect(fetchImpl.mock.calls[0][0]).toBe(`${BASE}/direct/destinations`)
    expect(fetchImpl.mock.calls[1][0]).toBe(`${BASE}/direct/destinations?starting_after=dst_2`)
  })

  it('returns a single page as-is when has_more is false', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(200, { data: [{ id: 'dst_1' }], has_more: false }))
    const result = await listDestinations('tps_1', { baseUrl: BASE, fetchImpl })
    expect(result).toHaveLength(1)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})

describe('openWalletPartySession', () => {
  it('fetches a nonce, signs the message as given and exchanges it', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(200, { nonce: 'n-1', message: 'TuCOP wants you to sign' }))
      .mockResolvedValueOnce(
        response(200, {
          token: 'tps_1',
          method: 'wallet',
          expires_at: '2026-10-10T19:00:00Z',
          party_id: null,
        })
      )
    const session = await openWalletPartySession(USER, {} as any, { baseUrl: BASE, fetchImpl })
    expect(session.token).toBe('tps_1')
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      `${BASE}/direct/sessions/wallet/nonce`,
      expect.objectContaining({ body: JSON.stringify({ address: USER }) })
    )
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      `${BASE}/direct/sessions/wallet`,
      expect.objectContaining({
        body: JSON.stringify({
          address: USER,
          nonce: 'n-1',
          signature: '0xsig:TuCOP wants you to sign',
        }),
      })
    )
    // Session endpoints never carry an Idempotency-Key.
    expect(fetchImpl.mock.calls[0][1].headers['Idempotency-Key']).toBeUndefined()
  })
})

describe('api wrappers', () => {
  const party = {
    id: 'pty_1',
    type: 'individual' as const,
    status: {
      kyc: 'approved',
      tos: 'accepted',
      endorsements: [{ name: 'cop', status: 'approved' }],
    },
    restricted: false,
    created_at: '',
    updated_at: '',
  }

  it('getParty hits /parties/me with the session', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200, party))
    await expect(getParty('tps_1', { baseUrl: BASE, fetchImpl })).resolves.toEqual(party)
    expect(fetchImpl.mock.calls[0][0]).toBe(`${BASE}/direct/parties/me`)
    expect(fetchImpl.mock.calls[0][1].headers['X-TuCOPRamp-Party-Session']).toBe('tps_1')
  })

  it('partyCanTransact needs KYC, TOS and the cop endorsement', () => {
    expect(partyCanTransact(party)).toBe(true)
    expect(partyCanTransact({ ...party, restricted: true })).toBe(false)
    expect(partyCanTransact({ ...party, status: { ...party.status, kyc: 'pending' } })).toBe(false)
    expect(
      partyCanTransact({
        ...party,
        status: { ...party.status, endorsements: [{ name: 'cop', status: 'pending' }] },
      })
    ).toBe(false)
  })

  it('createFirstPartyDestination never sends an owner_name', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(202, { id: 'dst_1', status: 'pending' }))
    await createFirstPartyDestination('tps_1', '3001234567', 'idem-2', { baseUrl: BASE, fetchImpl })
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      ownership: 'first_party',
      bre_b_key: '3001234567',
    })
    expect(fetchImpl.mock.calls[0][1].headers['Idempotency-Key']).toBe('idem-2')
  })

  it('createDepositAccount always names the celo chain under /direct/deposits', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(201, { id: 'dep_1' }))
    await createDepositAccount('tps_1', { wallet_address: USER }, 'idem-dep', {
      baseUrl: BASE,
      fetchImpl,
    })
    expect(fetchImpl.mock.calls[0][0]).toBe(`${BASE}/direct/deposits`)
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      wallet_address: USER,
      chain: 'celo',
    })
  })

  it('withdraw quote prices COP; withdrawal asks only for the destination', async () => {
    const fetchImpl = jest.fn().mockImplementation(async () => response(200, {}))
    await createWithdrawQuote(
      'tps_1',
      { destination_id: 'dst_1', destination_amount: { amount: '4000.00', asset: 'COP' } },
      'idem-3',
      { baseUrl: BASE, fetchImpl }
    )
    expect(fetchImpl.mock.calls[0][0]).toBe(`${BASE}/direct/quotes`)
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      product: 'withdraw',
      destination_id: 'dst_1',
      destination_amount: { amount: '4000.00', asset: 'COP' },
    })
    await createWithdrawal('tps_1', { destination_id: 'dst_1' }, 'idem-4', {
      baseUrl: BASE,
      fetchImpl,
    })
    expect(fetchImpl.mock.calls[1][0]).toBe(`${BASE}/direct/withdrawals`)
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ destination_id: 'dst_1' })
  })

  it('sends no version header: the server reads none and paths are unversioned', async () => {
    const fetchImpl = jest.fn().mockImplementation(async () => response(200, {}))
    await createWithdrawal('tps_1', { destination_id: 'dst_1' }, 'idem-5', {
      baseUrl: BASE,
      fetchImpl,
    })
    expect(fetchImpl.mock.calls[0][1].headers['TuCOPRamp-Version']).toBeUndefined()
  })

  it('sends a fresh request id on every call', async () => {
    const fetchImpl = jest.fn().mockImplementation(async () => response(200, {}))
    await createWithdrawal('tps_1', { destination_id: 'dst_1' }, 'idem-5', {
      baseUrl: BASE,
      fetchImpl,
    })
    await createWithdrawal('tps_1', { destination_id: 'dst_1' }, 'idem-6', {
      baseUrl: BASE,
      fetchImpl,
    })
    const first = fetchImpl.mock.calls[0][1].headers['X-Request-Id']
    const second = fetchImpl.mock.calls[1][1].headers['X-Request-Id']
    expect(first).toEqual(expect.any(String))
    expect(second).not.toBe(first)
  })

  it('signs out with DELETE /sessions/current and the session header', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(204))
    await revokePartySession('tps_1', { baseUrl: BASE, fetchImpl })
    expect(fetchImpl).toHaveBeenCalledWith(`${BASE}/direct/sessions/current`, {
      method: 'DELETE',
      headers: {
        'X-TuCOPRamp-Party-Session': 'tps_1',
        'X-Request-Id': expect.any(String),
        'X-TuCOP-Device-Check': 'unsupported',
      },
      body: undefined,
    })
  })
})

describe('payments provider unavailable', () => {
  const unavailable = (headers: Record<string, string> = {}, body: object = {}) =>
    response(502, { status: 502, code: 'provider_unavailable', ...body }, headers)
  const write = (fetchImpl: jest.Mock, extra: object = {}) =>
    platformFetch<{ id: string }>({
      method: 'POST',
      path: '/payments',
      body: { quote_id: 'qte_1' },
      partySession: 'tps_1',
      idempotencyKey: 'idem-pay',
      baseUrl: BASE,
      fetchImpl,
      ...extra,
    })
  const keysSent = (fetchImpl: jest.Mock) =>
    fetchImpl.mock.calls.map((call) => call[1].headers['Idempotency-Key'])

  beforeEach(() => {
    jest.mocked(sleep).mockClear()
    jest.mocked(captureBusinessError).mockClear()
    forgetUnsettledWrites()
  })

  it('retries a write with the same Idempotency-Key and returns the result', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(unavailable())
      .mockResolvedValueOnce(response(201, { id: 'pay_1' }))
    await expect(write(fetchImpl)).resolves.toEqual({ id: 'pay_1' })
    expect(keysSent(fetchImpl)).toEqual(['idem-pay', 'idem-pay'])
    expect(fetchImpl.mock.calls[1][1].body).toBe(fetchImpl.mock.calls[0][1].body)
    expect(sleep).toHaveBeenCalledWith(1_000)
  })

  it('waits at least Retry-After', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(unavailable({ 'Retry-After': '3' }))
      .mockResolvedValueOnce(unavailable({ 'Retry-After': '10' }))
      .mockResolvedValueOnce(response(201, { id: 'pay_1' }))
    await write(fetchImpl)
    expect(jest.mocked(sleep).mock.calls).toEqual([[3_000], [10_000]])
  })

  it('stops instead of retrying early when Retry-After is over the 10 s cap', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(unavailable({ 'Retry-After': '3' }))
      .mockResolvedValueOnce(unavailable({ 'Retry-After': '60' }))
      .mockResolvedValueOnce(response(201, { id: 'pay_1' }))
    await expect(write(fetchImpl)).rejects.toMatchObject({
      code: 'provider_unavailable',
      retryAfterSeconds: 60,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(jest.mocked(sleep).mock.calls).toEqual([[3_000]])

    const bodyAsks = jest.fn().mockResolvedValue(unavailable({}, { retry_after_seconds: 30 }))
    await expect(write(bodyAsks)).rejects.toMatchObject({ code: 'provider_unavailable' })
    expect(bodyAsks).toHaveBeenCalledTimes(1)
  })

  it('uses retry_after_seconds from the body when there is no header', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(unavailable({}, { retry_after_seconds: 5 }))
      .mockResolvedValueOnce(response(201, { id: 'pay_1' }))
    await write(fetchImpl)
    expect(sleep).toHaveBeenCalledWith(5_000)
  })

  it('gives up after three retries and throws provider_unavailable', async () => {
    const fetchImpl = jest.fn().mockImplementation(async () => unavailable())
    await expect(write(fetchImpl)).rejects.toMatchObject({
      code: 'provider_unavailable',
      httpStatus: 502,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(4)
    expect(new Set(keysSent(fetchImpl))).toEqual(new Set(['idem-pay']))
    expect(jest.mocked(sleep).mock.calls).toEqual([[1_000], [2_000], [4_000]])
  })

  it('does not retry a read, a write without a key, or another 502', async () => {
    const read = jest.fn().mockResolvedValue(unavailable())
    await expect(
      platformFetch({ method: 'GET', path: '/payments/pay_1', baseUrl: BASE, fetchImpl: read })
    ).rejects.toBeInstanceOf(TucopRampError)
    expect(read).toHaveBeenCalledTimes(1)

    const noKey = jest.fn().mockResolvedValue(unavailable())
    await expect(write(noKey, { idempotencyKey: undefined })).rejects.toBeInstanceOf(TucopRampError)
    expect(noKey).toHaveBeenCalledTimes(1)

    const providerError = jest
      .fn()
      .mockResolvedValue(response(502, { status: 502, code: 'provider_error' }))
    await expect(write(providerError)).rejects.toMatchObject({ code: 'provider_error' })
    expect(providerError).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('retries our proxy upstream_unavailable the same way, with the same key', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(502, { status: 502, code: 'upstream_unavailable' }))
      .mockResolvedValueOnce(response(201, { id: 'pay_1' }))
    await expect(write(fetchImpl)).resolves.toEqual({ id: 'pay_1' })
    expect(keysSent(fetchImpl)).toEqual(['idem-pay', 'idem-pay'])
    expect(sleep).toHaveBeenCalledWith(1_000)
  })

  it('reuses the unsettled key when the same write is tapped again', async () => {
    const stuck = jest.fn().mockImplementation(async () => unavailable())
    await expect(write(stuck)).rejects.toMatchObject({ code: 'provider_unavailable' })
    const again = jest.fn().mockResolvedValue(response(201, { id: 'pay_1' }))
    await expect(write(again, { idempotencyKey: 'idem-new-tap' })).resolves.toEqual({
      id: 'pay_1',
    })
    expect(keysSent(again)).toEqual(['idem-pay'])
    const next = jest.fn().mockResolvedValue(response(201, { id: 'pay_2' }))
    await write(next, { idempotencyKey: 'idem-next' })
    expect(keysSent(next)).toEqual(['idem-next'])
  })

  it('reuses the key after a request that never got an answer', async () => {
    const offline = jest.fn().mockRejectedValue(new Error('Network request failed'))
    await expect(write(offline)).rejects.toThrow('Network request failed')
    const again = jest.fn().mockResolvedValue(response(201, { id: 'pay_1' }))
    await write(again, { idempotencyKey: 'idem-new-tap' })
    expect(keysSent(again)).toEqual(['idem-pay'])
  })

  it('takes the new key after a final answer, another session or another body', async () => {
    const stuck = jest.fn().mockImplementation(async () => unavailable())
    await expect(write(stuck)).rejects.toBeInstanceOf(TucopRampError)

    const otherSession = jest.fn().mockResolvedValue(response(201, { id: 'pay_1' }))
    await write(otherSession, { idempotencyKey: 'idem-s2', partySession: 'tps_2' })
    expect(keysSent(otherSession)).toEqual(['idem-s2'])

    const otherBody = jest.fn().mockResolvedValue(response(201, { id: 'pay_1' }))
    await write(otherBody, { idempotencyKey: 'idem-b2', body: { quote_id: 'qte_2' } })
    expect(keysSent(otherBody)).toEqual(['idem-b2'])

    const refused = jest
      .fn()
      .mockResolvedValue(response(422, { status: 422, code: 'payment_rejected' }))
    await expect(write(refused, { idempotencyKey: 'idem-x' })).rejects.toMatchObject({
      code: 'payment_rejected',
    })
    expect(keysSent(refused)).toEqual(['idem-pay'])
    const fresh = jest.fn().mockResolvedValue(response(201, { id: 'pay_1' }))
    await write(fresh, { idempotencyKey: 'idem-fresh' })
    expect(keysSent(fresh)).toEqual(['idem-fresh'])
  })

  it('treats 422 provider_rejected as final and reports only its code and fields', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      response(422, {
        status: 422,
        code: 'provider_rejected',
        provider_reason: {
          code: 'invalid_parameters',
          fields: [],
          message: 'Postal code is not valid.',
        },
      })
    )
    await expect(write(fetchImpl, { path: '/deposits' })).rejects.toMatchObject({
      code: 'provider_rejected',
      httpStatus: 422,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(TucopRampError),
      expect.objectContaining({
        feature: 'bridgeramp',
        action: 'provider_rejected',
        errorCode: 'provider_rejected',
        extra: expect.objectContaining({ reasonCode: 'invalid_parameters', reasonFields: [] }),
      })
    )
    expect(JSON.stringify(jest.mocked(captureBusinessError).mock.calls)).not.toContain(
      'Postal code'
    )
  })
})

describe('addresses in bodies', () => {
  it('sends wallet and return addresses checksummed (EIP-55)', async () => {
    const fetchImpl = jest.fn().mockImplementation(async () => response(201, { id: 'x' }))
    await createDepositAccount('tps_1', { wallet_address: USER.toLowerCase() as any }, 'idem-a', {
      baseUrl: BASE,
      fetchImpl,
    })
    await createWithdrawal(
      'tps_1',
      { destination_id: 'dst_1', return_address: USER.toLowerCase() as any },
      'idem-b',
      { baseUrl: BASE, fetchImpl }
    )
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).wallet_address).toBe(USER)
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body).return_address).toBe(USER)
  })
})

describe('429 identity_rate_limited', () => {
  const limited = (headers: Record<string, string> = { 'Retry-After': '120' }) =>
    response(429, { status: 429, code: 'identity_rate_limited', request_id: 'req_i' }, headers)

  beforeEach(() => {
    jest.mocked(sleep).mockClear()
    jest.mocked(captureBusinessError).mockClear()
    forgetUnsettledWrites()
    forgetIdentityLimit()
  })
  afterAll(() => forgetIdentityLimit())

  it.each(['/parties', '/deposits', '/withdrawals', '/payments'])(
    'POST %s is sent once and a new tap goes out with its own key',
    async (path) => {
      const fetchImpl = jest
        .fn()
        .mockResolvedValueOnce(limited())
        .mockResolvedValueOnce(response(201, { id: 'x_1' }))
      const send = (idempotencyKey: string) =>
        platformFetch({
          method: 'POST',
          path,
          body: { a: 1 },
          partySession: 'tps_1',
          idempotencyKey,
          baseUrl: BASE,
          fetchImpl,
        })
      await expect(send('idem-1')).rejects.toMatchObject({
        httpStatus: 429,
        code: 'identity_rate_limited',
        retryAfterSeconds: 120,
      })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(sleep).not.toHaveBeenCalled()
      // While the wait lasts the next tap is refused here, without a request.
      await expect(send('idem-2')).rejects.toMatchObject({ code: 'identity_rate_limited' })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      forgetIdentityLimit()
      await send('idem-3')
      expect(fetchImpl.mock.calls[1][1].headers['Idempotency-Key']).toBe('idem-3')
    }
  )

  it('still sends reads, cancels and other writes during the wait', async () => {
    rememberIdentityLimit('identity_rate_limited', 120, 'direct')
    const fetchImpl = jest.fn(() => Promise.resolve(response(200, { ok: true })))
    const call = (method: 'GET' | 'POST', path: string) =>
      platformFetch({
        method,
        path,
        partySession: 'tps_1',
        idempotencyKey: method === 'POST' ? 'k' : undefined,
        baseUrl: BASE,
        fetchImpl,
      })
    await call('GET', '/payments/pay_1')
    await call('POST', '/payments/pay_1/cancel')
    await call('POST', '/quotes')
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    await expect(call('POST', '/deposits')).rejects.toMatchObject({
      httpStatus: 429,
      code: 'identity_rate_limited',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it.each(['/sessions/email-otp', '/sessions/email-otp/verify'])(
    'a refusal on %s holds no group',
    async (path) => {
      const fetchImpl = jest
        .fn()
        .mockResolvedValueOnce(limited())
        .mockResolvedValue(response(201, { id: 'x' }))
      await expect(
        platformFetch({ method: 'POST', path, body: {}, baseUrl: BASE, fetchImpl })
      ).rejects.toMatchObject({ code: 'identity_rate_limited', retryAfterSeconds: 120 })
      expect(isIdentityLimitLocked('party')).toBe(false)
      expect(isIdentityLimitLocked('p2p')).toBe(false)
      expect(isIdentityLimitLocked('direct')).toBe(false)
      await platformFetch({
        method: 'POST',
        path: '/parties',
        body: {},
        partySession: 'tps_1',
        idempotencyKey: 'k-party',
        baseUrl: BASE,
        fetchImpl,
      })
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    }
  )

  it('holds only the group that was refused', async () => {
    const fetchImpl = jest.fn(() => Promise.resolve(response(201, { id: 'x' })))
    const create = (path: string) =>
      platformFetch({
        method: 'POST',
        path,
        body: {},
        partySession: 'tps_1',
        idempotencyKey: `k-${path}`,
        baseUrl: BASE,
        fetchImpl,
      })
    rememberIdentityLimit('identity_rate_limited', 120, 'p2p')
    await create('/payments')
    await create('/parties')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    forgetIdentityLimit()
    rememberIdentityLimit('identity_rate_limited', 120, 'direct')
    await expect(create('/withdrawals')).rejects.toMatchObject({ code: 'identity_rate_limited' })
    await create('/parties')
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('a refusal on /payments sets the direct wait only', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(limited())
    await expect(
      platformFetch({
        method: 'POST',
        path: '/payments',
        body: {},
        partySession: 'tps_1',
        idempotencyKey: 'pay-k',
        baseUrl: BASE,
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'identity_rate_limited' })
    expect(isIdentityLimitLocked('direct')).toBe(true)
    expect(isIdentityLimitLocked('p2p')).toBe(false)
    expect(isIdentityLimitLocked('party')).toBe(false)
  })

  it('keeps an earlier unsettled key for the try after the wait', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(502, { status: 502, code: 'provider_unavailable' }))
      .mockResolvedValueOnce(response(502, { status: 502, code: 'provider_unavailable' }))
      .mockResolvedValueOnce(response(502, { status: 502, code: 'provider_unavailable' }))
      .mockResolvedValueOnce(response(502, { status: 502, code: 'provider_unavailable' }))
      .mockResolvedValueOnce(response(201, { id: 'pay_1' }))
    const send = (idempotencyKey: string) =>
      platformFetch({
        method: 'POST',
        path: '/payments',
        body: { quote_id: 'q' },
        partySession: 'tps_1',
        idempotencyKey,
        baseUrl: BASE,
        fetchImpl,
      })
    await expect(send('first')).rejects.toMatchObject({ code: 'provider_unavailable' })
    rememberIdentityLimit('identity_rate_limited', 60, 'direct')
    await expect(send('second')).rejects.toMatchObject({ code: 'identity_rate_limited' })
    forgetIdentityLimit()
    await send('third')
    expect(fetchImpl.mock.calls[4][1].headers['Idempotency-Key']).toBe('first')
  })

  it('reports it once as its own action', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(limited({}))
    await expect(
      platformFetch({
        method: 'POST',
        path: '/deposits',
        body: {},
        partySession: 'tps_1',
        idempotencyKey: 'idem-3',
        baseUrl: BASE,
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'identity_rate_limited' })
    expect(captureBusinessError).toHaveBeenCalledTimes(1)
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(TucopRampError),
      expect.objectContaining({
        action: 'ramp_identity_limited',
        errorCode: 'identity_rate_limited',
      })
    )
  })
})
