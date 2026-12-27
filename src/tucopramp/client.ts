import crypto from 'crypto'
import { Address, Hex } from 'viem'
import {
  DEVICE_SESSION_PATH,
  deviceSessionHeaders,
  forgetDeviceSession,
  hasDeviceSession,
  isDeviceSessionError,
  needsDeviceSession,
} from 'src/deviceAttestation/session'
import { getPassword } from 'src/pincode/authentication'
import { checksumAddressFields } from 'src/tucopramp/checksumAddresses'
import { UNLOCK_DURATION } from 'src/web3/consts'
import { rememberClientLimitError } from 'src/tucopramp/clientLimitErrors'
import {
  identityLimitGroup,
  isIdentityLimitLocked,
  localIdentityRefusal,
  rememberIdentityLimit,
} from 'src/tucopramp/identityLimit'
import { reportServiceError } from 'src/tucopramp/serviceErrors'
import { ErrorEnvelope, TucopRampError } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'
import { fetchWithTimeout } from 'src/utils/fetchWithTimeout'
import { KeychainAccounts } from 'src/web3/KeychainAccounts'
import { TUCOPRAMP_API_BASE_URL } from 'src/web3/networkConfig'

const TAG = 'tucopramp/client'
const CANONICAL_PREFIX = 'TuCOPRamp'
const UPSTREAM_PATH_PREFIX = '/p2p/'
// Backend routes outside /p2p that take the same wallet signature. The
// backend verifies these itself, so the signed path is the route as written.
// A function because the two modules import each other through the store, and
// the constant may not exist yet when this one loads.
const isSignedBackendPath = (path: string) =>
  path === '/client-limits' || path === DEVICE_SESSION_PATH
const REQUEST_TIMEOUT_MS = 30_000
const CREATE_ORDER_PATHS: readonly string[] = ['/p2p/onramp/orders', '/p2p/offramp/orders']

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

// Injectable fetch (defaults to fetchWithTimeout at request time; overridden in tests).
export type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>

export interface SignedRequestFields {
  timestamp: string
  nonce: string
  signature: Hex
  canonical: string
}

export interface SignTucopRampRequestArgs {
  method: string
  upstreamPath: string
  body?: string
  // Proof upload only: the SHA-256 of the file bytes, signed in place of the
  // body hash because TuCOPRamp verifies the signature before it reads the
  // multipart body.
  contentSha256?: string
  walletAddress: Address
  keychainAccounts: KeychainAccounts
  // Overrides for tests.
  now?: () => number
  nonce?: () => string
}

