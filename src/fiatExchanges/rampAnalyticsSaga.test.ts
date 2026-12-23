import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents, TransactionEvents } from 'src/analytics/Events'
import {
  depositCreating,
  depositFailed,
  depositSettled,
  swapBroadcast,
  swapConfirmed,
  swapFailed,
  withdrawCreating,
  withdrawFailed,
  withdrawPayoutUpdated,
  withdrawReady,
} from 'src/bridgeramp/slice'
import {
  handleRampAnalyticsAction,
  handleRampSwapTiming,
  resetRampFunnelStages,
} from 'src/fiatExchanges/rampAnalyticsSaga'
import {
  offrampAdvance,
  offrampError,
  offrampOrderCreated,
  offrampQuoteReady,
  offrampQuoting,
} from 'src/tucopramp/slice'

jest.mock('src/analytics/AppAnalytics')

const track = AppAnalytics.track as jest.Mock

// Feeds actions through the handler one by one, the way takeEvery would.
function feed(actions: unknown[]) {
  actions.forEach((action) => handleRampAnalyticsAction(action as never))
}

const eventNames = () => track.mock.calls.map((call) => call[0])

beforeEach(() => {
  jest.clearAllMocks()
  resetRampFunnelStages()
})

describe('rampAnalyticsSaga', () => {
  it('reports the TuCOP Ramp P2P withdraw funnel in order', () => {
    feed([
      offrampQuoting(),
      offrampQuoteReady({} as never),
      offrampOrderCreated({} as never),
      offrampAdvance({ status: 'completed' } as never),
    ])

    expect(eventNames()).toEqual([
      FiatExchangeEvents.ramp_flow_start,
      FiatExchangeEvents.ramp_quote_ready,
      FiatExchangeEvents.ramp_order_created,
      FiatExchangeEvents.ramp_flow_completed,
    ])
    track.mock.calls.forEach((call) => {
      expect(call[1]).toMatchObject({ ramp: 'tucopramp_p2p', direction: 'offramp' })
    })
  })

  it('does not report completion for a non-final advance', () => {
    feed([offrampQuoting(), offrampAdvance({ status: 'processing' } as never)])

    expect(eventNames()).toEqual([FiatExchangeEvents.ramp_flow_start])
  })

  it('attributes a failure to the last stage the run reached', () => {
    feed([
      offrampQuoting(),
      offrampQuoteReady({} as never),
      offrampError({ code: 'quote_expired' } as never),
    ])

    expect(track).toHaveBeenLastCalledWith(FiatExchangeEvents.ramp_flow_error, {
      ramp: 'tucopramp_p2p',
      direction: 'offramp',
      stage: 'quote',
      errorCode: 'quote_expired',
    })
  })

  it('reports the Bridge withdraw funnel, including the payout outcome', () => {
    feed([
      withdrawCreating({ copmAmountIn: '1000' } as never),
      withdrawReady({} as never),
      withdrawPayoutUpdated({ status: 'payment_processed' } as never),
    ])

    expect(eventNames()).toEqual([
      FiatExchangeEvents.ramp_flow_start,
      FiatExchangeEvents.ramp_quote_ready,
      FiatExchangeEvents.ramp_flow_completed,
    ])
    track.mock.calls.forEach((call) => {
      expect(call[1]).toMatchObject({ ramp: 'tucopramp_bridge', direction: 'offramp' })
    })
  })

  it('reports a returned Bridge payout as a failure', () => {
    feed([
      withdrawCreating({ copmAmountIn: '1000' } as never),
      withdrawPayoutUpdated({ status: 'returned' } as never),
    ])

    expect(track).toHaveBeenLastCalledWith(FiatExchangeEvents.ramp_flow_error, {
      ramp: 'tucopramp_bridge',
      direction: 'offramp',
      stage: 'start',
      errorCode: 'payout_returned',
    })
  })

  it('stays quiet while a Bridge payout is still processing', () => {
    feed([
      withdrawCreating({ copmAmountIn: '1000' } as never),
      withdrawPayoutUpdated({ status: 'payment_submitted' } as never),
    ])

    expect(eventNames()).toEqual([FiatExchangeEvents.ramp_flow_start])
  })

  it('reports the Bridge deposit funnel', () => {
    feed([depositCreating({} as never), depositSettled({ usdcBaseline: '0', at: 1 } as never)])

    expect(eventNames()).toEqual([
      FiatExchangeEvents.ramp_flow_start,
      FiatExchangeEvents.ramp_flow_completed,
    ])
    track.mock.calls.forEach((call) => {
      expect(call[1]).toMatchObject({ ramp: 'tucopramp_bridge', direction: 'onramp' })
    })
  })

  it('carries the error code on a failed Bridge run', () => {
    feed([
      withdrawCreating({ copmAmountIn: '1' } as never),
      withdrawFailed({ code: 'no_wallet' } as never),
    ])

    expect(track).toHaveBeenLastCalledWith(
      FiatExchangeEvents.ramp_flow_error,
      expect.objectContaining({ errorCode: 'no_wallet' })
    )
  })

  it('keeps the two ramps independent', () => {
    feed([
      offrampQuoting(),
      offrampQuoteReady({} as never),
      depositCreating({} as never),
      depositFailed({ code: 'deposit_boom' } as never),
    ])

    // The Bridge deposit failed at 'start'; the P2P run reaching 'quote' must
    // not bleed into it.
    expect(track).toHaveBeenLastCalledWith(FiatExchangeEvents.ramp_flow_error, {
      ramp: 'tucopramp_bridge',
      direction: 'onramp',
      stage: 'start',
      errorCode: 'deposit_boom',
    })
  })

  it('does not restart the run on a re-quote', () => {
    feed([
      offrampQuoting(),
      offrampQuoteReady({} as never),
      offrampQuoting(),
      offrampQuoteReady({} as never),
      offrampOrderCreated({} as never),
    ])

    expect(eventNames()).toEqual([
      FiatExchangeEvents.ramp_flow_start,
      FiatExchangeEvents.ramp_quote_ready,
      FiatExchangeEvents.ramp_quote_ready,
      FiatExchangeEvents.ramp_order_created,
    ])
  })

  it('treats a quote left open for over 30 minutes as abandoned', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(0)
    feed([offrampQuoting(), offrampQuoteReady({} as never)])
    now.mockReturnValue(31 * 60 * 1000)
    feed([offrampQuoting()])
    now.mockRestore()

    expect(eventNames()).toEqual([
      FiatExchangeEvents.ramp_flow_start,
      FiatExchangeEvents.ramp_quote_ready,
      FiatExchangeEvents.ramp_flow_start,
    ])
  })

  it('reports a repeated final status only once', () => {
    feed([
      withdrawCreating({ copmAmountIn: '1000' } as never),
      withdrawPayoutUpdated({ status: 'payment_processed' } as never),
      withdrawPayoutUpdated({ status: 'payment_processed' } as never),
      offrampQuoting(),
      offrampAdvance({ status: 'completed' } as never),
      offrampAdvance({ status: 'completed' } as never),
    ])

    expect(
      eventNames().filter((name) => name === FiatExchangeEvents.ramp_flow_completed)
    ).toHaveLength(2)
  })

  it('reports completion for a run resumed after a restart', () => {
    feed([offrampAdvance({ status: 'completed' } as never)])

    expect(eventNames()).toEqual([FiatExchangeEvents.ramp_flow_completed])
  })

  it('closes a cancelled, expired or rejected P2P run as an error', () => {
    feed([
      offrampQuoting(),
      offrampOrderCreated({} as never),
      offrampAdvance({ status: 'cancelled' } as never),
    ])

    expect(track).toHaveBeenLastCalledWith(FiatExchangeEvents.ramp_flow_error, {
      ramp: 'tucopramp_p2p',
      direction: 'offramp',
      stage: 'order',
      errorCode: 'status_cancelled',
    })
  })

  it('attributes a failed deposit conversion to the Bridge deposit run', () => {
    handleRampAnalyticsAction(depositCreating() as never)
    handleRampAnalyticsAction(swapFailed({ code: 'broadcast_failed' }) as never, 'usdcToCopm')

    expect(track).toHaveBeenLastCalledWith(FiatExchangeEvents.ramp_flow_error, {
      ramp: 'tucopramp_bridge',
      direction: 'onramp',
      stage: 'start',
      errorCode: 'broadcast_failed',
    })
  })

  it('keeps a withdraw conversion failure on the Bridge withdraw run', () => {
    handleRampAnalyticsAction(withdrawCreating({ copmAmountIn: '1' }) as never)
    handleRampAnalyticsAction(swapFailed({ code: 'broadcast_failed' }) as never, 'copmToUsdc')

    expect(track).toHaveBeenLastCalledWith(
      FiatExchangeEvents.ramp_flow_error,
      expect.objectContaining({ direction: 'offramp' })
    )
  })

  it('does not fail the run while the conversion waits for market hours', () => {
    handleRampAnalyticsAction(depositCreating() as never)
    handleRampAnalyticsAction(swapFailed({ code: 'market_closed' }) as never, 'usdcToCopm')

    expect(eventNames()).toEqual([FiatExchangeEvents.ramp_flow_start])
  })

  it('ignores actions it does not watch', () => {
    feed([{ type: 'something/else', payload: {} }])

    expect(track).not.toHaveBeenCalled()
  })
})

