import { useEffect, useRef, useState } from 'react'

export interface DeadlineQuote {
  id: string
  expiresAt: string | null | undefined
  createdAt?: string | null
}

// When a quote stops being valid, measured on this device's clock from the moment the quote
// arrived. A phone clock that runs ahead or behind must never make a fresh quote look expired:
// - With created_at, the server's own TTL (expires_at - created_at) runs from arrival.
// - Without it, the device compares expires_at directly, but only when the quote was still
//   valid on arrival. A quote that already looked expired when it arrived gets no local
//   deadline (null) and the server's quote check decides instead, so confirm never loops.
export function quoteDeadline(arrivalMs: number, quote: DeadlineQuote): number | null {
  const expiresAt = Date.parse(quote.expiresAt ?? '')
  if (!Number.isFinite(expiresAt)) return null
  const createdAt = Date.parse(quote.createdAt ?? '')
  if (Number.isFinite(createdAt)) {
    const ttl = expiresAt - createdAt
    return ttl > 0 ? arrivalMs + ttl : null
  }
  return expiresAt > arrivalMs ? expiresAt : null
}

// The deadline of the quote on screen, fixed the first time each quote id is seen.
export function useQuoteDeadline(quote: DeadlineQuote | null): number | null {
  const seen = useRef<{ id: string; deadline: number | null } | null>(null)
  if (!quote) {
    seen.current = null
    return null
  }
  if (seen.current?.id !== quote.id) {
    seen.current = { id: quote.id, deadline: quoteDeadline(Date.now(), quote) }
  }
  return seen.current.deadline
}

export function isPastDeadline(deadline: number | null): boolean {
  return deadline !== null && Date.now() >= deadline
}

// Whole seconds left before the deadline, ticking once a second; null when there is none.
export function useSecondsLeft(deadline: number | null): number | null {
  const compute = () =>
    deadline === null ? null : Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
  const [seconds, setSeconds] = useState(compute)
  useEffect(() => {
    setSeconds(compute())
    if (deadline === null) return
    const timer = setInterval(() => setSeconds(compute()), 1000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline])
  return seconds
}

export function formatSecondsLeft(seconds: number): string {
  const ss = String(seconds % 60).padStart(2, '0')
  if (seconds >= 3600) {
    const hh = Math.floor(seconds / 3600)
    const mm = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')
    return `${hh}:${mm}:${ss}`
  }
  return `${Math.floor(seconds / 60)}:${ss}`
}
