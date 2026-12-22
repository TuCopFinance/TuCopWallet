import AppAnalytics from 'src/analytics/AppAnalytics'
import { TransactionEvents } from 'src/analytics/Events'
import { TxFlow } from 'src/analytics/Properties'

// Broadcast-to-receipt time per flow, so slow confirmations are measured
// (p50/p95 per flow and version) instead of guessed from "check status" taps.
export function trackTxConfirmed({
  flow,
  broadcastAt,
  status,
}: {
  flow: TxFlow
  broadcastAt: number
  status: 'success' | 'reverted'
}) {
  AppAnalytics.track(TransactionEvents.tx_confirmed, {
    flow,
    status,
    durationMs: Math.max(0, Date.now() - broadcastAt),
  })
}

export function trackTxPending({ flow, broadcastAt }: { flow: TxFlow; broadcastAt: number }) {
  AppAnalytics.track(TransactionEvents.tx_pending, {
    flow,
    waitedMs: Math.max(0, Date.now() - broadcastAt),
  })
}
