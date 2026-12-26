import crypto from 'crypto'
import { NativeModules, Platform } from 'react-native'
import { platformFetch } from 'src/bridgeramp/platformClient'
import {
  _resetDeviceSessionForTests,
  deviceSessionHeaders,
  DeviceSessionAuth,
} from 'src/deviceAttestation/session'
import { CANCELLED_PIN_INPUT } from 'src/pincode/authentication'
import { removeStoredItem, retrieveStoredItem, storeItem } from 'src/storage/keychain'
import { tucopRampFetch } from 'src/tucopramp/client'
import Logger from 'src/utils/Logger'

jest.mock('src/config', () => ({
  ...jest.requireActual('src/config'),
  PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER: '123456789',
}))
jest.mock('src/storage/keychain')
jest.mock('src/utils/Logger')

const WALLET = '0x00000000000000000000000000000000000000Aa'
const HEADER = 'X-TuCOP-Device-Session'
const CHECK = 'X-TuCOP-Device-Check'
const BASE = 'https://backend.test/api/tucopramp'

const android = {
  getDeviceId: jest.fn().mockResolvedValue('a1b2c3d4e5f60718'),
  requestToken: jest.fn().mockResolvedValue('google-token'),
}
const ios = {
  isSupported: jest.fn().mockResolvedValue(true),
  generateKey: jest.fn().mockResolvedValue('new-key'),
  attestKey: jest.fn().mockResolvedValue('attestation'),
  generateAssertion: jest.fn().mockResolvedValue('assertion'),
}

const keychainAccounts = {
  isUnlocked: jest.fn(() => true),
  getViemAccount: () => ({ signMessage: async () => '0xsig' }),
} as any

const sign = jest.fn(async () => ({
  timestamp: '1',
  nonce: 'n',
  signature: '0xsig' as const,
  canonical: '',
}))
const auth: DeviceSessionAuth = { walletAddress: WALLET, keychainAccounts, sign }

const calls: { path: string; headers: Record<string, string>; body: any }[] = []
let answers: Record<string, { status: number; body: unknown; headers?: Record<string, string> }[]>

function answer(status: number, body: unknown, headers?: Record<string, string>) {
  return { status, body, headers }
}

const fetchImpl = jest.fn(async (url: string, init?: RequestInit) => {
  const path = url.replace(BASE, '')
  calls.push({
    path,
    headers: (init?.headers ?? {}) as Record<string, string>,
    body: init?.body ? JSON.parse(init.body as string) : undefined,
  })
  const queue = answers[path] ?? []
  const next = queue.length > 1 ? queue.shift()! : queue[0]
  return new Response(JSON.stringify(next.body), { status: next.status, headers: next.headers })
})
const opts = { baseUrl: BASE, fetchImpl }

function session(token: string, freshFor = 600) {
  return answer(200, { required: true, session: token, expires_in: 3600, fresh_for: freshFor })
}

function createOrder() {
  return tucopRampFetch({
    ...opts,
    method: 'POST',
    upstreamPath: '/p2p/onramp/orders',
    body: { amount: 1 },
    walletAddress: WALLET,
    keychainAccounts,
    idempotencyKey: 'key-1',
  })
}

const sentTo = (path: string) => calls.filter((call) => call.path === path)
const originalOS = Platform.OS

beforeEach(() => {
  jest.clearAllMocks()
  _resetDeviceSessionForTests()
  calls.length = 0
  Platform.OS = 'android'
  NativeModules.DeviceIntegrity = android
  keychainAccounts.isUnlocked.mockReturnValue(true)
  jest.mocked(retrieveStoredItem).mockResolvedValue(null)
  answers = {
    '/device/challenge': [answer(200, { required: true, challenge: 'chal' })],
    '/device/session': [session('one'), session('two')],
    '/p2p/onramp/orders': [answer(201, { order_id: 'o' })],
    '/p2p/me': [answer(200, {})],
    '/p2p/banks': [answer(200, { banks: [] })],
    '/direct/parties/me': [answer(200, {})],
  }
})

afterAll(() => {
  Platform.OS = originalOS
  delete NativeModules.DeviceIntegrity
})

