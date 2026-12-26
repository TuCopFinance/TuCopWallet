import crypto from 'crypto'
import { DeviceCheckUnsupportedError } from 'src/deviceAttestation/errors'
import { BindingHash, canProveDevice, proveDevice } from 'src/deviceAttestation/native'
import type { FetchImpl, SignTucopRampRequestArgs, SignedRequestFields } from 'src/tucopramp/client'
import { CANCELLED_PIN_INPUT } from 'src/pincode/authentication'
import { errorNameOnly } from 'src/utils/errorNameOnly'
import Logger from 'src/utils/Logger'
import { fetchWithTimeout } from 'src/utils/fetchWithTimeout'
import type { KeychainAccounts } from 'src/web3/KeychainAccounts'
import { TUCOPRAMP_API_BASE_URL } from 'src/web3/networkConfig'
import { Address } from 'viem'

// The backend lets ramp calls through only from a genuine app on a real phone.
// The proof (Play Integrity / App Attest) is exchanged for a session of about
// an hour that travels in a header.
//
// Everything here is best effort: when no session can be had the call goes out
// with X-TuCOP-Device-Check saying why, and the backend is the one that decides.

const TAG = 'deviceAttestation/session'
const DEVICE_SESSION_HEADER = 'X-TuCOP-Device-Session'
const DEVICE_CHECK_HEADER = 'X-TuCOP-Device-Check'
const CHALLENGE_PATH = '/device/challenge'
export const DEVICE_SESSION_PATH = '/device/session'
const REQUEST_TIMEOUT_MS = 30_000

const RENEW_MARGIN_MS = 60_000
const NOT_REQUIRED_MS = 10 * 60_000
const RETRY_AFTER_FAILURE_MS = 30_000
// The backend cannot check devices right now (for example Android before its
// Play project is set up). Asking again every 30 s would only add load.
const CHECK_UNAVAILABLE_MS = 10 * 60_000
const MAX_CHECK_UNAVAILABLE_MS = 60 * 60_000

class DeviceCheckUnavailableError extends Error {
  constructor(readonly waitMs: number) {
    super('device_check_unavailable')
    this.name = 'DeviceCheckUnavailableError'
  }
}

// Asked before the wallet is unlocked, the same for everybody.
const PATHS_WITHOUT_SESSION = ['/p2p/limits', '/p2p/banks', '/document-types', '/client-limits']

export interface DeviceSessionAuth {
  walletAddress: Address
  keychainAccounts: KeychainAccounts
  sign: (args: SignTucopRampRequestArgs) => Promise<SignedRequestFields>
}

interface DeviceSessionArgs {
  // Absent on calls that carry no wallet: the last wallet that opened a
  // session is used, and only while it is unlocked, so no PIN screen appears.
  auth?: DeviceSessionAuth
  // Creating an order needs a session of the last few minutes.
  fresh?: boolean
  baseUrl?: string
  fetchImpl?: FetchImpl
}

interface CachedSession {
  wallet: string
  token: string
  expiresAt: number
  freshUntil: number
}

// Why a call goes out without a session. A fixed set: never an error text.
export type DeviceCheckUnavailable = 'unsupported' | 'locked' | 'failed'

let cached: CachedSession | null = null
let lastFailure: DeviceCheckUnavailable = 'failed'
let lastAuth: DeviceSessionAuth | null = null
let notRequiredUntil = 0
let failedUntil = 0
let checkUnavailableUntil = 0
let inFlight: Promise<void> | null = null

export function needsDeviceSession(path: string): boolean {
  return !PATHS_WITHOUT_SESSION.includes(path.split('?')[0])
}

export function isDeviceSessionError(code: string): boolean {
  return code.startsWith('device_session_')
}

export function hasDeviceSession(headers: Record<string, string>): boolean {
  return DEVICE_SESSION_HEADER in headers
}

export function forgetDeviceSession(): void {
  cached = null
  notRequiredUntil = 0
}

export function _resetDeviceSessionForTests(): void {
  forgetDeviceSession()
  lastAuth = null
  failedUntil = 0
  checkUnavailableUntil = 0
  inFlight = null
  lastFailure = 'failed'
}

function current(wallet: string, fresh: boolean): CachedSession | null {
  if (cached?.wallet !== wallet) return null
  const validUntil = fresh ? cached.freshUntil : cached.expiresAt
  return validUntil - RENEW_MARGIN_MS > Date.now() ? cached : null
}

async function post(
  url: string,
  init: { headers?: Record<string, string>; body?: string },
  fetchImpl?: FetchImpl
): Promise<{ status: number; body: Record<string, unknown> }> {
  const doFetch: FetchImpl =
    fetchImpl ?? ((u, i) => fetchWithTimeout(u, i ?? null, REQUEST_TIMEOUT_MS))
  const response = await doFetch(url, { method: 'POST', ...init })
  const body = (await response.json().catch(() => ({}))) ?? {}
  if (response.status === 503 && body.code === 'device_check_unavailable') {
    const seconds = Number(response.headers.get('Retry-After'))
    const waitMs =
      Number.isFinite(seconds) && seconds > 0
        ? Math.min(seconds * 1000, MAX_CHECK_UNAVAILABLE_MS)
        : CHECK_UNAVAILABLE_MS
    throw new DeviceCheckUnavailableError(waitMs)
  }
  return { status: response.status, body }
}

