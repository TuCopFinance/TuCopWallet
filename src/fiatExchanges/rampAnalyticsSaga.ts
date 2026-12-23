import { PayloadAction } from '@reduxjs/toolkit'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { trackTxConfirmed, trackTxPending } from 'src/analytics/txTiming'
import { FiatExchangeEvents } from 'src/analytics/Events'
import type { WithdrawalPayout } from 'src/bridgeramp/api'
import type { MentoDirection } from 'src/bridgeramp/mentoRouter'
import {
  depositCreating,
  depositFailed,
  depositReady,
  depositSettled,
  payoutOutcome,
  swapBroadcast,
  swapConfirmed,
  swapFailed,
  withdrawAwaitingPayout,
  withdrawCreating,
  withdrawFailed,
  withdrawPayoutUpdated,
  withdrawReady,
} from 'src/bridgeramp/slice'
import { RampAnalyticsId, RampDirection, RampFunnelStage } from 'src/fiatExchanges/rampProviders'
import {
  offrampAdvance,
  offrampCreatingOrder,
  offrampError,
  offrampOrderCreated,
  offrampQuoteReady,
  offrampQuoting,
  onrampAdvance,
  onrampCreatingOrder,
  onrampError,
  onrampOrderCreated,
  onrampQuoteReady,
  onrampQuoting,
} from 'src/tucopramp/slice'
import { RootState } from 'src/redux/reducers'
import { call, select, takeEvery } from 'typed-redux-saga'

// Funnel instrumentation for both ramps.
//
// The flow screens are long and the sagas already carry the error handling, so
// rather than sprinkling track() calls through them this watcher listens to the
// slice actions the flows already dispatch. Adding a stage here never touches a
// screen, and a flow cannot forget to report one.
//
// Stages, in order: start -> quote -> order -> settlement. `ramp_flow_error`
// carries the last stage the run reached, which is what makes a drop-off
// attributable to a step.

const P2P: RampAnalyticsId = 'tucopramp_p2p'
const BRIDGE: RampAnalyticsId = 'tucopramp_bridge'

type Run = { ramp: RampAnalyticsId; direction: RampDirection }

const P2P_OFF: Run = { ramp: P2P, direction: 'offramp' }
const P2P_ON: Run = { ramp: P2P, direction: 'onramp' }
const BRIDGE_OFF: Run = { ramp: BRIDGE, direction: 'offramp' }
const BRIDGE_ON: Run = { ramp: BRIDGE, direction: 'onramp' }

// What each action means for the funnel. 'stage' only records progress without
// emitting, which is how `creating-order` is covered without double counting
// the order event.
type Step = 'start' | 'quote' | 'order' | 'completed' | 'error' | 'stage:order' | 'payout'

const STEPS: Record<string, { run: Run; step: Step }> = {
  [offrampQuoting.type]: { run: P2P_OFF, step: 'start' },
  [offrampQuoteReady.type]: { run: P2P_OFF, step: 'quote' },
  [offrampCreatingOrder.type]: { run: P2P_OFF, step: 'stage:order' },
  [offrampOrderCreated.type]: { run: P2P_OFF, step: 'order' },
  [offrampAdvance.type]: { run: P2P_OFF, step: 'completed' },
  [offrampError.type]: { run: P2P_OFF, step: 'error' },

  [onrampQuoting.type]: { run: P2P_ON, step: 'start' },
  [onrampQuoteReady.type]: { run: P2P_ON, step: 'quote' },
  [onrampCreatingOrder.type]: { run: P2P_ON, step: 'stage:order' },
  [onrampOrderCreated.type]: { run: P2P_ON, step: 'order' },
  [onrampAdvance.type]: { run: P2P_ON, step: 'completed' },
  [onrampError.type]: { run: P2P_ON, step: 'error' },

  [withdrawCreating.type]: { run: BRIDGE_OFF, step: 'start' },
  [withdrawReady.type]: { run: BRIDGE_OFF, step: 'quote' },
  [withdrawAwaitingPayout.type]: { run: BRIDGE_OFF, step: 'order' },
  [withdrawPayoutUpdated.type]: { run: BRIDGE_OFF, step: 'payout' },
  [withdrawFailed.type]: { run: BRIDGE_OFF, step: 'error' },
  // The run is resolved from the swap direction: the deposit conversion
  // dispatches the same action.
  [swapFailed.type]: { run: BRIDGE_OFF, step: 'error' },

  [depositCreating.type]: { run: BRIDGE_ON, step: 'start' },
  [depositReady.type]: { run: BRIDGE_ON, step: 'quote' },
  [depositSettled.type]: { run: BRIDGE_ON, step: 'completed' },
  [depositFailed.type]: { run: BRIDGE_ON, step: 'error' },
}

const WATCHED = Object.keys(STEPS)

// Statuses that end a TuCOP Ramp run without a completion. Without them a
// cancelled, expired or rejected order would never close its run.
const P2P_DEAD_ENDS = new Set(['cancelled', 'expired', 'rejected', 'refunded'])

// A quote left open this long is treated as abandoned, so the next quote
// counts as a new run instead of being swallowed as a re-quote.
const ABANDONED_AFTER_MS = 30 * 60 * 1000

// Last stage seen per run, so an error can say where it happened. Keyed by
// ramp + direction because the two ramps and the two directions are
// independent; a user can only have one run of each open at a time.
const lastStage = new Map<string, RampFunnelStage>()
const lastSeenAt = new Map<string, number>()
// Runs already reported as completed or failed. Polling re-dispatches the
// final status, and each repeat must not count as another completion.
const closed = new Set<string>()