describe('device session', () => {
  it('ties the Google token to the challenge, the wallet and the phone', async () => {
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [HEADER]: 'one' })

    const hash = crypto
      .createHash('sha256')
      .update(`TuCOPDevice:chal:${WALLET.toLowerCase()}:android:a1b2c3d4e5f60718`)
      .digest('hex')
    expect(android.requestToken).toHaveBeenCalledWith(hash, '123456789')
    const [sent] = sentTo('/device/session')
    expect(sent.body).toEqual({
      challenge: 'chal',
      platform: 'android',
      device_id: 'a1b2c3d4e5f60718',
      integrity_token: 'google-token',
    })
    expect(sent.headers['X-Wallet-Address']).toBe(WALLET.toLowerCase())
    expect(sign).toHaveBeenCalledWith(
      expect.objectContaining({ upstreamPath: '/device/session', body: JSON.stringify(sent.body) })
    )
  })

  it('opens one session for calls made at the same time and keeps it', async () => {
    await Promise.all([1, 2, 3].map(() => deviceSessionHeaders({ ...opts, auth })))
    await deviceSessionHeaders({ ...opts, auth })
    expect(sentTo('/device/session')).toHaveLength(1)
  })

  it('opens another one for an order when the session is not recent', async () => {
    answers['/device/session'] = [session('one', 0), session('two')]
    await deviceSessionHeaders({ ...opts, auth })
    expect(await deviceSessionHeaders({ ...opts, auth, fresh: true })).toEqual({ [HEADER]: 'two' })
  })

  it('does not ask again while the backend does not require it', async () => {
    answers['/device/challenge'] = [answer(200, { required: false })]
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({})
    expect(await deviceSessionHeaders({ ...opts, auth, fresh: true })).toEqual({})
    expect(calls).toHaveLength(1)
    expect(android.requestToken).not.toHaveBeenCalled()
  })

  it('works with a backend from before the check', async () => {
    answers['/device/challenge'] = [answer(404, { code: 'not_found' })]
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({})
  })

  it('sends the call without a session when the phone cannot be verified', async () => {
    android.requestToken.mockRejectedValueOnce(new Error('no Play Store'))
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [CHECK]: 'failed' })
    // Not on every poll, but again when an order is created.
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [CHECK]: 'failed' })
    expect(android.requestToken).toHaveBeenCalledTimes(1)
    expect(await deviceSessionHeaders({ ...opts, auth, fresh: true })).toEqual({ [HEADER]: 'one' })
  })

  it('stops the call when the PIN is cancelled', async () => {
    sign.mockRejectedValueOnce(CANCELLED_PIN_INPUT)
    await expect(deviceSessionHeaders({ ...opts, auth })).rejects.toBe(CANCELLED_PIN_INPUT)
  })

  it('does nothing in a build without the native module', async () => {
    delete NativeModules.DeviceIntegrity
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [CHECK]: 'unsupported' })
    expect(calls).toHaveLength(0)
  })

  it('says the wallet is locked when no wallet has opened a session yet', async () => {
    expect(await deviceSessionHeaders(opts)).toEqual({ [CHECK]: 'locked' })
    expect(calls).toHaveLength(0)
  })

  it('logs only the error name, never what the native module or backend said', async () => {
    android.requestToken.mockRejectedValueOnce(new Error('token abc.def secret'))
    await deviceSessionHeaders({ ...opts, auth })
    const logged = JSON.stringify(jest.mocked(Logger.warn).mock.calls)
    expect(logged).not.toContain('abc.def')
    expect(logged).not.toContain(WALLET.toLowerCase())
  })
})

describe('App Attest', () => {
  beforeEach(() => {
    Platform.OS = 'ios'
    NativeModules.DeviceIntegrity = ios
  })

  it('attests a new key and keeps it once the backend accepts it', async () => {
    await deviceSessionHeaders({ ...opts, auth })
    expect(sentTo('/device/session')[0].body).toEqual({
      challenge: 'chal',
      platform: 'ios',
      device_id: 'new-key',
      attestation: 'attestation',
    })
    const hash = crypto
      .createHash('sha256')
      .update(`TuCOPDevice:chal:${WALLET.toLowerCase()}:ios:new-key`)
      .digest('base64')
    expect(ios.attestKey).toHaveBeenCalledWith('new-key', hash)
    expect(storeItem).toHaveBeenCalledWith({ key: 'APP_ATTEST_KEY_ID', value: 'new-key' })
  })

  it('does not keep a key the backend refused', async () => {
    answers['/device/session'] = [answer(403, { code: 'device_not_trusted' })]
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [CHECK]: 'failed' })
    expect(storeItem).not.toHaveBeenCalled()
  })

  it('uses the kept key, and starts over when the backend does not know it', async () => {
    jest.mocked(retrieveStoredItem).mockResolvedValueOnce('old-key')
    answers['/device/session'] = [answer(401, { code: 'device_key_unknown' }), session('one')]
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [HEADER]: 'one' })
    expect(removeStoredItem).toHaveBeenCalledWith('APP_ATTEST_KEY_ID')
    expect(sentTo('/device/session').map((call) => call.body.device_id)).toEqual([
      'old-key',
      'new-key',
    ])
  })

  it('starts over when the phone lost the key', async () => {
    jest.mocked(retrieveStoredItem).mockResolvedValueOnce('old-key')
    ios.generateAssertion.mockRejectedValueOnce(
      Object.assign(new Error('gone'), { code: 'invalid_key' })
    )
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [HEADER]: 'one' })
    expect(ios.attestKey).toHaveBeenCalledTimes(1)
  })

  it('says unsupported on a simulator, without calling the backend', async () => {
    ios.isSupported.mockResolvedValueOnce(false)
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [CHECK]: 'unsupported' })
    expect(sentTo('/device/session')).toHaveLength(0)
  })

  it('tries the same key again after Apple was unreachable', async () => {
    ios.attestKey.mockRejectedValueOnce(
      Object.assign(new Error('busy'), { code: 'server_unavailable' })
    )
    await deviceSessionHeaders({ ...opts, auth })
    await deviceSessionHeaders({ ...opts, auth, fresh: true })
    expect(ios.generateKey).toHaveBeenCalledTimes(1)
    expect(ios.attestKey).toHaveBeenCalledTimes(2)
  })
})

