import { v4 as uuidv4 } from 'uuid'
import { Address, Hex } from 'viem'
import {
  deviceSessionHeaders,
  forgetDeviceSession,
  hasDeviceSession,
  isDeviceSessionError,
  needsDeviceSession,
} from 'src/deviceAttestation/session'
import { rememberProviderRejection } from 'src/bridgeramp/providerRejection'
import { getSiweSigningFunction } from 'src/fiatconnect/clients'
import {
  FetchImpl,
  HttpMethod,
  parseErrorEnvelope,
  signTucopRampRequest,
} from 'src/tucopramp/client'
import { rememberClientLimitError } from 'src/tucopramp/clientLimitErrors'
import { reportServiceError } from 'src/tucopramp/serviceErrors'
import { ErrorEnvelope, TucopRampError } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'
import { fetchWithTimeout } from 'src/utils/fetchWithTimeout'
import { sleep } from 'src/utils/sleep'
import { KeychainAccounts } from 'src/web3/KeychainAccounts'
import { TUCOPRAMP_API_BASE_URL } from 'src/web3/networkConfig'

const TAG = 'bridgeramp/platformClient'
const REQUEST_TIMEOUT_MS = 30_000
// TuCOPRamp serves the direct (platform) API under /direct; the old /ramp and
// bare paths are gone. Callers keep naming the bare path; the prefix is added
// on the wire only.
const DIRECT_PATH_PREFIX = '/direct'
// 502 provider_unavailable stores nothing against the Idempotency-Key, so the
// same write with the same key is safe to send again. Each wait is at least
// the backoff step and at least Retry-After, capped so a stuck provider
// cannot hold a screen for long.
const PROVIDER_RETRY_DELAYS_MS = [1_000, 2_000, 4_000]
const MAX_PROVIDER_WAIT_MS = 10_000

// Bridge Ramp talks to TuCOPRamp's platform API (/sessions, /parties,
// /destinations, /quotes, ...), not to the /p2p/* routes TuCOP Ramp
// uses. The platform API authenticates the APP with a consumer key
// (X-TuCOPRamp-Key) and the USER with a party session
// (X-TuCOPRamp-Party-Session). The consumer key never ships in the app: the
// wallet hits the same backend proxy as TuCOP Ramp and the proxy adds the key
// before forwarding. The party session is the user's and travels end to end.
const PARTY_SESSION_HEADER = 'X-TuCOPRamp-Party-Session'
// TuCOPRamp asks for a fresh id per request so support can find the call on
// their side when a user reports a problem.
const REQUEST_ID_HEADER = 'X-Request-Id'

// The platform paths the wallet is allowed to hit. TuCOPRamp dropped the /v1
// prefix for good (no path version, no version header; conventions.mdx says
// so explicitly and the server reads none), so instead of asserting a prefix
// we assert against this explicit list: a typo'd path fails here instead of
// reaching the proxy as a signed-for-nothing request.
const PLATFORM_PATH_PREFIXES = [
  '/sessions/',
  '/parties',
  '/destinations',
  '/quotes',
  '/withdrawals',
  '/deposits',
  '/payments',
  '/document-types',
  '/limits',
  '/rates',
] as const

// Our backend's own routes: served by the proxy itself, never forwarded
// upstream, so they carry no /direct prefix. Same party session header.
const BACKEND_PATH_PREFIXES = ['/client-payments'] as const

export interface PlatformFetchArgs {
  method: HttpMethod
  // Upstream path, e.g. '/parties/me'.
  path: string
  body?: unknown
  partySession?: string
  idempotencyKey?: string
  // Overrides for tests.
  baseUrl?: string
  fetchImpl?: FetchImpl
  requestId?: string
}

export function platformFetch<T>(args: PlatformFetchArgs): Promise<T> {
  return platformFetchAttempt<T>(args, false, 0)
}

function providerRetryDelayMs(
  args: PlatformFetchArgs,
  status: number,
  envelope: ErrorEnvelope,
  retryAfterSeconds: number | undefined,
  retriesSoFar: number
): number | null {
  if (status !== 502 || envelope.code !== 'provider_unavailable') return null
  if (args.method === 'GET' || !args.idempotencyKey) return null
  if (retriesSoFar >= PROVIDER_RETRY_DELAYS_MS.length) return null
  const bodySeconds = Number((envelope as unknown as Record<string, unknown>).retry_after_seconds)
  const askedSeconds =
    typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds)
      ? retryAfterSeconds
      : Number.isFinite(bodySeconds)
        ? bodySeconds
        : 0
  return Math.min(
    MAX_PROVIDER_WAIT_MS,
    Math.max(PROVIDER_RETRY_DELAYS_MS[retriesSoFar], askedSeconds * 1000)
  )
}

