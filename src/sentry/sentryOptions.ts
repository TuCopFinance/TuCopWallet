import type { Breadcrumb, Event } from '@sentry/core'

type SentryEnvironment = 'production' | 'development'

// Only two buckets exist in the Sentry project. Anything else (a typo in an
// env file, or the bundle id older builds used) is treated as production so a
// misconfigured build still shows up where someone looks.
export function normalizeSentryEnvironment(value: string | undefined): SentryEnvironment {
  return value?.trim().toLowerCase() === 'development' ? 'development' : 'production'
}

// Production keeps the shape the native SDK, sentry.gradle and
// sentry-xcode.sh use by default (`<bundleId>@<version>+<build>`, dist =
// build), so source maps and dSYMs uploaded at build time match the events.
// Dev builds share bundle id, version and build number with the store build;
// without a suffix their events land in the store release and break
// regression tracking ("resolved in next release").
export function buildSentryRelease(
  bundleId: string,
  version: string,
  buildNumber: string,
  environment: SentryEnvironment
): { release: string; dist: string } {
  const suffix = environment === 'production' ? '' : `-${environment}`
  return {
    release: `${bundleId}@${version}+${buildNumber}${suffix}`,
    dist: `${buildNumber}${suffix}`,
  }
}

// Debug-level console output (Logger.debug) fills the 100-breadcrumb buffer
// and pushes out the HTTP / navigation crumbs that explain an issue.
// Console lines from these tags can hold recovery phrase words; they never
// leave the device, whatever level they were logged at.
const PHRASE_LOG_TAGS = ['import/saga']

function breadcrumbText(breadcrumb: Breadcrumb): string {
  try {
    return `${breadcrumb.message ?? ''} ${JSON.stringify(breadcrumb.data ?? {})}`
  } catch {
    return breadcrumb.message ?? ''
  }
}

export function isNoiseBreadcrumb(breadcrumb: Breadcrumb): boolean {
  if (breadcrumb.category !== 'console') return false
  if (breadcrumb.level === 'debug') return true
  const text = breadcrumbText(breadcrumb)
  return PHRASE_LOG_TAGS.some((tag) => text.includes(tag))
}

const NETWORK_ERROR_CODES = new Set(['network_error', 'timeout'])
const NETWORK_TEXT_RE =
  /network request failed|network connection was lost|internet connection appears to be offline|failed to fetch|aborterror|timed? ?out|http request failed/i

function exceptionText(event: Event): string {
  return (event.exception?.values ?? []).map((v) => `${v.type ?? ''} ${v.value ?? ''}`).join(' ')
}

// A network-class failure captured while NetInfo reported the device offline
// says nothing about our code: the user already sees the offline state.
export function isOfflineNetworkNoise(event: Event): boolean {
  const connectivity = event.contexts?.connectivity as
    | { isConnected?: boolean; isInternetReachable?: boolean | null }
    | undefined
  const offline = connectivity?.isConnected === false || connectivity?.isInternetReachable === false
  if (!offline) return false
  const errorCode = event.tags?.errorCode
  if (typeof errorCode === 'string' && NETWORK_ERROR_CODES.has(errorCode)) return true
  return NETWORK_TEXT_RE.test(exceptionText(event))
}

// Balances (home) and cash-in providers (cico) come from a third-party API
// that answers 403 to sanctioned countries. Every 403 seen there came from
// geoblocked users, not from a defect.
const GEOBLOCKED_FEATURES = new Set(['home', 'cico'])

export function isGeoblockNoise(event: Event): boolean {
  const feature = event.tags?.feature
  if (typeof feature !== 'string' || !GEOBLOCKED_FEATURES.has(feature)) return false
  return /\b403\b/.test(exceptionText(event))
}
