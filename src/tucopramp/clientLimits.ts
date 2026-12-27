import BigNumber from 'bignumber.js'
import type { TFunction } from 'i18next'
import { useEffect, useRef, useState } from 'react'
import { Address } from 'viem'
import { dollarsLabel, pesosLabel } from 'src/bridgeramp/display'
import { refreshDirectOpLimits } from 'src/bridgeramp/directOpLimits'
import { bridgeRampSessionSelector } from 'src/bridgeramp/selectors'
import { useSelector } from 'src/redux/hooks'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import i18n from 'src/i18n'
import { FetchImpl, tucopRampFetch } from 'src/tucopramp/client'
import {
  CLIENT_LIMIT_EXCEEDED,
  CLIENT_LIMITS_UNAVAILABLE,
  ClientLimitCurrency,
  ClientLimitError,
  ClientLimitService,
  lastClientLimitError,
} from 'src/tucopramp/clientLimitErrors'
import { TucopRampError } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'
import { formatFeedTime } from 'src/utils/time'
import { getKeychainAccounts } from 'src/web3/contracts'
import { KeychainAccounts } from 'src/web3/KeychainAccounts'
import { walletAddressSelector } from 'src/web3/selectors'

const TAG = 'tucopramp/clientLimits'
const PARTY_SESSION_HEADER = 'X-TuCOPRamp-Party-Session'

// ---------- Wire types (GET /api/tucopramp/client-limits) ----------

export interface ClientLimitPeriod {
  limit: string
  used: string
  remaining: string
}

export interface ClientServiceLimits {
  currency: ClientLimitCurrency
  available: boolean
  // All null when the service is not available at the level.
  min_per_operation: string | null
  max_per_operation: string | null
  day: ClientLimitPeriod | null
  month: ClientLimitPeriod | null
  open_operations: { limit: number; current: number } | null
  // Contract v3. Unknown or missing means hard.
  limit_kind?: 'hard' | 'soft'
  // Only on direct deposit / withdraw: while set, no new deposit account or
  // withdrawal opens and deposit account details must stay hidden.
  paused_until?: string | null
}

export interface ClientNextLevel {
  level: number
  name: string
  missing: { completed_operations: number; days: number; incident_free_days: number }
  // Verifying identity skips the wait.
  verified_shortcut: boolean
}

export interface ClientLimitsHalf {
  level: number
  // An id (nuevo, basico, confiable, frecuente, comercio); copy comes from i18n.
  level_name: string
  manual: boolean
  blocked: boolean
  // Dropped one level after 180 days without a completed operation; one
  // completed operation brings it back. Absent from older backends.
  inactive?: boolean
  // P2P only, present when the request identified a wallet. false: this
  // wallet has no completed operation yet, so the services carry Nuevo
  // amounts while level / level_name stay the client's.
  wallet_proven?: boolean
  // Null at level 4+, on manual levels and for blocked clients.
  next_level: ClientNextLevel | null
  services: Partial<Record<ClientLimitService, ClientServiceLimits>>
}

export interface ClientLimitsResponse {
  // False while the backend flag is off: hide every level UI.
  enabled: boolean
  // Null when that credential was not sent.
  p2p: ClientLimitsHalf | null
  direct: ClientLimitsHalf | null
}

export type ClientLimitsHalfName = 'p2p' | 'direct'

// ---------- Fetcher ----------

export interface FetchClientLimitsArgs {
  // P2P half: signed with the wallet like /p2p, signed path /client-limits.
  p2p?: { walletAddress: Address; keychainAccounts: KeychainAccounts }
  // Direct half: the party session of the dollar ramp.
  partySession?: string | null
  // Overrides for tests.
  baseUrl?: string
  fetchImpl?: FetchImpl
  now?: () => number
  nonce?: () => string
}

// Either credential or both. Null when there is none to send (the backend
// would answer 401 credentials_required).
export async function fetchClientLimits(
  args: FetchClientLimitsArgs
): Promise<ClientLimitsResponse | null> {
  if (!args.p2p && !args.partySession) return null
  return tucopRampFetch<ClientLimitsResponse>({
    method: 'GET',
    upstreamPath: '/client-limits',
    walletAddress: args.p2p?.walletAddress,
    keychainAccounts: args.p2p?.keychainAccounts,
    skipWalletAuth: !args.p2p,
    extraHeaders: args.partySession ? { [PARTY_SESSION_HEADER]: args.partySession } : undefined,
    baseUrl: args.baseUrl,
    fetchImpl: args.fetchImpl,
    now: args.now,
    nonce: args.nonce,
  })
}

// The half a card should show: null when the feature is off or that half was
// not returned.
export function visibleHalf(
  response: ClientLimitsResponse | null | undefined,
  half: ClientLimitsHalfName
): ClientLimitsHalf | null {
  if (!response || response.enabled !== true) return null
  return response[half] ?? null
}