async function platformFetchAttempt<T>(
  args: PlatformFetchArgs,
  isDeviceRetry: boolean,
  providerRetries: number
): Promise<T> {
  const isBackendPath = BACKEND_PATH_PREFIXES.some(
    (p) => args.path === p || args.path.startsWith(`${p}?`)
  )
  if (
    !isBackendPath &&
    !PLATFORM_PATH_PREFIXES.some((p) => args.path === p || args.path.startsWith(p))
  ) {
    throw new Error(`platformFetch: path must be an upstream platform path, got "${args.path}"`)
  }
  const baseUrl = args.baseUrl ?? TUCOPRAMP_API_BASE_URL
  const doFetch: FetchImpl =
    args.fetchImpl ?? ((url, init) => fetchWithTimeout(url, init ?? null, REQUEST_TIMEOUT_MS))

  const bodyStr = args.body === undefined ? undefined : JSON.stringify(args.body)
  const requestId = args.requestId ?? uuidv4()
  const headers: Record<string, string> = { [REQUEST_ID_HEADER]: requestId }
  if (bodyStr !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  if (args.partySession) {
    headers[PARTY_SESSION_HEADER] = args.partySession
  }
  if (args.idempotencyKey) {
    headers['Idempotency-Key'] = args.idempotencyKey
  }
  const deviceHeaders = () =>
    isBackendPath || !needsDeviceSession(args.path)
      ? Promise.resolve({})
      : deviceSessionHeaders({ baseUrl: args.baseUrl, fetchImpl: args.fetchImpl })
  Object.assign(headers, await deviceHeaders())

  const pathPrefix = isBackendPath ? '' : DIRECT_PATH_PREFIX
  const response = await doFetch(`${baseUrl}${pathPrefix}${args.path}`, {
    method: args.method,
    headers,
    body: bodyStr,
  })

  if (response.ok) {
    const text = await response.text()
    return (text.length === 0 ? undefined : JSON.parse(text)) as T
  }

  const envelope = await parseErrorEnvelope(response)
  const retryAfterHeader = response.headers.get('Retry-After')
  const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : undefined
  Logger.warn(
    TAG,
    `${args.method} ${args.path} failed`,
    `status=${response.status}`,
    `code=${envelope.code}`,
    // Ours is the fallback so a failure always leaves an id support can use.
    `request_id=${envelope.request_id ?? requestId}`
  )
  // Refused before reaching the ramp, so a request sent again is not repeated.
  if (isDeviceSessionError(envelope.code) && !isDeviceRetry) {
    forgetDeviceSession()
    if (hasDeviceSession(await deviceHeaders())) {
      return platformFetchAttempt<T>(args, true, providerRetries)
    }
  }
  const waitMs = providerRetryDelayMs(
    args,
    response.status,
    envelope,
    Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
    providerRetries
  )
  if (waitMs !== null) {
    await sleep(waitMs)
    return platformFetchAttempt<T>(args, isDeviceRetry, providerRetries + 1)
  }
  rememberClientLimitError(envelope)
  rememberProviderRejection(envelope)
  const error = new TucopRampError({
    httpStatus: response.status,
    code: envelope.code,
    message: envelope.detail ?? envelope.title ?? envelope.code,
    request_id: envelope.request_id,
    retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
    envelope,
  })
  reportServiceError(error, { api: 'direct', method: args.method })
  throw error
}

// Sign-out: the token stops working at once. Answers 204 whether or not the
// session was still live.
export function revokePartySession(
  partySession: string,
  opts: Pick<PlatformFetchArgs, 'baseUrl' | 'fetchImpl'> = {}
): Promise<void> {
  return platformFetch<void>({
    ...opts,
    method: 'DELETE',
    path: '/sessions/current',
    partySession,
  })
}

export interface PartySession {
  token: string
  method: 'wallet' | 'email_otp'
  // ISO-8601. Sessions last one hour.
  expires_at: string
  // null until the person has a party linked to this app.
  party_id: string | null
}

interface WalletNonceResponse {
  nonce: string
  // The exact text to sign (EIP-191 personal_sign). Names the consumer, the
  // wallet, the chain (42220), the nonce and its 5-minute expiry.
  message: string
}

// Opens a party session by proving control of the wallet: fetch a nonce and
// its message, sign it with the wallet key, exchange the signature. The
// session token comes back once and is kept in memory by the slice.
export async function openWalletPartySession(
  walletAddress: Address,
  keychainAccounts: KeychainAccounts,
  opts: Pick<PlatformFetchArgs, 'baseUrl' | 'fetchImpl'> = {}
): Promise<PartySession> {
  // The calls that follow carry no wallet of their own and go with the device
  // session opened here. Both last about an hour.
  await deviceSessionHeaders({
    ...opts,
    auth: { walletAddress, keychainAccounts, sign: signTucopRampRequest },
    fresh: true,
  })
  const { nonce, message } = await platformFetch<WalletNonceResponse>({
    ...opts,
    method: 'POST',
    path: '/sessions/wallet/nonce',
    body: { address: walletAddress },
  })
  const signature = (await getSiweSigningFunction(keychainAccounts)(message)) as Hex
  return platformFetch<PartySession>({
    ...opts,
    method: 'POST',
    path: '/sessions/wallet',
    body: { address: walletAddress, nonce, signature },
  })
}
