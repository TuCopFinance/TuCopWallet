import { useSyncExternalStore } from 'react'
import { LossOffer } from 'src/swap/quoteGuards'

// The loss the person accepted on a ramp Pesos leg, for one amount only. In
// memory, never saved: a resumed or reopened flow asks again.
interface Entry {
  accepted: LossOffer | null
  // The last accepted loss, so a worse new offer says the price moved.
  lastBps: number | null
}

let entries: Record<string, Entry> = {}
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function acceptRampLoss(key: string, offer: LossOffer) {
  entries = { ...entries, [key]: { accepted: offer, lastBps: offer.totalBps } }
  emit()
}

export function unacceptRampLoss(key: string) {
  const entry = entries[key]
  if (!entry?.accepted) return
  entries = { ...entries, [key]: { ...entry, accepted: null } }
  emit()
}

export function rampAcceptedLoss(key: string | null): LossOffer | null {
  return key ? (entries[key]?.accepted ?? null) : null
}

export function rampLossChanged(key: string | null, offer: LossOffer | null): boolean {
  const last = key ? entries[key]?.lastBps : null
  return !!offer && last !== null && last !== undefined && offer.totalBps > last
}

export function forgetRampLosses() {
  entries = {}
  emit()
}

export function useRampAcceptedLoss(key: string | null): LossOffer | null {
  return useSyncExternalStore(subscribe, () => rampAcceptedLoss(key))
}