// Fetched once per mount, as soon as the credential for the half exists (the
// party session appears after the dollar flow opens it). Any failure hides
// the card: the limits are informative, the server enforces them anyway.
export function useClientLimits(half: ClientLimitsHalfName): ClientLimitsHalf | null {
  return useClientLimitsState(half).limits
}

export interface ClientLimitsState {
  limits: ClientLimitsHalf | null
  // 'idle': not requested (disabled or no credential yet). 'unreachable': the
  // backend could not be reached or failed (5xx); a 4xx or the backend saying
  // it cannot check counts as 'loaded' with no limits.
  status: 'idle' | 'loading' | 'loaded' | 'unreachable'
}

// Same fetch as useClientLimits, with its status. `enabled` false holds the
// signed p2p request until the wallet is unlocked; a new `attempt` fetches again.
export const CLIENT_LIMITS_QUIET_RETRY_MS = 5000

export function useClientLimitsState(
  half: ClientLimitsHalfName,
  enabled = true,
  attempt = 0
): ClientLimitsState {
  const walletAddress = useSelector(walletAddressSelector)
  const session = useSelector(bridgeRampSessionSelector)
  const partySession =
    half === 'direct' && session && session.expiresAt * 1000 > Date.now() ? session.token : null
  const [state, setState] = useState<ClientLimitsState>({ limits: null, status: 'idle' })
  const requested = useRef(false)
  const requestedAttempt = useRef(attempt)
  const mounted = useRef(true)
  // Only the latest request may write: a retry must not be overwritten by an
  // older one still in its quiet wait.
  const latestRun = useRef(0)

  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )

  // The dollar screens that read the person's level also refresh the tier's
  // per-operation amounts with the same session.
  useEffect(() => {
    if (partySession) refreshDirectOpLimits(partySession).catch(() => undefined)
  }, [partySession])

  useEffect(() => {
    if (requestedAttempt.current !== attempt) {
      requestedAttempt.current = attempt
      requested.current = false
    }
    if (requested.current || !enabled) return
    if (half === 'p2p' && !walletAddress) return
    if (half === 'direct' && !partySession) return
    requested.current = true
    const run = ++latestRun.current
    const current = () => mounted.current && latestRun.current === run
    setState({ limits: null, status: 'loading' })
    const load = () => loadClientLimitsHalf(half, walletAddress as Address | null, partySession)
    load()
      .catch(async (err) => {
        if (isExpectedClientLimitsError(err)) throw err
        // A backend restart drops every request for about 15 s, longer than the
        // client's own retries; one more try later saves a false "not available".
        await new Promise((resolve) => setTimeout(resolve, CLIENT_LIMITS_QUIET_RETRY_MS))
        if (!current()) throw err
        return load()
      })
      .then((result) => {
        if (current()) setState({ limits: result, status: 'loaded' })
      })
      .catch((err) => {
        const expected = reportClientLimitsFetchError(err)
        if (current()) {
          setState({ limits: null, status: expected ? 'loaded' : 'unreachable' })
        }
      })
  }, [half, walletAddress, partySession, enabled, attempt])

  return state
}

async function loadClientLimitsHalf(
  half: ClientLimitsHalfName,
  walletAddress: Address | null,
  partySession: string | null
): Promise<ClientLimitsHalf | null> {
  const response =
    half === 'p2p' && walletAddress
      ? await fetchClientLimits({
          p2p: { walletAddress, keychainAccounts: await getKeychainAccounts() },
        })
      : await fetchClientLimits({ partySession })
  return visibleHalf(response, half)
}

// True when the failure is expected (the card just stays hidden).
// 4xx (credentials, expired session) and the backend saying it cannot check
// are expected: the card just stays hidden.
function isExpectedClientLimitsError(err: unknown): boolean {
  return (
    err instanceof TucopRampError &&
    (err.httpStatus < 500 || err.code === CLIENT_LIMITS_UNAVAILABLE)
  )
}

function reportClientLimitsFetchError(err: unknown): boolean {
  Logger.warn(TAG, 'client limits fetch failed', err)
  if (isExpectedClientLimitsError(err)) return true
  captureBusinessError(err instanceof Error ? err : new Error(String(err)), {
    feature: 'tucopramp',
    provider: 'internal',
    action: 'client_limits_fetch',
    errorCode: err instanceof TucopRampError ? err.code : 'unknown',
  })
  return false
}

// ---------- Copy ----------

const LEVEL_NAMES: ReadonlySet<string> = new Set([
  'nuevo',
  'basico',
  'confiable',
  'frecuente',
  'comercio',
])

// Why the level refuses a service outright, as a short reason for a chooser row. Unknown limits
// (loading, failed, flag off) never refuse.
export function levelRefusalShort(
  t: TFunction,
  half: ClientLimitsHalf | null | undefined,
  service: ClientLimitService
): string | null {
  if (!half) return null
  if (half.blocked) return t('clientLimits.blockedShort')
  if (half.services[service]?.available === false) return t('clientLimits.notAvailableShort')
  return null
}

