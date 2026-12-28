import { v4 as uuidv4 } from 'uuid'
import { Address, Hex } from 'viem'
import {
  deviceSessionHeaders,
  forgetDeviceSession,
  hasDeviceSession,
  isDeviceSessionError,
  needsDeviceSession,
} from 'src/deviceAttestation/session'
import { getSiweSigningFunction } from 'src/fiatconnect/clients'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import {
  FetchImpl,
  HttpMethod,
  parseErrorEnvelope,
  signTucopRampRequest,
} from 'src/tucopramp/client'
import { checksumAddressFields } from 'src/tucopramp/checksumAddresses'
import { rememberClientLimitError } from 'src/tucopramp/clientLimitErrors'
import {
  holdsIdentityLimit,
  identityLimitGroup,
  isIdentityLimitLocked,
  localIdentityRefusal,
  rememberIdentityLimit,
} from 'src/tucopramp/identityLimit'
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
// 502 provider_unavailable (the ramp's provider) and 502 upstream_unavailable
// (our proxy timed out on the ramp) leave the outcome unknown: the write may
// already have landed. Nothing is stored against the Idempotency-Key for a
// 5xx, so the same write with the same key either runs once or returns what
// already happened. Each wait is at least the backoff step and at least
// Retry-After. When the ramp asks for longer than the cap we stop instead of
// retrying early, so a stuck provider cannot hold a screen for long.
const AMBIGUOUS_CODES = new Set(['provider_unavailable', 'upstream_unavailable'])
const PROVIDER_RETRY_DELAYS_MS = [1_000, 2_000, 4_000]
const MAX_PROVIDER_WAIT_MS = 10_000
// When the retries run out (or the request itself failed) the operation is
// still unsettled. Screens mint a key per tap, so a second tap on the same
// write would otherwise go out with a new key and could run twice. Within
// this window it goes out with the unsettled key instead. Keys belong to the
// party session, so the session is part of the match.
const UNSETTLED_KEY_TTL_MS = 15 * 60_000
const unsettledWriteKeys = new Map<string, { key: string; at: number }>()
// 422 refusals from the provider. Final: the copy is ours per code, and the
// provider's free-text message (English, may name the provider or carry
// personal data) goes neither on screen nor to Sentry.
const PROVIDER_REJECTION_CODES = new Set([
  'provider_rejected',
  'payment_rejected',
  'destination_invalid',
])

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
const BACKEND_PATH_PREFIXES = ['/client-payments', '/direct-op-limits'] as const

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
  // Before the unsettled-key bookkeeping: a write refused here leaves an
  // earlier unsettled key in place for the next try.
  const limitGroup = identityLimitGroup(args.method, args.path)
  if (limitGroup && isIdentityLimitLocked(limitGroup)) {
    return Promise.reject(localIdentityRefusal(limitGroup))
  }
  if (args.method === 'GET' || !args.idempotencyKey) {
    return platformFetchAttempt<T>(args, false, 0)
  }
  const fingerprint = [
    args.method,
    args.path,
    args.partySession ?? '',
    args.body === undefined ? '' : JSON.stringify(args.body),
  ].join('\n')
  const unsettled = unsettledWriteKeys.get(fingerprint)
  const live = unsettled && Date.now() - unsettled.at < UNSETTLED_KEY_TTL_MS ? unsettled : null
  const key = live?.key ?? args.idempotencyKey
  return platformFetchAttempt<T>({ ...args, idempotencyKey: key }, false, 0).then(
    (result) => {
      unsettledWriteKeys.delete(fingerprint)
      return result
    },
    (err: unknown) => {
      const settled = err instanceof TucopRampError && !AMBIGUOUS_CODES.has(err.code)
      if (settled) unsettledWriteKeys.delete(fingerprint)
      else unsettledWriteKeys.set(fingerprint, { key, at: live?.at ?? Date.now() })
      throw err
    }
  )
}

export function forgetUnsettledWrites(): void {
  unsettledWriteKeys.clear()
}

function reportProviderRejection(error: TucopRampError, envelope: ErrorEnvelope, method: string) {
  if (!PROVIDER_REJECTION_CODES.has(error.code)) return
  const reason = (envelope as unknown as { provider_reason?: { code?: unknown; fields?: unknown } })
    .provider_reason
  // A copy without the provider's text: the thrown error keeps the envelope.
  const reported = new TucopRampError({
    httpStatus: error.httpStatus,
    code: error.code,
    message: error.code,
    request_id: error.request_id,
    envelope: { status: error.httpStatus, code: error.code } as ErrorEnvelope,
  })
  captureBusinessError(reported, {
    feature: 'bridgeramp',
    provider: 'bridge',
    action: 'provider_rejected',
    errorCode: error.code,
    extra: {
      httpStatus: error.httpStatus,
      method,
      reasonCode: typeof reason?.code === 'string' ? reason.code : undefined,
      reasonFields: Array.isArray(reason?.fields)
        ? reason.fields.filter((f): f is string => typeof f === 'string').slice(0, 10)
        : undefined,
    },
  })
}

function providerRetryDelayMs(
  args: PlatformFetchArgs,
  status: number,
  envelope: ErrorEnvelope,
  retryAfterSeconds: number | undefined,
  retriesSoFar: number
): number | null {
  if (status !== 502 || !AMBIGUOUS_CODES.has(envelope.code)) return null
  if (args.method === 'GET' || !args.idempotencyKey) return null
  if (retriesSoFar >= PROVIDER_RETRY_DELAYS_MS.length) return null
  const bodySeconds = Number((envelope as unknown as Record<string, unknown>).retry_after_seconds)
  const askedSeconds =
    typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds)
      ? retryAfterSeconds
      : Number.isFinite(bodySeconds)
        ? bodySeconds
        : 0
  const waitMs = Math.max(PROVIDER_RETRY_DELAYS_MS[retriesSoFar], askedSeconds * 1000)
  return waitMs > MAX_PROVIDER_WAIT_MS ? null : waitMs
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

  const bodyStr =
    args.body === undefined ? undefined : JSON.stringify(checksumAddressFields(args.body))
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
  const error = new TucopRampError({
    httpStatus: response.status,
    code: envelope.code,
    message: envelope.detail ?? envelope.title ?? envelope.code,
    request_id: envelope.request_id,
    retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
    envelope,
  })
  if (holdsIdentityLimit(args.path)) {
    rememberIdentityLimit(
      error.code,
      error.retryAfterSeconds,
      identityLimitGroup(args.method, args.path)
    )
  }
  reportServiceError(error, { api: 'direct', method: args.method })
  reportProviderRejection(error, envelope, args.method)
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
