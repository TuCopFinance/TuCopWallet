import type { ErrorKind } from 'src/lib/errors'

// Typed failure fields for analytics events (*_failed): one category set for
// HTTP and chain failures, plus a message that is safe to send.

export type AppErrorCategory =
  | 'validation'
  | 'auth'
  | 'not_found'
  | 'conflict'
  | 'limit'
  | 'rate_limited'
  | 'unavailable'
  | 'upstream'
  | 'internal'
  | 'network'
  | 'chain'
  | 'unknown'

export function categoryForStatus(status: number | undefined): AppErrorCategory {
  if (status == null || status === 0) return 'network'
  if (status === 400 || status === 422) return 'validation'
  if (status === 401 || status === 403) return 'auth'
  if (status === 404 || status === 410) return 'not_found'
  if (status === 409) return 'conflict'
  if (status === 429) return 'rate_limited'
  if (status === 503) return 'unavailable'
  if (status === 502 || status === 504) return 'upstream'
  if (status >= 500) return 'internal'
  if (status >= 400) return 'validation'
  return 'unknown'
}

const URL_RE = /https?:\/\/[^\s"'<>)]+/g
const ADDRESS_RE = /\b0x[a-fA-F0-9]{40}\b/g
const LONG_HEX_RE = /0x[a-fA-F0-9]{64,}/g

/**
 * Message safe for analytics properties: no URLs (RPC keys live in paths),
 * no addresses, no calldata / signed transactions, bounded length.
 */
export function cleanErrorMessage(message: string | undefined, maxLength = 200): string {
  if (!message) return ''
  const cleaned = message
    .replace(URL_RE, '<url>')
    .replace(LONG_HEX_RE, '<hex>')
    .replace(ADDRESS_RE, '<addr>')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength)}...` : cleaned
}

/**
 * Walks an error and its `cause` chain (viem nests HttpRequestError inside
 * higher-level errors) for an HTTP status and the request host.
 */
export function extractHttpMeta(error: unknown): { status?: number; host?: string } {
  let status: number | undefined
  let host: string | undefined
  let current: unknown = error
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
    const e = current as { status?: unknown; url?: unknown; cause?: unknown }
    if (status === undefined && typeof e.status === 'number') status = e.status
    if (host === undefined && typeof e.url === 'string') {
      try {
        host = new URL(e.url).hostname
      } catch {
        // not a URL; keep looking down the chain
      }
    }
    if (status !== undefined && host !== undefined) break
    current = e.cause
  }
  return { ...(status !== undefined ? { status } : {}), ...(host ? { host } : {}) }
}

const CHAIN_KINDS: ReadonlySet<ErrorKind> = new Set<ErrorKind>([
  'gas-insufficient',
  'slippage',
  'revert',
  'nonce-conflict',
])

/**
 * Category for a wallet-side failure: an HTTP status when one is known,
 * otherwise the classifyError kind (chain vs network).
 */
export function categoryForFailure(kind: ErrorKind, status?: number): AppErrorCategory {
  if (status !== undefined && status > 0) return categoryForStatus(status)
  if (CHAIN_KINDS.has(kind)) return 'chain'
  if (kind === 'rpc-timeout' || kind === 'connectivity' || kind === 'app-backgrounded') {
    return 'network'
  }
  return 'unknown'
}