export function levelLabel(t: TFunction, levelName: string, level: number): string {
  return LEVEL_NAMES.has(levelName)
    ? t(`clientLimits.levels.${levelName}`)
    : t('clientLimits.levels.unknown', { level })
}

// COP as pesos, USDC as dollars; never the ticker.
export function limitAmountLabel(
  t: TFunction,
  amount: string | null | undefined,
  currency: ClientLimitCurrency
): string {
  const value = new BigNumber(amount ?? 0)
  const safe = value.isFinite() ? value : new BigNumber(0)
  return currency === 'USDC' ? dollarsLabel(t, safe) : pesosLabel(t, safe)
}

function joinList(t: TFunction, items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')}${t('clientLimits.missing.and')}${items[items.length - 1]}`
}

// "Te faltan 5 operaciones y 30 días para subir a Confiable, o verifica tu
// identidad." Null when there is nothing to say.
export function nextLevelHint(t: TFunction, next: ClientNextLevel | null): string | null {
  if (!next) return null
  const level = levelLabel(t, next.name, next.level)
  const items: string[] = []
  const { completed_operations: operations, days, incident_free_days: clean } = next.missing
  if (operations > 0) items.push(t('clientLimits.missing.operations', { count: operations }))
  if (days > 0) items.push(t('clientLimits.missing.days', { count: days }))
  if (clean > 0) items.push(t('clientLimits.missing.incidentFreeDays', { count: clean }))
  if (items.length === 0) {
    return next.verified_shortcut ? t('clientLimits.nextLevel.verifyOnly', { level }) : null
  }
  return t(
    next.verified_shortcut
      ? 'clientLimits.nextLevel.missingOrVerify'
      : 'clientLimits.nextLevel.missing',
    { missing: joinList(t, items), level }
  )
}

// Local time of a reset, as the activity feed shows dates.
export function resetsAtLabel(resetsAt: string | null | undefined): string | null {
  if (!resetsAt) return null
  const ms = new Date(resetsAt).getTime()
  if (!Number.isFinite(ms)) return null
  return formatFeedTime(ms, i18n)
}

// The person's own limit was hit. Without the detail (unknown check, or the
// app restarted since) it falls back to a generic line that still says it is
// about their level.
export function clientLimitErrorMessage(t: TFunction, detail: ClientLimitError | null): string {
  if (!detail) return t('clientLimits.errors.generic')
  // Soft limit hit: the service is paused for this client, not refused.
  const pausedUntil = resetsAtLabel(detail.paused_until)
  if (pausedUntil) return t('clientLimits.errors.paused', { time: pausedUntil })
  const limit = limitAmountLabel(t, detail.limit, detail.currency)
  const remaining = limitAmountLabel(t, detail.remaining, detail.currency)
  let message: string
  switch (detail.check) {
    case 'blocked':
    case 'unavailable':
      message = t(`clientLimits.errors.${detail.check}`)
      break
    case 'below_minimum':
    case 'above_maximum':
      message = detail.limit
        ? t(`clientLimits.errors.${detail.check}`, { limit })
        : t('clientLimits.errors.generic')
      break
    case 'day':
    case 'month':
      message = detail.limit
        ? t(`clientLimits.errors.${detail.check}`, { limit, remaining })
        : t('clientLimits.errors.generic')
      break
    case 'identity_mismatch':
      message = t('clientLimits.errors.identity_mismatch')
      break
    // Capacity of the whole service, not the person's: no reset suffix, the
    // copy carries the date itself.
    case 'service_paused':
    case 'capacity_reached': {
      const reopens = resetsAtLabel(detail.resets_at)
      return reopens
        ? t(`clientLimits.errors.${detail.check}`, { time: reopens })
        : t(`clientLimits.errors.${detail.check}NoTime`)
    }
    case 'open_operations': {
      const count = Number(detail.limit)
      message = Number.isFinite(count)
        ? t('clientLimits.errors.open_operations', { count })
        : t('clientLimits.errors.generic')
      break
    }
    default:
      message = t('clientLimits.errors.generic')
  }
  const resets = resetsAtLabel(detail.resets_at)
  return resets ? `${message} ${t('clientLimits.errors.resetsAt', { time: resets })}` : message
}

// Copy for the two client limit codes, or null for any other code so the
// caller keeps its own mapping.
export function clientLimitCopyForCode(
  t: TFunction,
  code: string | null | undefined,
  service: ClientLimitService
): string | null {
  if (code === CLIENT_LIMITS_UNAVAILABLE) return t('clientLimits.errors.unavailableCheck')
  if (code === CLIENT_LIMIT_EXCEEDED) {
    return clientLimitErrorMessage(t, lastClientLimitError(service))
  }
  return null
}