// Build the canonical string per the published auth contract
// (admin.ramp.tucop.xyz/docs) and sign it with the keychain account that owns
// the wallet address going into the X-Wallet-Address header.
//
// The canonical string format is:
//   TuCOPRamp:<METHOD>:<PATH>:<WALLET_ADDRESS>:<TIMESTAMP>:<BODY_HASH>:<NONCE>
// The nonce is spent per wallet once the signature verifies, so every attempt
// (retries included) has to be signed again with a new one.
// where <PATH> is the UPSTREAM path TuCOPRamp will verify, not the proxy-
// prefixed path the wallet actually hits. The Pattern B proxy strips
// `/api/tucopramp` before forwarding, so we sign what upstream sees.
export async function signTucopRampRequest(
  args: SignTucopRampRequestArgs
): Promise<SignedRequestFields> {
  assertUpstreamPath(args.upstreamPath)
  const now = args.now ?? (() => Date.now())
  const method = args.method.toUpperCase()
  const address = args.walletAddress.toLowerCase() as Address
  const timestamp = String(Math.floor(now() / 1000))
  // Body-hash rule per Ramp server's middleware/wallet-auth.ts:72-74:
  //   - GET/DELETE (non-mutating): bodyHashHex = null -> canonical body = ''
  //   - POST/PATCH/PUT (mutating): bodyHashHex = sha256(req.rawBody ?? Buffer.alloc(0))
  // For POST/PATCH/PUT the server ALWAYS hashes something (rawBody bytes, or
  // sha256('') = e3b0c442...b855 when rawBody is undefined — which happens for
  // multipart uploads and for JSON-less POST like /orders/{id}/cancel). Wallet
  // must produce the same digest. sha256Hex('') matches server's empty-buffer
  // hash byte-per-byte, so treating a missing body as '' on mutating methods
  // covers both edge cases (multipart + no-body POST) automatically.
  const isMutating = method === 'POST' || method === 'PATCH' || method === 'PUT'
  const bodyHash = args.contentSha256 ?? (isMutating ? sha256Hex(args.body ?? '') : '')
  const nonce = (args.nonce ?? newWalletNonce)()
  const canonical = `${CANONICAL_PREFIX}:${method}:${args.upstreamPath}:${address}:${timestamp}:${bodyHash}:${nonce}`
  // Sign with the account that owns X-Wallet-Address, looked up explicitly.
  // The previous helper (getSiweSigningFunction) signed with getAccounts()[0],
  // which happens to match today because the wallet is single-account, but a
  // second account would silently produce signature_invalid on every call
  // (assumption surfaced by the Ramp team's 2026-11-15 cross review).
  const signerAddress = args.walletAddress
  if (!args.keychainAccounts.isUnlocked(signerAddress)) {
    await args.keychainAccounts.unlock(
      signerAddress,
      await getPassword(signerAddress),
      UNLOCK_DURATION
    )
  }
  const viemAccount = args.keychainAccounts.getViemAccount(signerAddress)
  if (!viemAccount) {
    throw new Error(`tucopramp: no keychain account for ${signerAddress}`)
  }
  const signature = (await viemAccount.signMessage({ message: canonical })) as Hex
  return { timestamp, nonce, signature, canonical }
}

// 16 random bytes in hex: inside the 16..128 [A-Za-z0-9_-] the server accepts.
export function newWalletNonce(): string {
  return crypto.randomBytes(16).toString('hex')
}

export interface TucopRampFetchArgs {
  method: HttpMethod
  upstreamPath: string
  // Query string WITHOUT leading `?`. Sent to the server but NOT covered by
  // the signature: per the auth contract the canonical string covers the path
  // only, no query string. Callers use this for list pagination + proof-url
  // ?kind=... on GET endpoints.
  queryString?: string
  // Our backend's own route when it differs from the signed upstream path,
  // e.g. proof-file, which answers the file behind the signed proof-url.
  requestPath?: string
  body?: unknown
  walletAddress?: Address
  keychainAccounts?: KeychainAccounts
  skipWalletAuth?: boolean
  idempotencyKey?: string
  // Sent as is, e.g. the party session on /client-limits.
  extraHeaders?: Record<string, string>
  // Overrides for tests.
  baseUrl?: string
  fetchImpl?: FetchImpl
  now?: () => number
  nonce?: () => string
}

// The one wallet-side entry point for talking to TuCOPRamp via the backend
// proxy. Handles path prefixing, JSON serialization, wallet header attachment
// (or omission for public endpoints via skipWalletAuth), and typed error
// throwing on non-2xx.
//
// Does NOT retry on non-2xx responses, with ONE exception: a 401
// signature_expired or signature_replayed is re-signed and re-sent once with
// a fresh timestamp and nonce
// (a slow request or a backgrounded app can push the signature past the
// server's 300s window; the retry costs nothing and recovers that case).
// Everything else: fetchWithTimeout already applies a retry-on-5xx policy at
// a lower level; wallet-side retry on top would double exposure to
// TuCOPRamp's rate limits without a coherent recovery strategy. A clock
// skewed by MORE than the window fails the retry too and shows the
// signature_expired copy; fixing that needs server-time sync, tracked
// separately.
export async function tucopRampFetch<T>(args: TucopRampFetchArgs): Promise<T> {
  const { data } = await tucopRampFetchWithMeta<T>(args)
  return data
}