async function open(
  auth: DeviceSessionAuth,
  baseUrl: string,
  fetchImpl: FetchImpl | undefined,
  isRetry: boolean
): Promise<void> {
  const wallet = auth.walletAddress.toLowerCase()
  const asked = await post(`${baseUrl}${CHALLENGE_PATH}`, {}, fetchImpl)
  // 404: a backend from before this check.
  if (asked.status === 404 || asked.body.required === false) {
    notRequiredUntil = Date.now() + NOT_REQUIRED_MS
    return
  }
  const challenge = asked.body.challenge
  if (typeof challenge !== 'string') throw new Error(`challenge answered ${asked.status}`)

  const bindingHash: BindingHash = (platform, deviceId) =>
    crypto
      .createHash('sha256')
      .update(`TuCOPDevice:${challenge}:${wallet}:${platform}:${deviceId}`)
      .digest() as unknown as Buffer
  const proof = await proveDevice(bindingHash)

  const body = JSON.stringify({ challenge, ...proof.evidence })
  const signed = await auth.sign({
    method: 'POST',
    upstreamPath: DEVICE_SESSION_PATH,
    body,
    walletAddress: auth.walletAddress,
    keychainAccounts: auth.keychainAccounts,
  })
  const opened = await post(
    `${baseUrl}${DEVICE_SESSION_PATH}`,
    {
      headers: {
        'Content-Type': 'application/json',
        'X-Wallet-Address': wallet,
        'X-Wallet-Timestamp': signed.timestamp,
        'X-Wallet-Nonce': signed.nonce,
        'X-Wallet-Signature': signed.signature,
      },
      body,
    },
    fetchImpl
  )
  if (opened.body.code === 'device_key_unknown' && !isRetry) {
    await proof.keyUnknown?.()
    return open(auth, baseUrl, fetchImpl, true)
  }
  const { session, expires_in: expiresIn, fresh_for: freshFor } = opened.body
  if (
    typeof session !== 'string' ||
    typeof expiresIn !== 'number' ||
    typeof freshFor !== 'number'
  ) {
    throw new Error(`session answered ${opened.status} ${String(opened.body.code ?? '')}`)
  }
  const now = Date.now()
  cached = {
    wallet,
    token: session,
    expiresAt: now + expiresIn * 1000,
    freshUntil: now + freshFor * 1000,
  }
  await proof.accepted?.()
}

async function ensure(auth: DeviceSessionAuth, args: DeviceSessionArgs): Promise<void> {
  const wallet = auth.walletAddress.toLowerCase()
  const fresh = args.fresh === true
  while (inFlight) await inFlight
  if (current(wallet, fresh) || Date.now() < notRequiredUntil) return
  // Screens poll: a phone that cannot be verified should not ask every time.
  // Someone pressing the button to create an order does ask again.
  if (!fresh && Date.now() < failedUntil) return
  // Not even an order create asks again before the backend said it can check.
  if (Date.now() < checkUnavailableUntil) return

  inFlight = open(auth, args.baseUrl ?? TUCOPRAMP_API_BASE_URL, args.fetchImpl, false)
    .catch((err) => {
      // The caller stops there too, instead of asking for the PIN again.
      if (err === CANCELLED_PIN_INPUT) throw err
      failedUntil = Date.now() + RETRY_AFTER_FAILURE_MS
      if (err instanceof DeviceCheckUnavailableError) {
        checkUnavailableUntil = Date.now() + err.waitMs
      }
      lastFailure = err instanceof DeviceCheckUnsupportedError ? 'unsupported' : 'failed'
      // Name only: native and backend errors can echo request data.
      Logger.warn(TAG, `could not open a device session: ${errorNameOnly(err)}`)
    })
    .finally(() => {
      inFlight = null
    })
  await inFlight
}

function unavailable(reason: DeviceCheckUnavailable): Record<string, string> {
  return Date.now() < notRequiredUntil ? {} : { [DEVICE_CHECK_HEADER]: reason }
}

export async function deviceSessionHeaders(
  args: DeviceSessionArgs = {}
): Promise<Record<string, string>> {
  // Simulators, sideloaded builds and Android without a Play project.
  if (!canProveDevice()) return unavailable('unsupported')
  if (args.auth) lastAuth = args.auth
  const auth = args.auth ?? lastAuth
  if (!auth) return unavailable('locked')
  const canSign = !!args.auth || auth.keychainAccounts.isUnlocked(auth.walletAddress)
  if (canSign) await ensure(auth, args)
  const wallet = auth.walletAddress.toLowerCase()
  const session = cached?.wallet === wallet && cached.expiresAt > Date.now() ? cached : null
  if (session) return { [DEVICE_SESSION_HEADER]: session.token }
  return unavailable(canSign ? lastFailure : 'locked')
}
