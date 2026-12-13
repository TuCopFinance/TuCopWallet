// Type-only import: the earn saga imports this module, and loading the
// contract module there builds its client before viem's publicClient exists.
import type { Stake } from 'src/earn/marranitos/MarranitosContract'
import Logger from 'src/utils/Logger'
import { Address } from 'viem'

const TAG = 'earn/marranitos/stakesCache'

export type MarranitoStake = Stake & { index: number }

export interface StakesEntry {
  stakes: MarranitoStake[]
  // idle: never read; loading: first read in flight; loaded: last read ok;
  // error: last read failed, so the stakes are unknown.
  status: 'idle' | 'loading' | 'loaded' | 'error'
  at: number
}

// One store for every screen that shows Marranito stakes, so Inicio and
// Invertir share one contract read and update together after a withdraw.
const STAKES_TTL_MS = 60 * 1000
const IDLE: StakesEntry = { stakes: [], status: 'idle', at: 0 }
const NO_WALLET: StakesEntry = { stakes: [], status: 'loaded', at: 0 }

const entries = new Map<string, StakesEntry>()
const inflight = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
// Bumped on clear, so a read that started before it never writes back.
let generation = 0

function setEntry(key: string, entry: StakesEntry) {
  entries.set(key, entry)
  listeners.forEach((listener) => listener())
}

export function subscribeStakes(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getStakesEntry(address: string | null): StakesEntry {
  if (!address) return NO_WALLET
  return entries.get(address.toLowerCase()) ?? IDLE
}

export type ReadStakes = (address: Address) => Promise<Stake[]>

export function loadMarranitoStakes(
  address: string,
  force: boolean,
  readStakes: ReadStakes
): Promise<void> {
  const key = address.toLowerCase()
  const current = entries.get(key)
  if (!force && current?.status === 'loaded' && Date.now() - current.at < STAKES_TTL_MS) {
    return Promise.resolve()
  }
  const running = inflight.get(key)
  if (running) return running

  const startedAt = generation
  if (!current || current.status === 'idle') {
    setEntry(key, { ...IDLE, status: 'loading' })
  }
  const request = readStakes(address as Address)
    .then((userStakes) => {
      if (startedAt !== generation) return
      const open = userStakes
        .map((stake, index) => ({ ...stake, index }))
        .filter((stake) => !stake.claimed)
      setEntry(key, { stakes: open, status: 'loaded', at: Date.now() })
    })
    .catch((error) => {
      if (startedAt !== generation) return
      Logger.warn(TAG, 'Could not load Marranito stakes', error)
      setEntry(key, { ...(entries.get(key) ?? IDLE), status: 'error' })
    })
    .finally(() => {
      if (inflight.get(key) === request) inflight.delete(key)
    })
  inflight.set(key, request)
  return request
}

export function clearMarranitoStakesCache() {
  generation += 1
  entries.clear()
  inflight.clear()
  listeners.forEach((listener) => listener())
}