// Response metadata surfaced to callers that need it (e.g. Cache-Control on
// GET /p2p/limits to honour the server's max-age hint).
export interface ResponseMeta {
  headers: Headers
  status: number
}

// Variant of tucopRampFetch that exposes the response metadata (headers +
// status) alongside the parsed body. Use only where the metadata drives
// caller behaviour (Cache-Control, ETag, custom rate-limit headers). Every
// other call site should stay on tucopRampFetch to avoid coupling.
export async function tucopRampFetchWithMeta<T>(
  args: TucopRampFetchArgs
): Promise<{ data: T; meta: ResponseMeta }> {
  return withPersonCheckRetry(args, () =>
    tucopRampFetchAttempt<T>(args, false, SIGNED_READ_RETRIES, readJson<T>)
  )
}

// 503 person_check_unavailable: the ramp created nothing and stores nothing
// under the key, so the same request is sent again with the SAME
// Idempotency-Key. Same caps as the Direct keyed retries: at most 3, never
// before Retry-After, and none when it asks for more than 10 s.
export const PERSON_CHECK_RETRY_DELAYS_MS = [1000, 2000, 4000]
const MAX_PERSON_CHECK_WAIT_MS = 10_000

async function withPersonCheckRetry<R>(args: TucopRampFetchArgs, run: () => Promise<R>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run()
    } catch (err) {
      const waitMs = personCheckRetryDelayMs(args, err, attempt)
      if (waitMs === null) throw err
      await new Promise((resolve) => setTimeout(resolve, waitMs))
    }
  }
}

function personCheckRetryDelayMs(
  args: TucopRampFetchArgs,
  err: unknown,
  attempt: number
): number | null {
  if (!(err instanceof TucopRampError) || err.code !== 'person_check_unavailable') return null
  if (args.method === 'GET' || !args.idempotencyKey) return null
  if (attempt >= PERSON_CHECK_RETRY_DELAYS_MS.length) return null
  const askedMs = (err.retryAfterSeconds ?? 0) * 1000
  const waitMs = Math.max(PERSON_CHECK_RETRY_DELAYS_MS[attempt], askedMs)
  return waitMs > MAX_PERSON_CHECK_WAIT_MS ? null : waitMs
}

export interface FetchedFile {
  contentType: string
  base64: string
}

// Variant for routes that answer raw bytes (the P2P proof file). Errors and
// retries are the same as tucopRampFetch.
export async function tucopRampFetchFile(args: TucopRampFetchArgs): Promise<FetchedFile> {
  const { data } = await tucopRampFetchAttempt(args, false, SIGNED_READ_RETRIES, readFile)
  return data
}

type ReadBody<T> = (response: Response) => Promise<T>

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text()
  return (text.length === 0 ? undefined : JSON.parse(text)) as T
}