const keyOf = (run: Run) => `${run.ramp}:${run.direction}`

function setStage(run: Run, stage: RampFunnelStage) {
  lastStage.set(keyOf(run), stage)
  lastSeenAt.set(keyOf(run), Date.now())
}

function isOpen(run: Run) {
  const seenAt = lastSeenAt.get(keyOf(run))
  return (
    lastStage.has(keyOf(run)) && seenAt !== undefined && Date.now() - seenAt < ABANDONED_AFTER_MS
  )
}

function start(run: Run) {
  // Amount edits and the expired-quote refetch before submit dispatch the
  // same quoting action mid-run; only a fresh run is a start.
  if (isOpen(run)) return
  closed.delete(keyOf(run))
  setStage(run, 'start')
  AppAnalytics.track(FiatExchangeEvents.ramp_flow_start, { ...run })
}

function close(run: Run) {
  lastStage.delete(keyOf(run))
  lastSeenAt.delete(keyOf(run))
  closed.add(keyOf(run))
}

function quoted(run: Run) {
  setStage(run, 'quote')
  AppAnalytics.track(FiatExchangeEvents.ramp_quote_ready, { ...run })
}

function ordered(run: Run) {
  setStage(run, 'order')
  AppAnalytics.track(FiatExchangeEvents.ramp_order_created, { ...run })
}

function finish(run: Run) {
  if (closed.has(keyOf(run))) return
  AppAnalytics.track(FiatExchangeEvents.ramp_flow_completed, { ...run })
  close(run)
}

function fail(run: Run, errorCode?: string) {
  if (closed.has(keyOf(run))) return
  AppAnalytics.track(FiatExchangeEvents.ramp_flow_error, {
    ...run,
    stage: lastStage.get(keyOf(run)) ?? 'start',
    errorCode,
  })
  close(run)
}

// Broadcast-to-receipt time of the ramp's Mento swap. A swap resumed from an
// earlier run has no broadcast time here, so it is not timed.
let swapTiming: { direction: MentoDirection; broadcastAt: number } | null = null

const SWAP_TIMING_ACTIONS = [swapBroadcast.type, swapConfirmed.type, swapFailed.type]

export function handleRampSwapTiming(
  action: PayloadAction<Record<string, unknown>>,
  swapDirection?: MentoDirection | null
) {
  if (action.type === swapBroadcast.type) {
    swapTiming =
      swapDirection && !action.payload?.resumed
        ? { direction: swapDirection, broadcastAt: Date.now() }
        : null
    return
  }
  if (!swapTiming) return
  const { direction, broadcastAt } = swapTiming
  const flow = direction === 'usdcToCopm' ? 'ramp_deposit_swap' : 'ramp_withdraw_swap'
  if (action.type === swapConfirmed.type) {
    trackTxConfirmed({ flow, broadcastAt, status: 'success' })
  } else if (action.payload?.code === 'reverted') {
    trackTxConfirmed({ flow, broadcastAt, status: 'reverted' })
  } else if (action.payload?.code === 'receipt_unknown') {
    trackTxPending({ flow, broadcastAt })
  }
  swapTiming = null
}

// Exported for the tests: a finished run must not leak its stage into the next.
export function resetRampFunnelStages() {
  lastStage.clear()
  lastSeenAt.clear()
  closed.clear()
  swapTiming = null
}

export function handleRampAnalyticsAction(
  action: PayloadAction<Record<string, unknown>>,
  swapDirection?: MentoDirection | null
) {
  const entry = STEPS[action.type]
  if (!entry) return
  const { step } = entry
  const run =
    action.type === swapFailed.type && swapDirection === 'usdcToCopm' ? BRIDGE_ON : entry.run

  switch (step) {
    case 'start':
      return start(run)
    case 'quote':
      return quoted(run)
    case 'order':
      return ordered(run)
    case 'stage:order':
      setStage(run, 'order')
      return
    case 'completed': {
      // tucopramp advances through many statuses on the same action; only the
      // final one is a completion.
      const status = action.payload?.status as string | undefined
      if (status === 'completed' || action.type === depositSettled.type) {
        finish(run)
      } else if (status && P2P_DEAD_ENDS.has(status)) {
        fail(run, `status_${status}`)
      }
      return
    }
    case 'payout': {
      // Reuse the slice's own mapping so this never drifts from the status the
      // reducer treats as final.
      const payout = action.payload as unknown as WithdrawalPayout
      const outcome = payoutOutcome(payout)
      if (outcome === 'completed') finish(run)
      if (outcome === 'failed') fail(run, `payout_${payout.status}`)
      return
    }
    case 'error': {
      const code = action.payload?.code as string | undefined
      // The deposit conversion waits for market hours and retries on its own;
      // the run is still alive.
      if (action.type === swapFailed.type && code === 'market_closed') return
      return fail(run, code)
    }
  }
}

function* trackRampAction(action: PayloadAction<Record<string, unknown>>) {
  const swapDirection = yield* select((s: RootState) => s.bridgeramp.swap.direction)
  yield* call(handleRampAnalyticsAction, action, swapDirection)
}

function* trackRampSwapTiming(action: PayloadAction<Record<string, unknown>>) {
  const swapDirection = yield* select((s: RootState) => s.bridgeramp.swap.direction)
  yield* call(handleRampSwapTiming, action, swapDirection)
}

export function* rampAnalyticsSaga() {
  yield* takeEvery(WATCHED, trackRampAction)
  yield* takeEvery(SWAP_TIMING_ACTIONS, trackRampSwapTiming)
}
