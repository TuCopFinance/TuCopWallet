import crypto from 'crypto'
import { Address } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { FetchImpl, signTucopRampRequest, tucopRampFetch } from 'src/tucopramp/client'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { TucopRampError } from 'src/tucopramp/types'
import { KeychainAccounts } from 'src/web3/KeychainAccounts'
import { forgetIdentityLimit, isIdentityLimitLocked } from 'src/tucopramp/identityLimit'

jest.mock('src/sentry/captureBusinessError', () => ({
  captureBusinessError: jest.fn(),
}))

const TEST_BASE_URL = 'https://proxy.example/api/tucopramp'
const TEST_WALLET = '0xabc0000000000000000000000000000000000000' as Address

type FetchMock = jest.MockedFunction<FetchImpl>

// Test-double keychainAccounts: signMessage is exercised, all the other surface
// area (unlock, getPassword, etc) is short-circuited so the test stays focused
// on the canonical string + header wiring.
function makeFakeKeychainAccounts(signature: string): KeychainAccounts {
  return {
    getAccounts: () => [TEST_WALLET],
    isUnlocked: () => true,
    unlock: async () => true,
    getViemAccount: () => ({
      address: TEST_WALLET,
      signMessage: async (_args: { message: string }) => signature,
    }),
  } as unknown as KeychainAccounts
}

