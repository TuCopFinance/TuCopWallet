import * as Sentry from '@sentry/react-native'
import type { SeverityLevel } from '@sentry/core'
import { SENTRY_ENABLED } from 'src/config'

// Crash path into Sentry: uncaught saga errors and React render errors.
// Business failures go through captureBusinessError only; Logger.error stays
// console-only on purpose.

type ReportSource = 'saga_middleware' | 'error_boundary'

interface ReportOptions {
  source: ReportSource
  tag?: string
  message?: string
  feature?: string
  action?: string
  level?: SeverityLevel
  contexts?: Record<string, Record<string, unknown>>
}

const DEDUPE_WINDOW_MS = 60 * 1000
const REPORTED_MESSAGE_WINDOW_MS = 10 * 1000
const MAX_TRACKED_KEYS = 200

const NETWORK_ERROR_PATTERNS = [
  'network request failed',
  'the network connection was lost',
  'the internet connection appears to be offline',
  'failed to fetch',
]

// Thrown or rejected for states the user chose or that are expected business
// outcomes. They are not defects and must never become Sentry events.
const EXPECTED_VALUES = new Set(['CANCELLED_PIN_INPUT', 'pinInputCanceled'])
const EXPECTED_MESSAGE_PATTERNS = [
  /POSITION_ALREADY_CLOSED/,
  /already claimed/i,
  /Cannot claim yet/,
  /user (rejected|denied|cancel)/i,
]

const lastSentByKey = new Map<string, number>()
const reportedObjects = new WeakSet<object>()
const reportedMessages = new Map<string, number>()

function prune(map: Map<string, number>, now: number, windowMs: number): void {
  if (map.size <= MAX_TRACKED_KEYS) return
  for (const [key, ts] of map) {
    if (now - ts > windowMs) map.delete(key)
  }
  if (map.size > MAX_TRACKED_KEYS) map.clear()
}

function messageOf(value: unknown): string {
  if (value instanceof Error) return value.message ?? ''
  if (typeof value === 'string') return value
  return ''
}

/**
 * Marks an error as already sent to Sentry (captureBusinessError calls this)
 * so a saga that rethrows it does not produce a second, untagged event.
 */
export function markErrorReported(value: unknown): void {
  if (value && typeof value === 'object') reportedObjects.add(value)
  const msg = messageOf(value)
  if (msg) {
    const now = Date.now()
    reportedMessages.set(msg, now)
    prune(reportedMessages, now, REPORTED_MESSAGE_WINDOW_MS)
  }
}

export function wasErrorReported(value: unknown): boolean {
  if (value && typeof value === 'object' && reportedObjects.has(value)) return true
  const msg = messageOf(value)
  if (!msg) return false
  const ts = reportedMessages.get(msg)
  return ts !== undefined && Date.now() - ts < REPORTED_MESSAGE_WINDOW_MS
}

export function isExpectedNonError(value: unknown, message?: string): boolean {
  if (typeof value === 'string' && EXPECTED_VALUES.has(value)) return true
  const errMsg = messageOf(value)
  if (EXPECTED_VALUES.has(errMsg)) return true
  const haystack = `${message ?? ''} ${errMsg}`
  return EXPECTED_MESSAGE_PATTERNS.some((re) => re.test(haystack))
}

function isPlainNetworkFailure(value: unknown, message?: string): boolean {
  if (value instanceof Error && value.name === 'AbortError') return true
  const errMsg = messageOf(value)
  if (errMsg === 'Aborted' || errMsg.includes('AbortError')) return true
  const haystack = `${message ?? ''} ${errMsg}`.toLowerCase()
  return NETWORK_ERROR_PATTERNS.some((p) => haystack.includes(p))
}

function stringifyValue(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

function featureFromTag(tag: string | undefined): string | undefined {
  if (!tag) return undefined
  const first = tag.split(/[/@:]/)[0]?.trim()
  return first ? first.slice(0, 64) : undefined
}

/**
 * Sends an error (captureException) or a message (captureMessage) to Sentry.
 * Returns true when an event was sent. Skips: Sentry disabled, expected
 * states, errors already reported via captureBusinessError, plain network
 * failures / aborts that killed a saga, and repeats of the same tag+message
 * inside DEDUPE_WINDOW_MS.
 */
export function reportErrorToSentry(error: unknown, options: ReportOptions): boolean {
  if (!SENTRY_ENABLED) return false
  const { source, tag, message } = options
  if (isExpectedNonError(error, message)) return false
  if (error !== undefined && wasErrorReported(error)) return false
  if (source !== 'error_boundary' && isPlainNetworkFailure(error, message)) return false

  const now = Date.now()
  const dedupeKey = `${source}|${tag ?? ''}|${message ?? messageOf(error)}`
  const last = lastSentByKey.get(dedupeKey)
  if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return false
  lastSentByKey.set(dedupeKey, now)
  prune(lastSentByKey, now, DEDUPE_WINDOW_MS)

  const feature = options.feature ?? featureFromTag(tag)
  Sentry.withScope((scope) => {
    scope.setLevel(options.level ?? 'error')
    scope.setTags({
      source,
      ...(feature ? { feature } : {}),
      ...(options.action ? { action: options.action } : {}),
      ...(tag ? { site_tag: tag.slice(0, 200) } : {}),
    })
    if (message) scope.setExtra('detail', message.slice(0, 1000))
    for (const [name, ctx] of Object.entries(options.contexts ?? {})) {
      scope.setContext(name, ctx)
    }
    if (error instanceof Error) {
      Sentry.captureException(error)
    } else if (error !== undefined && error !== null) {
      Sentry.captureException(new Error(`${message ? `${message}: ` : ''}${stringifyValue(error)}`))
    } else {
      Sentry.captureMessage(tag ? `${tag} :: ${message ?? ''}` : (message ?? 'unknown error'))
    }
  })
  if (error && typeof error === 'object') reportedObjects.add(error)
  return true
}

export function _resetReportErrorStateForTests(): void {
  lastSentByKey.clear()
  reportedMessages.clear()
}