async function readFile(response: Response): Promise<FetchedFile> {
  const contentType = (response.headers.get('Content-Type') ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase()
  const bytes = await response.arrayBuffer()
  return { contentType, base64: Buffer.from(bytes).toString('base64') }
}

// Codes answered by re-signing once with a fresh timestamp and nonce.
// proof_url_expired: the signed link behind proof-file ran out in transit.
const RESIGN_CODES: readonly string[] = [
  'signature_expired',
  'signature_replayed',
  'proof_url_expired',
]

// fetchWithTimeout sends a signed request once (its nonce is single use), so
// a signed read gets its transient retries here, each signed again with a
// fresh nonce. Signed mutations are never retried: the caller decides, with
// its idempotency key.
const SIGNED_READ_RETRIES = 2
const SIGNED_READ_BACKOFF_MS = 400

function canRetrySignedRead(args: TucopRampFetchArgs, readRetriesLeft: number): boolean {
  return args.method === 'GET' && !args.skipWalletAuth && readRetriesLeft > 0
}

async function retrySignedRead<T>(
  args: TucopRampFetchArgs,
  isSignatureRetry: boolean,
  readRetriesLeft: number,
  readBody: ReadBody<T>
): Promise<{ data: T; meta: ResponseMeta }> {
  const attempt = SIGNED_READ_RETRIES - readRetriesLeft + 1
  await new Promise((resolve) => setTimeout(resolve, SIGNED_READ_BACKOFF_MS * attempt))
  return tucopRampFetchAttempt(args, isSignatureRetry, readRetriesLeft - 1, readBody)
}

async function deviceHeadersFor(args: TucopRampFetchArgs): Promise<Record<string, string>> {
  if (!needsDeviceSession(args.upstreamPath)) return {}
  return deviceSessionHeaders({
    auth:
      !args.skipWalletAuth && args.walletAddress && args.keychainAccounts
        ? {
            walletAddress: args.walletAddress,
            keychainAccounts: args.keychainAccounts,
            sign: signTucopRampRequest,
          }
        : undefined,
    fresh: args.method === 'POST' && CREATE_ORDER_PATHS.includes(args.upstreamPath),
    baseUrl: args.baseUrl,
    fetchImpl: args.fetchImpl,
  })
}

async function tucopRampFetchAttempt<T>(
  args: TucopRampFetchArgs,
  isSignatureRetry: boolean,
  readRetriesLeft: number,
  readBody: ReadBody<T>,
  isDeviceRetry = false
): Promise<{ data: T; meta: ResponseMeta }> {
  assertUpstreamPath(args.upstreamPath)
  if (args.requestPath !== undefined) assertUpstreamPath(args.requestPath)
  const limitGroup = identityLimitGroup(args.method, args.upstreamPath)
  if (limitGroup && isIdentityLimitLocked(limitGroup)) throw localIdentityRefusal(limitGroup)
  const baseUrl = args.baseUrl ?? TUCOPRAMP_API_BASE_URL
  const doFetch: FetchImpl =
    args.fetchImpl ?? ((url, init) => fetchWithTimeout(url, init ?? null, REQUEST_TIMEOUT_MS))
  const url = `${baseUrl}${args.requestPath ?? args.upstreamPath}${args.queryString ? `?${args.queryString}` : ''}`

  const bodyStr =
    args.body === undefined ? undefined : JSON.stringify(checksumAddressFields(args.body))
  const headers: Record<string, string> = { ...args.extraHeaders }
  if (bodyStr !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  if (args.idempotencyKey !== undefined) {
    headers['Idempotency-Key'] = args.idempotencyKey
  }
  // Before signing: it can take a few seconds and the signature expires.
  Object.assign(headers, await deviceHeadersFor(args))

  if (!args.skipWalletAuth) {
    if (!args.walletAddress || !args.keychainAccounts) {
      throw new Error(
        'tucopRampFetch: walletAddress and keychainAccounts required unless skipWalletAuth=true'
      )
    }
    const signed = await signTucopRampRequest({
      method: args.method,
      upstreamPath: args.upstreamPath,
      body: bodyStr,
      walletAddress: args.walletAddress,
      keychainAccounts: args.keychainAccounts,
      now: args.now,
      nonce: args.nonce,
    })
    headers['X-Wallet-Address'] = args.walletAddress.toLowerCase()
    headers['X-Wallet-Timestamp'] = signed.timestamp
    headers['X-Wallet-Nonce'] = signed.nonce
    headers['X-Wallet-Signature'] = signed.signature
  }

  let response: Response
  try {
    response = await doFetch(url, {
      method: args.method,
      headers,
      body: bodyStr,
    })
  } catch (err) {
    if (canRetrySignedRead(args, readRetriesLeft)) {
      return retrySignedRead<T>(args, isSignatureRetry, readRetriesLeft, readBody)
    }
    throw err
  }

  if (response.ok) {
    const data = await readBody(response)
    return { data, meta: { headers: response.headers, status: response.status } }
  }

  const retryAfterHeader = response.headers.get('Retry-After')
  const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : undefined
  const envelope = await parseErrorEnvelope(response)

  Logger.warn(
    TAG,
    `${args.method} ${args.upstreamPath} failed`,
    `status=${response.status}`,
    `code=${envelope.code}`,
    envelope.request_id ? `request_id=${envelope.request_id}` : ''
  )

  if (
    response.status >= 500 &&
    envelope.code !== 'proxy_disabled' &&
    // A pause does not clear in seconds: answer it at once.
    envelope.code !== 'service_paused' &&
    canRetrySignedRead(args, readRetriesLeft)
  ) {
    return retrySignedRead<T>(args, isSignatureRetry, readRetriesLeft, readBody)
  }

  if (RESIGN_CODES.includes(envelope.code) && !args.skipWalletAuth && !isSignatureRetry) {
    Logger.info(TAG, `${envelope.code}; re-signing once with a fresh timestamp and nonce`)
    return tucopRampFetchAttempt(args, true, readRetriesLeft, readBody, isDeviceRetry)
  }

  // Refused before reaching the ramp, so an order sent again is not repeated.
  if (isDeviceSessionError(envelope.code) && !isDeviceRetry) {
    forgetDeviceSession()
    if (hasDeviceSession(await deviceHeadersFor(args))) {
      return tucopRampFetchAttempt(args, isSignatureRetry, readRetriesLeft, readBody, true)
    }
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
  rememberIdentityLimit(
    error.code,
    error.retryAfterSeconds,
    identityLimitGroup(args.method, args.upstreamPath)
  )
  reportServiceError(error, { api: 'p2p', method: args.method })
  throw error
}

// Parse the server's `Cache-Control: public, max-age=<seconds>` directive.
// Returns milliseconds or null if the header is missing/malformed. Only the
// max-age token is honoured; other directives are ignored.
export function parseCacheControlMaxAgeMs(headers: Headers): number | null {
  const raw = headers.get('Cache-Control')
  if (!raw) return null
  const match = raw.match(/max-age=(\d+)/i)
  if (!match) return null
  const seconds = Number(match[1])
  if (!Number.isFinite(seconds) || seconds < 0) return null
  return seconds * 1000
}

function assertUpstreamPath(path: string): void {
  if (!path.startsWith(UPSTREAM_PATH_PREFIX) && !isSignedBackendPath(path)) {
    throw new Error(
      `tucopramp: upstreamPath must start with "${UPSTREAM_PATH_PREFIX}" (Pattern B: wallet signs the upstream path, not the proxy-prefixed one). Got: "${path}"`
    )
  }
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex')
}

export async function parseErrorEnvelope(response: Response): Promise<ErrorEnvelope> {
  const text = await response.text()
  if (text.length === 0) {
    return { code: `http_${response.status}`, status: response.status }
  }
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && typeof parsed.code === 'string') {
      return parsed as ErrorEnvelope
    }
    // `code` is the contract ("Branch on this field only" in the spec) and
    // Ramp confirmed (2026-11 alignment) it is present on EVERY error body,
    // including the order-create bodies that also carry the legacy
    // `error_code` twin. This fallback is a belt only: it never fires on a
    // compliant response, and must never take priority over `code`.
    if (parsed && typeof parsed === 'object' && typeof parsed.error_code === 'string') {
      return {
        ...parsed,
        code: parsed.error_code,
        status: response.status,
        detail: typeof parsed.message === 'string' ? parsed.message : undefined,
      } as ErrorEnvelope
    }
    return {
      code: `http_${response.status}`,
      status: response.status,
      detail: text.slice(0, 500),
    }
  } catch {
    return {
      code: `http_${response.status}`,
      status: response.status,
      detail: text.slice(0, 500),
    }
  }
}
