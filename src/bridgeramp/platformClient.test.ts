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
  openWalletPartySession,
  platformFetch,
  revokePartySession,
} from 'src/bridgeramp/platformClient'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { TucopRampError } from 'src/tucopramp/types'

jest.mock('src/utils/Logger')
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