describe('signTucopRampRequest', () => {
  it('produces canonical GET with empty body hash', async () => {
    const kc = makeFakeKeychainAccounts('0xdead')
    const res = await signTucopRampRequest({
      method: 'GET',
      upstreamPath: '/p2p/banks',
      walletAddress: TEST_WALLET,
      keychainAccounts: kc,
      now: () => 1_755_566_400_000,
      nonce: () => 'nonce0000000000000001',
    })
    expect(res.canonical).toBe(
      'TuCOPRamp:GET:/p2p/banks:0xabc0000000000000000000000000000000000000:1755566400::nonce0000000000000001'
    )
    // 7 parts (prefix, method, path, address, timestamp, body hash, nonce);
    // the body hash is empty for GET, so two colons sit together.
    expect(res.canonical.split(':')).toHaveLength(7)
    expect(res.canonical.split(':')[5]).toBe('')
    expect(res.nonce).toBe('nonce0000000000000001')
    expect(res.timestamp).toBe('1755566400')
    expect(res.signature).toBe('0xdead')
  })

  it('produces canonical POST with sha256(body) as lowercase hex', async () => {
    const kc = makeFakeKeychainAccounts('0xsig')
    const body = JSON.stringify({ gross_amount_cop: 250_000, cedula: '1234567890' })
    const expectedHash = crypto.createHash('sha256').update(body).digest('hex')
    const res = await signTucopRampRequest({
      method: 'POST',
      upstreamPath: '/p2p/offramp/quote',
      body,
      walletAddress: TEST_WALLET,
      keychainAccounts: kc,
      now: () => 1_755_566_400_000,
      nonce: () => 'nonce0000000000000002',
    })
    expect(res.canonical).toBe(
      `TuCOPRamp:POST:/p2p/offramp/quote:${TEST_WALLET}:1755566400:${expectedHash}:nonce0000000000000002`
    )
  })

  it('draws a fresh 32-hex nonce per signature by default', async () => {
    const kc = makeFakeKeychainAccounts('0xsig')
    const sign = () =>
      signTucopRampRequest({
        method: 'GET',
        upstreamPath: '/p2p/orders',
        walletAddress: TEST_WALLET,
        keychainAccounts: kc,
      })
    const [a, b] = await Promise.all([sign(), sign()])
    expect(a.nonce).toMatch(/^[0-9a-f]{32}$/)
    expect(a.nonce).not.toBe(b.nonce)
  })

  // The worked examples published in TuCOPRamp's P2P guide, signed with its
  // throwaway key: the signer must reproduce them byte for byte.
  describe('TuCOPRamp worked examples', () => {
    const PK = '0xa3b7cb00f00ae195e08569915d28a6a4d0ef91a99c6e78d1a7ffc2df5fa7994b'
    const account = privateKeyToAccount(PK)
    const kc = {
      isUnlocked: () => true,
      getViemAccount: () => account,
    } as unknown as KeychainAccounts
    const now = () => 1_794_841_200_000

    it('POST with a JSON body', async () => {
      const res = await signTucopRampRequest({
        method: 'POST',
        upstreamPath: '/p2p/offramp/quote',
        body: '{"gross_amount_cop":200000,"payout_method":"bre_b_key","cedula":"1017123456","document_type":"CC"}',
        walletAddress: account.address,
        keychainAccounts: kc,
        now,
        nonce: () => 'b3f1c2d4e5a60718293a4b5c6d7e8f90',
      })
      expect(res.signature).toBe(
        '0x99afb602af157e6aa0fa908df25a9557b4528879adec63ff601393b893f2727708f8747507369a6013738e289dfe137b2e9f5238d2e5dfd06a5da8e1923030b91b'
      )
    })

    it('GET leaves the body hash empty', async () => {
      const res = await signTucopRampRequest({
        method: 'GET',
        upstreamPath: '/p2p/orders',
        walletAddress: account.address,
        keychainAccounts: kc,
        now,
        nonce: () => '7Qm2xV9cK4tLw8pRz1NbY6aD',
      })
      expect(res.signature).toBe(
        '0x706ac876b7a6c9c21f980745dab2da7a91c863f5c6577a1d237b868bcd537cdb122da5698a476cd0be394731feb3b2635f1cae4e6bff631913849e959a64cc0d1c'
      )
    })

    it('POST without a body hashes zero bytes', async () => {
      const res = await signTucopRampRequest({
        method: 'POST',
        upstreamPath: '/p2p/orders/4f0c8f0e-6a55-4d0b-9a63-0d1f3f1f5a10/cancel',
        walletAddress: account.address,
        keychainAccounts: kc,
        now,
        nonce: () => 'c0ffee00c0ffee00c0ffee00c0ffee01',
      })
      expect(res.signature).toBe(
        '0x191c52c30f24bbcebdf8a15f90e7c121ba1a2b8fd3cf01fe7618604d9c415d35742eeb2db690c9934835786fe4431a2ebd6b18957fdb275a0c0276f54a0b66931c'
      )
    })

    it('proof upload signs the file hash', async () => {
      const res = await signTucopRampRequest({
        method: 'POST',
        upstreamPath: '/p2p/orders/4f0c8f0e-6a55-4d0b-9a63-0d1f3f1f5a10/proof',
        contentSha256: '7ee14e915e73fa50f5249cee729f908661e0b91eebd627b73153f2840e39de74',
        walletAddress: account.address,
        keychainAccounts: kc,
        now,
        nonce: () => 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
      })
      expect(res.signature).toBe(
        '0x15c8c9267332fbbe8b9553634f29c3cb5944001a3b713b4757680c1339be58716c70695e73a216dd596d0af1dba10bbdfeb2274d98255555094bf84be9a6dc091c'
      )
    })
  })

  it('throws when upstreamPath is the proxy-prefixed one (Pattern B invariant guard)', async () => {
    const kc = makeFakeKeychainAccounts('0xsig')
    await expect(
      signTucopRampRequest({
        method: 'GET',
        upstreamPath: '/api/tucopramp/p2p/banks',
        walletAddress: TEST_WALLET,
        keychainAccounts: kc,
      })
    ).rejects.toThrow(/must start with "\/p2p\/"/)
  })

  it('re-signs and retries exactly once on 401 signature_expired', async () => {
    const kc = makeFakeKeychainAccounts('0xsig')
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'signature_expired', status: 401 }), { status: 401 })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    const result = await tucopRampFetch<{ ok: boolean }>({
      method: 'GET',
      upstreamPath: '/p2p/users/me',
      walletAddress: TEST_WALLET,
      keychainAccounts: kc,
      baseUrl: TEST_BASE_URL,
      fetchImpl,
    })
    expect(result).toEqual({ ok: true })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('re-signs signature_replayed once with a new nonce', async () => {
    const kc = makeFakeKeychainAccounts('0xsig')
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'signature_replayed', status: 401 }), { status: 401 })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    await tucopRampFetch({
      method: 'GET',
      upstreamPath: '/p2p/users/me',
      walletAddress: TEST_WALLET,
      keychainAccounts: kc,
      baseUrl: TEST_BASE_URL,
      fetchImpl,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    const nonceOf = (call: number) =>
      new Headers(fetchImpl.mock.calls[call][1].headers).get('X-Wallet-Nonce')
    expect(nonceOf(0)).toMatch(/^[0-9a-f]{32}$/)
    expect(nonceOf(1)).not.toBe(nonceOf(0))
  })

  describe('signed read retries', () => {
    beforeAll(() => {
      jest.useRealTimers()
    })
    afterAll(() => {
      jest.useFakeTimers()
    })

    it('retries a signed read after a 5xx with a fresh nonce', async () => {
      const kc = makeFakeKeychainAccounts('0xsig')
      const nonces = ['nonce000000000000001', 'nonce000000000000002']
      const fetchImpl = jest
        .fn()
        .mockResolvedValueOnce(new Response('boom', { status: 503 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
      const result = await tucopRampFetch<{ ok: boolean }>({
        method: 'GET',
        upstreamPath: '/p2p/users/me',
        walletAddress: TEST_WALLET,
        keychainAccounts: kc,
        baseUrl: TEST_BASE_URL,
        fetchImpl,
        nonce: () => nonces.shift()!,
      })
      expect(result).toEqual({ ok: true })
      expect(fetchImpl).toHaveBeenCalledTimes(2)
      const sent = fetchImpl.mock.calls.map(
        ([, init]) => (init.headers as Record<string, string>)['X-Wallet-Nonce']
      )
      expect(sent).toEqual(['nonce000000000000001', 'nonce000000000000002'])
    })

    it('retries a signed read after a network error, at most twice', async () => {
      const kc = makeFakeKeychainAccounts('0xsig')
      const fetchImpl = jest.fn().mockRejectedValue(new Error('network down'))
      await expect(
        tucopRampFetch({
          method: 'GET',
          upstreamPath: '/p2p/users/me',
          walletAddress: TEST_WALLET,
          keychainAccounts: kc,
          baseUrl: TEST_BASE_URL,
          fetchImpl,
        })
      ).rejects.toThrow('network down')
      expect(fetchImpl).toHaveBeenCalledTimes(3)
    })

    it('never retries a signed mutation', async () => {
      const kc = makeFakeKeychainAccounts('0xsig')
      const fetchImpl = jest.fn().mockResolvedValue(new Response('boom', { status: 503 }))
      await expect(
        tucopRampFetch({
          method: 'POST',
          upstreamPath: '/p2p/orders',
          body: { a: 1 },
          walletAddress: TEST_WALLET,
          keychainAccounts: kc,
          baseUrl: TEST_BASE_URL,
          fetchImpl,
          idempotencyKey: 'k1',
        })
      ).rejects.toMatchObject({ httpStatus: 503 })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    })

    it('does not retry a service pause and reports it', async () => {
      const kc = makeFakeKeychainAccounts('0xsig')
      const fetchImpl = jest
        .fn()
        .mockImplementation(
          async () => new Response(JSON.stringify({ code: 'service_paused' }), { status: 503 })
        )
      await expect(
        tucopRampFetch({
          method: 'GET',
          upstreamPath: '/p2p/users/me',
          walletAddress: TEST_WALLET,
          keychainAccounts: kc,
          baseUrl: TEST_BASE_URL,
          fetchImpl,
        })
      ).rejects.toMatchObject({ code: 'service_paused' })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(captureBusinessError).toHaveBeenCalledWith(
        expect.any(TucopRampError),
        expect.objectContaining({
          feature: 'tucopramp',
          action: 'ramp_service_refused',
          errorCode: 'service_paused',
        })
      )
    })

    it('does not retry the operator kill switch', async () => {
      const kc = makeFakeKeychainAccounts('0xsig')
      const fetchImpl = jest
        .fn()
        .mockImplementation(
          async () => new Response(JSON.stringify({ code: 'proxy_disabled' }), { status: 503 })
        )
      await expect(
        tucopRampFetch({
          method: 'GET',
          upstreamPath: '/p2p/users/me',
          walletAddress: TEST_WALLET,
          keychainAccounts: kc,
          baseUrl: TEST_BASE_URL,
          fetchImpl,
        })
      ).rejects.toMatchObject({ code: 'proxy_disabled' })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    })
  })

  it('does not retry signature_expired more than once', async () => {
    const kc = makeFakeKeychainAccounts('0xsig')
    // Fresh Response per call: a shared instance's body can only be read once.
    const fetchImpl = jest
      .fn()
      .mockImplementation(
        async () =>
          new Response(JSON.stringify({ code: 'signature_expired', status: 401 }), { status: 401 })
      )
    await expect(
      tucopRampFetch({
        method: 'GET',
        upstreamPath: '/p2p/users/me',
        walletAddress: TEST_WALLET,
        keychainAccounts: kc,
        baseUrl: TEST_BASE_URL,
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'signature_expired' })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('never signs a versioned path (the upstream /v1 prefix is gone for good)', async () => {
    // TuCOPRamp removed the /v1 prefix with no redirect (2026-10, PRs #245
    // and #249): a canonical string carrying /v1 produces a signature the
    // server can never verify, because it signs over the path as received.
    const kc = makeFakeKeychainAccounts('0xsig')
    await expect(
      signTucopRampRequest({
        method: 'GET',
        upstreamPath: '/v1/p2p/banks',
        walletAddress: TEST_WALLET,
        keychainAccounts: kc,
      })
    ).rejects.toThrow(/must start with "\/p2p\/"/)
    const res = await signTucopRampRequest({
      method: 'GET',
      upstreamPath: '/p2p/users/me',
      walletAddress: TEST_WALLET,
      keychainAccounts: kc,
      now: () => 1_755_566_400_000,
    })
    expect(res.canonical).toContain(':/p2p/users/me:')
    expect(res.canonical).not.toContain('/v1')
  })

  it('lowercases the wallet address in the canonical string', async () => {
    const kc = makeFakeKeychainAccounts('0xsig')
    const upper = '0xABC0000000000000000000000000000000000000' as Address
    const res = await signTucopRampRequest({
      method: 'GET',
      upstreamPath: '/p2p/users/me',
      walletAddress: upper,
      keychainAccounts: kc,
      now: () => 1_755_566_400_000,
    })
    expect(res.canonical).toContain(':0xabc0000000000000000000000000000000000000:')
    expect(res.canonical).not.toContain('0xABC')
  })
})

describe('tucopRampFetch', () => {
  it('GET with skipWalletAuth omits wallet headers and parses JSON', async () => {
    const fetchMock: FetchMock = jest.fn(
      async (_url, _init) =>
        new Response(JSON.stringify({ banks: [{ code: 'BAN' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    )
    const res = await tucopRampFetch<{ banks: unknown[] }>({
      method: 'GET',
      upstreamPath: '/p2p/banks',
      skipWalletAuth: true,
      baseUrl: TEST_BASE_URL,
      fetchImpl: fetchMock,
    })
    expect(res.banks).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${TEST_BASE_URL}/p2p/banks`)
    const headers = new Headers(init?.headers)
    expect(headers.get('X-Wallet-Address')).toBeNull()
    expect(headers.get('X-Wallet-Signature')).toBeNull()
    expect(headers.get('X-Wallet-Timestamp')).toBeNull()
  })

  it('POST with body signs and attaches all 3 wallet headers', async () => {
    const kc = makeFakeKeychainAccounts('0xdeadbeef')
    let receivedBody: string | undefined
    const fetchMock: FetchMock = jest.fn(async (_url, init) => {
      receivedBody = init?.body as string
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    })
    const body = { gross_amount_cop: 250_000, cedula: '1234567890' }
    await tucopRampFetch({
      method: 'POST',
      upstreamPath: '/p2p/offramp/quote',
      body,
      walletAddress: TEST_WALLET,
      keychainAccounts: kc,
      baseUrl: TEST_BASE_URL,
      fetchImpl: fetchMock,
      now: () => 1_755_566_400_000,
    })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${TEST_BASE_URL}/p2p/offramp/quote`)
    expect(receivedBody).toBe(JSON.stringify(body))
    const headers = new Headers(init?.headers)
    expect(headers.get('X-Wallet-Address')).toBe(TEST_WALLET)
    expect(headers.get('X-Wallet-Timestamp')).toBe('1755566400')
    expect(headers.get('X-Wallet-Signature')).toBe('0xdeadbeef')
    expect(headers.get('Content-Type')).toBe('application/json')
  })

  it('adds Idempotency-Key when provided', async () => {
    const kc = makeFakeKeychainAccounts('0xsig')
    const fetchMock: FetchMock = jest.fn(
      async (_url, _init) =>
        new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    )
    await tucopRampFetch({
      method: 'POST',
      upstreamPath: '/p2p/offramp/orders',
      body: { ok: true },
      walletAddress: TEST_WALLET,
      keychainAccounts: kc,
      idempotencyKey: 'idem-abc',
      baseUrl: TEST_BASE_URL,
      fetchImpl: fetchMock,
    })
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers)
    expect(headers.get('Idempotency-Key')).toBe('idem-abc')
  })

  it('throws TucopRampError with httpStatus + code + request_id on 4xx', async () => {
    const fetchMock: FetchMock = jest.fn(
      async (_url, _init) =>
        new Response(
          JSON.stringify({
            type: 'https://tucopramp.xyz/errors/invalid_api_key',
            title: 'Invalid API key',
            status: 401,
            code: 'invalid_api_key',
            detail: 'The provided key is invalid.',
            request_id: 'req_abc',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
    )
    let caught: TucopRampError | undefined
    try {
      await tucopRampFetch({
        method: 'GET',
        upstreamPath: '/p2p/banks',
        skipWalletAuth: true,
        baseUrl: TEST_BASE_URL,
        fetchImpl: fetchMock,
      })
    } catch (e) {
      caught = e as TucopRampError
    }
    expect(caught).toBeInstanceOf(TucopRampError)
    expect(caught?.httpStatus).toBe(401)
    expect(caught?.code).toBe('invalid_api_key')
    expect(caught?.request_id).toBe('req_abc')
    expect(caught?.message).toBe('The provided key is invalid.')
    expect(caught?.envelope.type).toBe('https://tucopramp.xyz/errors/invalid_api_key')
  })

  it('parses Retry-After on 429', async () => {
    const fetchMock: FetchMock = jest.fn(
      async (_url, _init) =>
        new Response(JSON.stringify({ code: 'rate_limited_wallet' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '30' },
        })
    )
    let caught: TucopRampError | undefined
    try {
      await tucopRampFetch({
        method: 'GET',
        upstreamPath: '/p2p/banks',
        skipWalletAuth: true,
        baseUrl: TEST_BASE_URL,
        fetchImpl: fetchMock,
      })
    } catch (e) {
      caught = e as TucopRampError
    }
    expect(caught?.httpStatus).toBe(429)
    expect(caught?.retryAfterSeconds).toBe(30)
  })

  it('wraps non-JSON error bodies in a synthetic envelope', async () => {
    const fetchMock: FetchMock = jest.fn(
      async (_url, _init) =>
        new Response('gateway boom', {
          status: 502,
          headers: { 'Content-Type': 'text/plain' },
        })
    )
    let caught: TucopRampError | undefined
    try {
      await tucopRampFetch({
        method: 'GET',
        upstreamPath: '/p2p/banks',
        skipWalletAuth: true,
        baseUrl: TEST_BASE_URL,
        fetchImpl: fetchMock,
      })
    } catch (e) {
      caught = e as TucopRampError
    }
    expect(caught?.httpStatus).toBe(502)
    expect(caught?.code).toBe('http_502')
  })

  it('reads the code from error_code on legacy P2P bodies (409 idempotency_key_reuse)', async () => {
    const fetchMock: FetchMock = jest.fn(
      async (_url, _init) =>
        new Response(
          JSON.stringify({ error_code: 'idempotency_key_reuse', message: 'Key reused' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        )
    )
    let caught: TucopRampError | undefined
    try {
      await tucopRampFetch({
        method: 'GET',
        upstreamPath: '/p2p/banks',
        skipWalletAuth: true,
        baseUrl: TEST_BASE_URL,
        fetchImpl: fetchMock,
      })
    } catch (e) {
      caught = e as TucopRampError
    }
    expect(caught?.httpStatus).toBe(409)
    expect(caught?.code).toBe('idempotency_key_reuse')
    expect(caught?.message).toBe('Key reused')
  })

  it('throws when a wallet-scoped call omits walletAddress or keychainAccounts', async () => {
    const fetchMock: FetchMock = jest.fn()
    await expect(
      tucopRampFetch({
        method: 'GET',
        upstreamPath: '/p2p/users/me',
        baseUrl: TEST_BASE_URL,
        fetchImpl: fetchMock,
      })
    ).rejects.toThrow(/walletAddress and keychainAccounts required/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('throws when upstreamPath does not start with /p2p/', async () => {
    await expect(
      tucopRampFetch({
        method: 'GET',
        upstreamPath: '/api/tucopramp/p2p/banks',
        skipWalletAuth: true,
        baseUrl: TEST_BASE_URL,
        fetchImpl: jest.fn(),
      })
    ).rejects.toThrow(/must start with "\/p2p\/"/)
  })

  // The 10 codes added to the TucopRampErrorCode union on 2026-09-02 must
  // land on TucopRampError intact. If the client ever adds a code allowlist
  // or normalization step, the widening on line 177 of types.ts would still
  // accept them but this test would fail loudly.
  describe.each([
    'minor_document_not_accepted',
    'cedula_invalid_format',
    'cedula_locked_by_active_order',
    'user_not_found',
    'payout_invalid_shape',
    'idempotency_key_required',
    'proof_signature_invalid',
    'proof_not_found',
    'invalid_upload',
    'internal_error',
  ])('propagates envelope.code=%s intact', (code) => {
    it('surfaces on TucopRampError.code', async () => {
      const fetchMock: FetchMock = jest.fn(
        async (_url, _init) =>
          new Response(JSON.stringify({ code, detail: 'x', request_id: 'req_z' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          })
      )
      let caught: TucopRampError | undefined
      try {
        await tucopRampFetch({
          method: 'GET',
          upstreamPath: '/p2p/banks',
          skipWalletAuth: true,
          baseUrl: TEST_BASE_URL,
          fetchImpl: fetchMock,
        })
      } catch (e) {
        caught = e as TucopRampError
      }
      expect(caught?.code).toBe(code)
      expect(caught?.request_id).toBe('req_z')
    })
  })
})

describe('503 person_check_unavailable on an order create', () => {
  beforeAll(() => {
    jest.useRealTimers()
  })
  afterAll(() => {
    jest.useFakeTimers()
  })

  const unavailable = (retryAfter?: string) =>
    new Response(JSON.stringify({ code: 'person_check_unavailable', request_id: 'req_p' }), {
      status: 503,
      headers: {
        'Content-Type': 'application/json',
        ...(retryAfter ? { 'Retry-After': retryAfter } : {}),
      },
    })
  const created = () =>
    new Response(JSON.stringify({ order_id: 'o1' }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    })

  function create(path: string, answers: Response[], idempotencyKey: string | null = 'key-1') {
    const fetchImpl = jest.fn(async (url: string, _init?: RequestInit) =>
      url.endsWith(path) ? answers.shift()! : new Response('{}', { status: 200 })
    )
    const run = tucopRampFetch({
      method: 'POST',
      upstreamPath: path,
      body: { gross_amount_cop: 150000 },
      idempotencyKey: idempotencyKey ?? undefined,
      walletAddress: TEST_WALLET,
      keychainAccounts: makeFakeKeychainAccounts('0xsig'),
      baseUrl: TEST_BASE_URL,
      fetchImpl,
    })
    const sentKeys = () =>
      fetchImpl.mock.calls
        .filter(([url]) => url.endsWith(path))
        .map(([, init]) => new Headers((init as RequestInit).headers).get('Idempotency-Key'))
    return { run, sentKeys }
  }

  it.each(['/p2p/onramp/orders', '/p2p/offramp/orders'])(
    'retries %s with the same Idempotency-Key',
    async (path) => {
      const { run, sentKeys } = create(path, [unavailable('1'), created()])
      await expect(run).resolves.toEqual({ order_id: 'o1' })
      expect(sentKeys()).toEqual(['key-1', 'key-1'])
    },
    20000
  )

  it('gives up after 3 retries and surfaces the code', async () => {
    const { run, sentKeys } = create('/p2p/onramp/orders', [
      unavailable(),
      unavailable(),
      unavailable(),
      unavailable(),
    ])
    await expect(run).rejects.toMatchObject({ code: 'person_check_unavailable', httpStatus: 503 })
    expect(sentKeys()).toEqual(['key-1', 'key-1', 'key-1', 'key-1'])
  }, 30000)

  it('does not retry when asked to wait more than 10 seconds', async () => {
    const { run, sentKeys } = create('/p2p/offramp/orders', [unavailable('30'), created()])
    await expect(run).rejects.toMatchObject({ code: 'person_check_unavailable' })
    expect(sentKeys()).toEqual(['key-1'])
  })

  it('never retries a write without an Idempotency-Key', async () => {
    const { run, sentKeys } = create('/p2p/onramp/orders', [unavailable('1'), created()], null)
    await expect(run).rejects.toMatchObject({ code: 'person_check_unavailable' })
    expect(sentKeys()).toHaveLength(1)
  })

  it('answers 409 person_limit_exceeded at once, without a retry', async () => {
    const refusal = new Response(
      JSON.stringify({ code: 'person_limit_exceeded', status: 409, request_id: 'req_l' }),
      { status: 409, headers: { 'Content-Type': 'application/json' } }
    )
    const { run, sentKeys } = create('/p2p/onramp/orders', [refusal, created()])
    await expect(run).rejects.toMatchObject({ code: 'person_limit_exceeded', httpStatus: 409 })
    expect(sentKeys()).toEqual(['key-1'])
  })

  it.each(['/p2p/onramp/orders', '/p2p/offramp/orders'])(
    'answers 429 identity_rate_limited on %s at once, without a retry',
    async (path) => {
      const refusal = new Response(
        JSON.stringify({ code: 'identity_rate_limited', status: 429, request_id: 'req_i' }),
        { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '1' } }
      )
      forgetIdentityLimit()
      const { run, sentKeys } = create(path, [refusal, created()])
      await expect(run).rejects.toMatchObject({
        code: 'identity_rate_limited',
        httpStatus: 429,
        retryAfterSeconds: 1,
      })
      expect(sentKeys()).toEqual(['key-1'])
      // Only the P2P orders wait: Pagar, Recargar, Retirar and onboarding still go out.
      expect(isIdentityLimitLocked('p2p')).toBe(true)
      expect(isIdentityLimitLocked('direct')).toBe(false)
      expect(isIdentityLimitLocked('party')).toBe(false)
      // Until Retry-After passes the next create goes nowhere.
      const again = create(path, [created()])
      await expect(again.run).rejects.toMatchObject({ code: 'identity_rate_limited' })
      expect(again.sentKeys()).toEqual([])
      forgetIdentityLimit()
    }
  )
})

describe('parseCacheControlMaxAgeMs', () => {
  const { parseCacheControlMaxAgeMs } = require('src/tucopramp/client')

  it.each([
    ['public, max-age=300', 300_000],
    ['max-age=60', 60_000],
    ['private, max-age=0, must-revalidate', 0],
    ['MAX-AGE=42', 42_000],
    ['no-cache', null],
    ['public', null],
    ['max-age=abc', null],
    ['max-age=-5', null],
  ])('Cache-Control: %p -> %p ms', (header, expected) => {
    const headers = new Headers({ 'Cache-Control': header })
    expect(parseCacheControlMaxAgeMs(headers)).toBe(expected)
  })

  it('returns null when the header is absent', () => {
    expect(parseCacheControlMaxAgeMs(new Headers({}))).toBeNull()
  })
})