describe('ramp swap confirmation timing', () => {
  const broadcast = (resumed?: boolean) =>
    swapBroadcast({ approveTxHash: null, swapTxHash: '0xabc', resumed }) as never

  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 })
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('times the deposit conversion from broadcast to receipt', () => {
    handleRampSwapTiming(broadcast(), 'usdcToCopm')
    jest.advanceTimersByTime(4200)
    handleRampSwapTiming(swapConfirmed({ confirmedAt: 0 }) as never, 'usdcToCopm')

    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(TransactionEvents.tx_confirmed, {
      flow: 'ramp_deposit_swap',
      status: 'success',
      durationMs: 4200,
    })
  })

  it('reports a mined revert of the withdraw swap as confirmed reverted', () => {
    handleRampSwapTiming(broadcast(), 'copmToUsdc')
    jest.advanceTimersByTime(900)
    handleRampSwapTiming(swapFailed({ code: 'reverted' }) as never, 'copmToUsdc')

    expect(track).toHaveBeenCalledWith(TransactionEvents.tx_confirmed, {
      flow: 'ramp_withdraw_swap',
      status: 'reverted',
      durationMs: 900,
    })
  })

  it('reports a receipt wait that gave up as pending', () => {
    handleRampSwapTiming(broadcast(), 'copmToUsdc')
    jest.advanceTimersByTime(60_000)
    handleRampSwapTiming(swapFailed({ code: 'receipt_unknown' }) as never, 'copmToUsdc')

    expect(track).toHaveBeenCalledWith(TransactionEvents.tx_pending, {
      flow: 'ramp_withdraw_swap',
      waitedMs: 60_000,
    })
  })

  it('does not time a swap resumed from an earlier run, or report twice', () => {
    handleRampSwapTiming(broadcast(true), 'usdcToCopm')
    handleRampSwapTiming(swapConfirmed({ confirmedAt: 0 }) as never, 'usdcToCopm')
    expect(track).not.toHaveBeenCalled()

    handleRampSwapTiming(broadcast(), 'usdcToCopm')
    handleRampSwapTiming(swapConfirmed({ confirmedAt: 0 }) as never, 'usdcToCopm')
    handleRampSwapTiming(swapConfirmed({ confirmedAt: 0 }) as never, 'usdcToCopm')
    expect(track).toHaveBeenCalledTimes(1)
  })

  it('does not time a failure that happened before the broadcast', () => {
    handleRampSwapTiming(swapFailed({ code: 'broadcast_failed' }) as never, 'copmToUsdc')
    expect(track).not.toHaveBeenCalled()
  })
})