describe('ramp calls', () => {
  it('sends the session with an order', async () => {
    await createOrder()
    expect(sentTo('/p2p/onramp/orders')[0].headers[HEADER]).toBe('one')
  })

  it('renews a refused session and sends the order once more with the same key', async () => {
    answers['/p2p/onramp/orders'] = [
      answer(401, { code: 'device_session_expired' }),
      answer(201, { order_id: 'o' }),
    ]
    await createOrder()
    const orders = sentTo('/p2p/onramp/orders')
    expect(orders.map((call) => call.headers[HEADER])).toEqual(['one', 'two'])
    expect(orders.map((call) => call.headers['Idempotency-Key'])).toEqual(['key-1', 'key-1'])
  })

  it('gives up after one renewal', async () => {
    answers['/p2p/onramp/orders'] = [answer(401, { code: 'device_session_invalid' })]
    await expect(createOrder()).rejects.toMatchObject({ code: 'device_session_invalid' })
    expect(sentTo('/p2p/onramp/orders')).toHaveLength(2)
  })

  it('asks for the public lists without a session', async () => {
    await tucopRampFetch({
      ...opts,
      method: 'GET',
      upstreamPath: '/p2p/banks',
      skipWalletAuth: true,
    })
    expect(calls.map((call) => call.path)).toEqual(['/p2p/banks'])
  })

  it('uses the session of the last wallet on platform calls, without asking for the PIN', async () => {
    await deviceSessionHeaders({ ...opts, auth })
    await platformFetch({ ...opts, method: 'GET', path: '/parties/me' })
    expect(sentTo('/direct/parties/me')[0].headers[HEADER]).toBe('one')

    _resetDeviceSessionForTests()
    answers['/device/session'] = [answer(503, { code: 'device_check_unavailable' })]
    await deviceSessionHeaders({ ...opts, auth })
    keychainAccounts.isUnlocked.mockReturnValue(false)
    sign.mockClear()
    await platformFetch({ ...opts, method: 'GET', path: '/parties/me' })
    expect(sign).not.toHaveBeenCalled()
    expect(sentTo('/direct/parties/me')[1].headers[CHECK]).toBe('locked')
  })

  it('waits the Retry-After the backend gives when it cannot check devices', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    answers['/device/challenge'] = [
      answer(503, { code: 'device_check_unavailable' }, { 'Retry-After': '120' }),
    ]
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [CHECK]: 'failed' })
    // Not even an order create asks again before then.
    now.mockReturnValue(1_000_000 + 119_000)
    expect(await deviceSessionHeaders({ ...opts, auth, fresh: true })).toEqual({
      [CHECK]: 'failed',
    })
    expect(sentTo('/device/challenge')).toHaveLength(1)
    now.mockReturnValue(1_000_000 + 121_000)
    await deviceSessionHeaders({ ...opts, auth, fresh: true })
    expect(sentTo('/device/challenge')).toHaveLength(2)
    now.mockRestore()
  })

  it('waits 10 minutes when it cannot check devices and gives no Retry-After', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    answers['/device/session'] = [answer(503, { code: 'device_check_unavailable' })]
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [CHECK]: 'failed' })
    now.mockReturnValue(1_000_000 + 9 * 60_000)
    await deviceSessionHeaders({ ...opts, auth, fresh: true })
    expect(sentTo('/device/session')).toHaveLength(1)
    now.mockReturnValue(1_000_000 + 10 * 60_000 + 1_000)
    await deviceSessionHeaders({ ...opts, auth })
    expect(sentTo('/device/session')).toHaveLength(2)
    now.mockRestore()
  })

  it('asks again after 30 s on any other failure', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    answers['/device/challenge'] = [answer(503, { code: 'something_else' })]
    expect(await deviceSessionHeaders({ ...opts, auth })).toEqual({ [CHECK]: 'failed' })
    now.mockReturnValue(1_000_000 + 29_000)
    await deviceSessionHeaders({ ...opts, auth })
    expect(sentTo('/device/challenge')).toHaveLength(1)
    now.mockReturnValue(1_000_000 + 31_000)
    await deviceSessionHeaders({ ...opts, auth })
    expect(sentTo('/device/challenge')).toHaveLength(2)
    now.mockRestore()
  })

  it('sends the unavailable marker with the order and never blocks it', async () => {
    delete NativeModules.DeviceIntegrity
    await createOrder()
    const [order] = sentTo('/p2p/onramp/orders')
    expect(order.headers[CHECK]).toBe('unsupported')
    expect(order.headers[HEADER]).toBeUndefined()
  })
})
