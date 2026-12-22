import { useEffect, useState } from 'react'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { AuthenticationEvents } from 'src/analytics/Events'
import { checkPin, PIN_ATTEMPTS_STORAGE_KEY } from 'src/pincode/authentication'
import { removeStoredItem, retrieveStoredItem, storeItem } from 'src/storage/keychain'
import Logger from 'src/utils/Logger'

const TAG = 'pincode/pinAttempts'

export const FREE_PIN_ATTEMPTS = 5
// Wait after the 5th wrong PIN, then after each further one; the last step repeats.
const LOCK_MINUTES = [1, 5, 15, 60]
const MINUTE_MS = 60 * 1000

interface StoredAttempts {
  failures: number
  lockUntil: number
  lockMs: number
  lastSeen: number
}

const EMPTY: StoredAttempts = { failures: 0, lockUntil: 0, lockMs: 0, lastSeen: 0 }

let state: StoredAttempts | null = null
let loading: Promise<StoredAttempts> | null = null
// Deadline of the current lock on the monotonic clock, so changing the device clock while
// the app runs does not shorten it.
let monoDeadline: number | null = null
const listeners = new Set<() => void>()

const wallNow = () => Date.now()
const monoNow = () => performance.now()

export function lockMsForFailures(failures: number) {
  const step = failures - FREE_PIN_ATTEMPTS
  if (step < 0) {
    return 0
  }
  return LOCK_MINUTES[Math.min(step, LOCK_MINUTES.length - 1)] * MINUTE_MS
}

function parse(raw: string | null): StoredAttempts {
  if (!raw) {
    return { ...EMPTY }
  }
  try {
    const value = JSON.parse(raw)
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
    return {
      failures: num(value.failures),
      lockUntil: num(value.lockUntil),
      lockMs: num(value.lockMs),
      lastSeen: num(value.lastSeen),
    }
  } catch {
    return { ...EMPTY }
  }
}

async function load(): Promise<StoredAttempts> {
  if (state) {
    return state
  }
  if (!loading) {
    loading = (async () => {
      let raw: string | null = null
      try {
        raw = await retrieveStoredItem(PIN_ATTEMPTS_STORAGE_KEY)
      } catch (error) {
        Logger.warn(TAG, 'Could not read PIN attempts', error)
      }
      const stored = parse(raw)
      const now = wallNow()
      if (stored.lockMs > 0) {
        // A clock set back since the last write restarts the whole wait instead of extending
        // or skipping it; the wait is never longer than its own length.
        const remaining = now < stored.lastSeen ? stored.lockMs : stored.lockUntil - now
        const bounded = Math.min(Math.max(remaining, 0), stored.lockMs)
        monoDeadline = bounded > 0 ? monoNow() + bounded : null
      }
      state = stored
      loading = null
      return stored
    })()
  }
  return loading
}

async function persist(next: StoredAttempts) {
  state = next
  listeners.forEach((listener) => listener())
  try {
    if (next.failures === 0) {
      await removeStoredItem(PIN_ATTEMPTS_STORAGE_KEY)
    } else {
      await storeItem({ key: PIN_ATTEMPTS_STORAGE_KEY, value: JSON.stringify(next) })
    }
  } catch (error) {
    Logger.warn(TAG, 'Could not save PIN attempts', error)
  }
}

export function pinLockRemainingMsNow() {
  if (monoDeadline === null) {
    return 0
  }
  const remaining = monoDeadline - monoNow()
  if (remaining <= 0) {
    monoDeadline = null
    return 0
  }
  return remaining
}

export async function getPinLockRemainingMs() {
  await load()
  return pinLockRemainingMsNow()
}

export async function recordWrongPin() {
  const current = await load()
  const failures = current.failures + 1
  const lockMs = lockMsForFailures(failures)
  const now = wallNow()
  monoDeadline = lockMs > 0 ? monoNow() + lockMs : null
  await persist({
    failures,
    lockUntil: lockMs > 0 ? now + lockMs : 0,
    lockMs,
    lastSeen: Math.max(now, current.lastSeen),
  })
  if (lockMs > 0) {
    AppAnalytics.track(AuthenticationEvents.pin_lockout_started, {
      failures,
      lockout_seconds: lockMs / 1000,
    })
  }
  return { lockMs, attemptsLeft: Math.max(FREE_PIN_ATTEMPTS - failures, 0) }
}

export async function resetPinAttempts() {
  const current = await load()
  monoDeadline = null
  if (current.failures === 0 && current.lockMs === 0) {
    return
  }
  await persist({ ...EMPTY })
}

export type PinCheckResult =
  | { status: 'correct' }
  | { status: 'wrong'; attemptsLeft: number }
  | { status: 'locked'; lockMs: number }

/**
 * checkPin with the wrong-PIN limit: while a wait is running the PIN is not checked at all.
 * Biometry already proved the owner, so it skips the wait (ignoreLock) but still resets it.
 */
export async function checkPinWithLimit(
  pin: string,
  account: string,
  { ignoreLock = false }: { ignoreLock?: boolean } = {}
): Promise<PinCheckResult> {
  const remaining = await getPinLockRemainingMs()
  if (remaining > 0 && !ignoreLock) {
    return { status: 'locked', lockMs: remaining }
  }
  if (await checkPin(pin, account)) {
    await resetPinAttempts()
    return { status: 'correct' }
  }
  const { lockMs, attemptsLeft } = await recordWrongPin()
  return lockMs > 0 ? { status: 'locked', lockMs } : { status: 'wrong', attemptsLeft }
}

export function usePinLockRemainingMs(enabled: boolean) {
  const [remainingMs, setRemainingMs] = useState(() => (enabled ? pinLockRemainingMsNow() : 0))

  useEffect(() => {
    if (!enabled) {
      setRemainingMs(0)
      return
    }
    let active = true
    const update = () => {
      if (active) {
        setRemainingMs(pinLockRemainingMsNow())
      }
    }
    listeners.add(update)
    getPinLockRemainingMs()
      .then(update)
      .catch((error) => Logger.warn(TAG, 'Could not load PIN lock', error))
    return () => {
      active = false
      listeners.delete(update)
    }
  }, [enabled])

  const locked = remainingMs > 0
  useEffect(() => {
    if (!locked) {
      return
    }
    const id = setInterval(() => setRemainingMs(pinLockRemainingMsNow()), 1000)
    return () => clearInterval(id)
  }, [locked])

  return remainingMs
}

// Test-only: forget the in-memory copy so the next call reads storage again.
export function _resetPinAttemptsCacheForTests() {
  state = null
  loading = null
  monoDeadline = null
  listeners.clear()
}
