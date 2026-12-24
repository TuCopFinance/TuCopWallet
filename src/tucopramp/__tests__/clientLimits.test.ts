import type { TFunction } from 'i18next'
import { Address } from 'viem'
import { platformFetch } from 'src/bridgeramp/platformClient'
import { tucopRampFetch } from 'src/tucopramp/client'
import {
  ClientLimitsResponse,
  clientLimitCopyForCode,
  clientLimitErrorMessage,
  fetchClientLimits,
  levelLabel,
  nextLevelHint,
  visibleHalf,
} from 'src/tucopramp/clientLimits'
import {
  ClientLimitError,
  clearClientLimitErrors,
  lastClientLimitError,
  parseClientLimitError,
} from 'src/tucopramp/clientLimitErrors'
import { KeychainAccounts } from 'src/web3/KeychainAccounts'

jest.mock('src/utils/Logger')
jest.mock('src/fiatconnect/clients', () => ({
  getSiweSigningFunction: jest.fn(),
}))
jest.mock('src/utils/time', () => ({
  formatFeedTime: jest.fn((ms: number) => `local:${new Date(ms).toISOString()}`),
}))

const BASE = 'https://proxy.test/api/tucopramp'
const WALLET = '0xAbC0000000000000000000000000000000000001' as Address

// Fake t: the key, plus its params when there are any.
const t = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}${JSON.stringify(params)}` : key) as unknown as TFunction

function response(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function fakeKeychain(signed: string[]): KeychainAccounts {
  return {
    isUnlocked: () => true,
    unlock: async () => true,
    getViemAccount: () => ({
      address: WALLET,
      signMessage: async ({ message }: { message: string }) => {
        signed.push(message)
        return '0xsig'
      },
    }),
  } as unknown as KeychainAccounts
}

const LIMITS: ClientLimitsResponse = {
  enabled: true,
  p2p: {
    level: 1,
    level_name: 'nuevo',
    manual: false,
    blocked: false,
    next_level: {
      level: 2,
      name: 'confiable',
      missing: { completed_operations: 5, days: 30, incident_free_days: 0 },
      verified_shortcut: true,
    },
    services: {
      p2p_onramp: {
        currency: 'COP',
        available: true,
        min_per_operation: '100000',
        max_per_operation: '500000',
        day: { limit: '1000000', used: '0', remaining: '1000000' },
        month: { limit: '2000000', used: '0', remaining: '2000000' },
        open_operations: { limit: 1, current: 0 },
      },
    },
  },
  direct: null,
}

const DETAIL: ClientLimitError = {
  check: 'day',
  service: 'withdraw',
  currency: 'USDC',
  level: 2,
  limit: '500',
  remaining: '120.5',
  resets_at: '2026-12-11T05:00:00.000Z',
}

beforeEach(() => {
  clearClientLimitErrors()
})

describe('fetchClientLimits', () => {
  it('signs the P2P half over /client-limits and hits the proxy base', async () => {
    const signed: string[] = []
    const fetchImpl = jest.fn().mockResolvedValue(response(200, LIMITS))
    const result = await fetchClientLimits({
      p2p: { walletAddress: WALLET, keychainAccounts: fakeKeychain(signed) },
      baseUrl: BASE,
      fetchImpl,
      now: () => 1_765_000_000_000,
      nonce: () => 'nonce0000000000000001',
    })

    expect(result).toEqual(LIMITS)
    expect(signed).toEqual([
      `TuCOPRamp:GET:/client-limits:${WALLET.toLowerCase()}:1765000000::nonce0000000000000001`,
    ])
    expect(fetchImpl).toHaveBeenCalledWith(`${BASE}/client-limits`, {
      method: 'GET',
      headers: {
        'X-Wallet-Address': WALLET.toLowerCase(),
        'X-Wallet-Timestamp': '1765000000',
        'X-Wallet-Nonce': 'nonce0000000000000001',
        'X-Wallet-Signature': '0xsig',
      },
      body: undefined,
    })
  })

  it('sends only the party session for the Direct half', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200, { ...LIMITS, p2p: null }))
    await fetchClientLimits({ partySession: 'tps_abc', baseUrl: BASE, fetchImpl })
    expect(fetchImpl).toHaveBeenCalledWith(`${BASE}/client-limits`, {
      method: 'GET',
      headers: { 'X-TuCOPRamp-Party-Session': 'tps_abc' },
      body: undefined,
    })
  })

  it('sends both credentials together', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200, LIMITS))
    await fetchClientLimits({
      p2p: { walletAddress: WALLET, keychainAccounts: fakeKeychain([]) },
      partySession: 'tps_abc',
      baseUrl: BASE,
      fetchImpl,
    })
    const headers = fetchImpl.mock.calls[0][1].headers
    expect(headers['X-TuCOPRamp-Party-Session']).toBe('tps_abc')
    expect(headers['X-Wallet-Signature']).toBe('0xsig')
  })

  it('does not call without a credential', async () => {
    const fetchImpl = jest.fn()
    expect(await fetchClientLimits({ baseUrl: BASE, fetchImpl })).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('throws the backend error (the card hides on it)', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(response(401, { code: 'party_session_invalid', status: 401 }))
    await expect(
      fetchClientLimits({ partySession: 'tps_dead', baseUrl: BASE, fetchImpl })
    ).rejects.toMatchObject({ code: 'party_session_invalid', httpStatus: 401 })
  })

  it('still refuses other non-/p2p paths', async () => {
    await expect(
      tucopRampFetch({ method: 'GET', upstreamPath: '/limits', skipWalletAuth: true })
    ).rejects.toThrow('upstreamPath must start with "/p2p/"')
  })
})

describe('visibleHalf', () => {
  it('hides everything while the flag is off', () => {
    expect(visibleHalf({ enabled: false, p2p: null, direct: null }, 'p2p')).toBeNull()
    expect(visibleHalf({ ...LIMITS, enabled: false }, 'p2p')).toBeNull()
  })

  it('returns the half only when it came back', () => {
    expect(visibleHalf(LIMITS, 'p2p')).toBe(LIMITS.p2p)
    expect(visibleHalf(LIMITS, 'direct')).toBeNull()
    expect(visibleHalf(null, 'p2p')).toBeNull()
  })
})

describe('client limit errors', () => {
  const body = {
    code: 'client_limit_exceeded',
    check: 'month',
    service: 'p2p_offramp',
    currency: 'COP',
    level: 1,
    limit: '2000000',
    remaining: '150000',
    resets_at: '2027-01-01T05:00:00.000Z',
  }

  it('parses the 409 body and ignores anything else', () => {
    expect(parseClientLimitError(body)).toEqual({
      check: 'month',
      service: 'p2p_offramp',
      currency: 'COP',
      level: 1,
      limit: '2000000',
      remaining: '150000',
      resets_at: '2027-01-01T05:00:00.000Z',
    })
    expect(parseClientLimitError({ ...body, code: 'integrator_limit_exceeded' })).toBeNull()
    expect(parseClientLimitError({ ...body, check: 'weekly' })).toBeNull()
    expect(parseClientLimitError({ ...body, service: 'swap' })).toBeNull()
    expect(parseClientLimitError(null)).toBeNull()
  })

  it('keeps the detail of a P2P refusal for the screen', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(409, body))
    await expect(
      tucopRampFetch({
        method: 'POST',
        upstreamPath: '/p2p/offramp/quote',
        body: {},
        skipWalletAuth: true,
        baseUrl: BASE,
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'client_limit_exceeded' })
    expect(lastClientLimitError('p2p_offramp')?.remaining).toBe('150000')
    expect(lastClientLimitError('p2p_onramp')).toBeNull()
  })

  it('keeps the detail of a Direct refusal for the screen', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        response(409, { ...body, service: 'withdraw', currency: 'USDC', check: 'unavailable' })
      )
    await expect(
      platformFetch({ method: 'POST', path: '/withdrawals', baseUrl: BASE, fetchImpl })
    ).rejects.toMatchObject({ code: 'client_limit_exceeded' })
    expect(lastClientLimitError('withdraw')?.check).toBe('unavailable')
  })

  it('drops older details when a refusal cannot be read', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(409, body))
      .mockResolvedValueOnce(response(409, { code: 'client_limit_exceeded', check: 'weekly' }))
    const call = () =>
      tucopRampFetch({
        method: 'GET',
        upstreamPath: '/p2p/me',
        skipWalletAuth: true,
        baseUrl: BASE,
        fetchImpl,
      }).catch(() => undefined)
    await call()
    expect(lastClientLimitError('p2p_offramp')).not.toBeNull()
    await call()
    expect(lastClientLimitError('p2p_offramp')).toBeNull()
  })
})

describe('a bare client_limit_exceeded (wallet not proven to be the document)', () => {
  const services = ['p2p_onramp', 'p2p_offramp', 'pay', 'withdraw', 'deposit'] as const

  it('keeps no detail and shows the generic level copy, with no amounts or reset time', async () => {
    const p2pFetch = jest
      .fn()
      .mockResolvedValueOnce(
        response(409, {
          code: 'client_limit_exceeded',
          check: 'day',
          service: 'p2p_offramp',
          currency: 'COP',
          level: 2,
          limit: '1000000',
          remaining: '0',
          resets_at: '2026-12-25T05:00:00Z',
        })
      )
      .mockResolvedValueOnce(response(409, { code: 'client_limit_exceeded' }))
    const p2pCall = () =>
      tucopRampFetch({
        method: 'GET',
        upstreamPath: '/p2p/me',
        skipWalletAuth: true,
        baseUrl: BASE,
        fetchImpl: p2pFetch,
      }).catch(() => undefined)
    await p2pCall()
    expect(lastClientLimitError('p2p_offramp')).not.toBeNull()
    await p2pCall()

    const directFetch = jest
      .fn()
      .mockResolvedValue(response(409, { code: 'client_limit_exceeded', status: 409 }))
    await platformFetch({
      method: 'POST',
      path: '/deposits',
      baseUrl: BASE,
      fetchImpl: directFetch,
    }).catch(() => undefined)

    for (const service of services) {
      expect(lastClientLimitError(service)).toBeNull()
      const copy = clientLimitCopyForCode(t, 'client_limit_exceeded', service)
      expect(copy).toBe('clientLimits.errors.generic')
      expect(copy).not.toMatch(/resetsAt|undefined|\b0\b/)
    }
  })

  it('reads a bare body as no detail', () => {
    expect(parseClientLimitError({ code: 'client_limit_exceeded' })).toBeNull()
    expect(
      parseClientLimitError({ code: 'client_limit_exceeded', check: 'day', service: 'pay' })
    ).toMatchObject({ level: null, limit: null, remaining: null, resets_at: null })
    expect(
      clientLimitErrorMessage(t, {
        check: 'day',
        service: 'pay',
        currency: 'USDC',
        level: null,
        limit: null,
        remaining: null,
        resets_at: null,
      })
    ).toBe('clientLimits.errors.generic')
  })
})

describe('contract v3 fields on the 409', () => {
  const body = {
    code: 'client_limit_exceeded',
    check: 'day',
    service: 'withdraw',
    currency: 'USDC',
    level: 2,
    limit: '500',
    remaining: '0',
    resets_at: '2026-12-12T05:00:00.000Z',
  }

  it('reads limit_kind and paused_until when present', () => {
    expect(
      parseClientLimitError({
        ...body,
        limit_kind: 'soft',
        paused_until: '2026-12-12T05:00:00.000Z',
      })
    ).toMatchObject({ limit_kind: 'soft', paused_until: '2026-12-12T05:00:00.000Z' })
  })

  it('leaves them out when missing or unknown', () => {
    const parsed = parseClientLimitError({ ...body, limit_kind: 'weird' })
    expect(parsed).not.toHaveProperty('limit_kind')
    expect(parsed).not.toHaveProperty('paused_until')
  })

  it('says the service is paused until the date, not refused', () => {
    const detail = parseClientLimitError({ ...body, paused_until: '2026-12-12T05:00:00.000Z' })
    expect(clientLimitErrorMessage(t, detail)).toBe(
      'clientLimits.errors.paused{"time":"local:2026-12-12T05:00:00.000Z"}'
    )
  })
})

describe('clientLimitErrorMessage', () => {
  it.each([
    ['blocked', 'clientLimits.errors.blocked'],
    ['unavailable', 'clientLimits.errors.unavailable'],
  ] as const)('%s has no amounts', (check, key) => {
    expect(
      clientLimitErrorMessage(t, {
        ...DETAIL,
        check,
        limit: null,
        remaining: null,
        resets_at: null,
      })
    ).toBe(key)
  })

  it('names the minimum and maximum in the right currency', () => {
    expect(
      clientLimitErrorMessage(t, {
        ...DETAIL,
        check: 'below_minimum',
        currency: 'COP',
        limit: '100000',
        resets_at: null,
      })
    ).toBe(
      'clientLimits.errors.below_minimum{"limit":"bridgeramp.units.pesos{\\"amount\\":\\"100,000\\"}"}'
    )
    expect(clientLimitErrorMessage(t, { ...DETAIL, check: 'above_maximum', resets_at: null })).toBe(
      'clientLimits.errors.above_maximum{"limit":"bridgeramp.units.dollars{\\"amount\\":\\"500.00\\"}"}'
    )
  })

  it('gives the limit, what is left and the local reset time for day and month', () => {
    const day = clientLimitErrorMessage(t, DETAIL)
    expect(day).toContain('clientLimits.errors.day')
    expect(day).toContain('500.00')
    expect(day).toContain('120.50')
    expect(day).toContain('clientLimits.errors.resetsAt{"time":"local:2026-12-11T05:00:00.000Z"}')

    const month = clientLimitErrorMessage(t, {
      ...DETAIL,
      check: 'month',
      currency: 'COP',
      limit: '2000000',
      remaining: '0',
      resets_at: null,
    })
    expect(month).toBe(
      'clientLimits.errors.month{"limit":"bridgeramp.units.pesos{\\"amount\\":\\"2,000,000\\"}","remaining":"bridgeramp.units.pesos{\\"amount\\":\\"0\\"}"}'
    )
  })

  it('counts open operations', () => {
    expect(
      clientLimitErrorMessage(t, {
        ...DETAIL,
        check: 'open_operations',
        limit: '1',
        remaining: null,
        resets_at: null,
      })
    ).toBe('clientLimits.errors.open_operations{"count":1}')
  })

  it('sends identity mismatches to support', () => {
    expect(
      clientLimitErrorMessage(t, {
        ...DETAIL,
        check: 'identity_mismatch',
        limit: null,
        remaining: null,
        resets_at: null,
      })
    ).toBe('clientLimits.errors.identity_mismatch')
  })

  it.each(['service_paused', 'capacity_reached'] as const)(
    '%s says when it reopens without blaming the person',
    (check) => {
      expect(clientLimitErrorMessage(t, { ...DETAIL, check })).toBe(
        `clientLimits.errors.${check}{"time":"local:2026-12-11T05:00:00.000Z"}`
      )
      expect(clientLimitErrorMessage(t, { ...DETAIL, check, resets_at: null })).toBe(
        `clientLimits.errors.${check}NoTime`
      )
    }
  )

  it('falls back to the generic level copy without detail', () => {
    expect(clientLimitErrorMessage(t, null)).toBe('clientLimits.errors.generic')
    expect(
      clientLimitErrorMessage(t, { ...DETAIL, check: 'day', limit: null, resets_at: null })
    ).toBe('clientLimits.errors.generic')
  })
})

describe('clientLimitCopyForCode', () => {
  it('maps the two client limit codes and leaves the rest to the caller', async () => {
    expect(clientLimitCopyForCode(t, 'client_limits_unavailable', 'pay')).toBe(
      'clientLimits.errors.unavailableCheck'
    )
    expect(clientLimitCopyForCode(t, 'client_limit_exceeded', 'deposit')).toBe(
      'clientLimits.errors.generic'
    )
    expect(clientLimitCopyForCode(t, 'integrator_limit_exceeded', 'deposit')).toBeNull()
    expect(clientLimitCopyForCode(t, null, 'deposit')).toBeNull()

    const fetchImpl = jest.fn().mockResolvedValue(
      response(409, {
        code: 'client_limit_exceeded',
        check: 'blocked',
        service: 'deposit',
        currency: 'USDC',
        level: 1,
        limit: null,
        remaining: null,
      })
    )
    await platformFetch({ method: 'POST', path: '/deposits', baseUrl: BASE, fetchImpl }).catch(
      () => undefined
    )
    expect(clientLimitCopyForCode(t, 'client_limit_exceeded', 'deposit')).toBe(
      'clientLimits.errors.blocked'
    )
  })
})

describe('level copy', () => {
  it('maps level ids to copy', () => {
    expect(levelLabel(t, 'nuevo', 1)).toBe('clientLimits.levels.nuevo')
    expect(levelLabel(t, 'basico', 2)).toBe('clientLimits.levels.basico')
    expect(levelLabel(t, 'comercio', 4)).toBe('clientLimits.levels.comercio')
    expect(levelLabel(t, 'vip', 9)).toBe('clientLimits.levels.unknown{"level":9}')
  })

  it('lists what is missing for the next level', () => {
    expect(nextLevelHint(t, LIMITS.p2p!.next_level)).toBe(
      'clientLimits.nextLevel.missingOrVerify{"missing":"clientLimits.missing.operations{\\"count\\":5}clientLimits.missing.andclientLimits.missing.days{\\"count\\":30}","level":"clientLimits.levels.confiable"}'
    )
    expect(
      nextLevelHint(t, {
        level: 3,
        name: 'frecuente',
        missing: { completed_operations: 0, days: 0, incident_free_days: 10 },
        verified_shortcut: false,
      })
    ).toBe(
      'clientLimits.nextLevel.missing{"missing":"clientLimits.missing.incidentFreeDays{\\"count\\":10}","level":"clientLimits.levels.frecuente"}'
    )
    expect(
      nextLevelHint(t, {
        level: 2,
        name: 'confiable',
        missing: { completed_operations: 0, days: 0, incident_free_days: 0 },
        verified_shortcut: true,
      })
    ).toBe('clientLimits.nextLevel.verifyOnly{"level":"clientLimits.levels.confiable"}')
    expect(nextLevelHint(t, null)).toBeNull()
  })
})
