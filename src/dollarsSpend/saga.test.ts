import BigNumber from 'bignumber.js'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { EffectProviders, StaticProvider } from 'redux-saga-test-plan/providers'
import { executeMultiSwap, executeMultiSwapSaga } from 'src/dollarsSpend/saga'
import {
  multiSwapCompleted,
  multiSwapLegExecuting,
  multiSwapLegSubmitted,
  multiSwapStarted,
  multiSwapLegsSkipped,
  multiSwapStepFailed,
  multiSwapStepSucceeded,
  multiSwapTransitionComplete,
} from 'src/dollarsSpend/slice'
import { SpendStep } from 'src/dollarsSpend/types'
import { inFlightAdvance } from 'src/lib/useTransactionInFlight/actions'
import { allInFlightSelector } from 'src/lib/useTransactionInFlight/selectors'
import { swapError, swapPending, swapStart, swapSuccess } from 'src/swap/slice'
import { fetchSwapQuoteForExecution } from 'src/swap/useSwapQuote'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import { walletAddressSelector } from 'src/web3/selectors'

jest.mock('src/swap/referencePrices', () => ({
  swapReferencePricesSelector: () => ({ goldPriceUsd: null, goldPriceFetchedAt: null }),
}))
jest.mock('src/swap/useSwapQuote', () => ({
  ...jest.requireActual('src/swap/useSwapQuote'),
  fetchSwapQuoteForExecution: jest.fn(),
}))

const MOCK_WALLET = '0x1234567890abcdef1234567890abcdef12345678'

const mockFromTokenUsat = {
  tokenId: 'celo-mainnet:usat',
  networkId: 'celo-mainnet',
  symbol: 'USAT',
  decimals: 6,
  balance: new BigNumber(100),
  priceUsd: new BigNumber(1),
  address: '0xd2ab00000000000000000000000000000000abcd',
} as any

const mockFromTokenUsdm = {
  tokenId: 'celo-mainnet:usdm',
  networkId: 'celo-mainnet',
  symbol: 'USDm',
  decimals: 18,
  balance: new BigNumber(50),
  priceUsd: new BigNumber(1),
  address: '0x765de816845861e75a25fca122bb6898b8b1282a',
} as any

const mockTokensById = {
  'celo-mainnet:usat': mockFromTokenUsat,
  'celo-mainnet:usdm': mockFromTokenUsdm,
}

const stepUsat: SpendStep = {
  tokenId: 'celo-mainnet:usat',
  symbol: 'USAT',
  amountUsd: new BigNumber(30),
  amountTokenWhole: new BigNumber(30),
  decimals: 6,
}
const stepUsdm: SpendStep = {
  tokenId: 'celo-mainnet:usdm',
  symbol: 'USDm',
  amountUsd: new BigNumber(50),
  amountTokenWhole: new BigNumber(50),
  decimals: 18,
}

const mockQuoteResult = (fromTokenId: string) => ({
  fromTokenId,
  toTokenId: 'celo-mainnet:copm',
  swapAmount: { FROM: new BigNumber(30), TO: new BigNumber(122_400) },
  price: '4080',
  provider: 'squid',
  estimatedPriceImpact: null,
  preparedTransactions: { type: 'possible', transactions: [], feeCurrency: mockFromTokenUsat },
  receivedAt: 1234567890,
  appFeePercentageIncludedInPrice: undefined,
  allowanceTarget: '0x0000000000000000000000000000000000000000',
  sellAmount: '30000000',
  swapType: 'same-chain' as const,
})

// Base providers shared across tests.
function baseProviders(): StaticProvider[] {
  return [
    [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
    [matchers.select.selector(tokensByIdSelector), mockTokensById],
    [matchers.select.selector(feeCurrenciesSelector), []],
  ]
}

describe('executeMultiSwapSaga', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest
      .mocked(fetchSwapQuoteForExecution)
      .mockResolvedValue(mockQuoteResult('celo-mainnet:usat') as any)
  })

  it('runs the happy path: 2 steps both succeed', async () => {
    let raceCallIndex = 0
    const raceProvider: EffectProviders = {
      race(_effect, _next) {
        raceCallIndex += 1
        return {
          success: { type: swapSuccess.type, payload: { swapId: `mocked-${raceCallIndex}` } },
        }
      },
    }

    const providers: (EffectProviders | StaticProvider)[] = [
      ...baseProviders(),
      [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult('celo-mainnet:usat')],
      raceProvider,
    ]

    await expectSaga(
      executeMultiSwapSaga,
      executeMultiSwap({ steps: [stepUsat, stepUsdm], toTokenId: 'celo-mainnet:copm' })
    )
      .provide(providers)
      .put(multiSwapStarted({ steps: [stepUsat, stepUsdm], destinationLabel: 'Pesos' }))
      .put(multiSwapStepSucceeded({ index: 0 }))
      .put(multiSwapStepSucceeded({ index: 1 }))
      .put(multiSwapCompleted())
      .not.put.actionType(multiSwapStepFailed.type)
      .silentRun()
  })

  it('stops without retrying when a leg is broadcast but its receipt wait fails', async () => {
    let raceCallIndex = 0
    const raceProvider: EffectProviders = {
      race(_effect, _next) {
        raceCallIndex += 1
        return { pending: { type: swapPending.type, payload: `mocked-${raceCallIndex}` } }
      },
    }

    const providers: (EffectProviders | StaticProvider)[] = [
      ...baseProviders(),
      [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult('celo-mainnet:usat')],
      raceProvider,
    ]
    // The leg's flow id holds a random swap id, so answer any `swap-*` key.
    const legFlows = new Proxy(
      {},
      {
        get: (_target, key) =>
          typeof key === 'string' && key.startsWith('swap-')
            ? { pollContext: { hash: '0xleg' } }
            : undefined,
      }
    )

    const result = await expectSaga(
      executeMultiSwapSaga,
      executeMultiSwap({ steps: [stepUsat, stepUsdm], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([[matchers.select(allInFlightSelector), legFlows], ...providers])
      .put(multiSwapLegSubmitted({ index: 0, attempt: 1 }))
      .put.like({
        action: {
          type: inFlightAdvance.type,
          payload: {
            toStatus: 'pending-confirmation',
            patch: { pollContext: { hash: '0xleg', receiptWaitFailed: true } },
          },
        },
      })
      .not.put.actionType(multiSwapStepFailed.type)
      .not.put.actionType(multiSwapCompleted.type)
      .not.put.actionType(multiSwapStepSucceeded.type)
      .silentRun()

    // One swapStart only: the pending leg is never re-sent and leg 1 never starts.
    expect(
      result.effects.put.filter((e: any) => e.payload.action.type === swapStart.type)
    ).toHaveLength(1)
    expect(raceCallIndex).toBe(1)
  })

  it('continues to the next leg when a step swap fails (post 2026-08-28 fix)', async () => {
    // Previously the saga bailed on the first leg failure via `return`, leaving
    // subsequent legs untouched. That behaviour lost planned USDT legs when
    // an earlier USDC leg tripped op-reth's in-flight limit or a fee-currency
    // misconfig. Post-fix the saga logs the failure to Sentry, dispatches
    // inFlightAdvance so the progress sheet keeps ticking, and CONTINUES to
    // the next leg. Only if ALL legs fail does it dispatch multiSwapStepFailed
    // (the all-legs-failed branch after the loop).
    jest.useRealTimers()
    let raceCallIndex = 0
    const raceProvider: EffectProviders = {
      race(_effect, _next) {
        raceCallIndex += 1
        if (raceCallIndex === 1) {
          // Leg 0 succeeds
          return { success: { type: swapSuccess.type, payload: { swapId: 'mocked-1' } } }
        }
        // Leg 1 fails; saga must continue past it (not halt)
        return { error: { type: swapError.type, payload: 'mocked-2' } }
      },
    }

    const providers: (EffectProviders | StaticProvider)[] = [
      ...baseProviders(),
      [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult('celo-mainnet:usat')],
      raceProvider,
    ]

    try {
      await expectSaga(
        executeMultiSwapSaga,
        executeMultiSwap({ steps: [stepUsat, stepUsdm], toTokenId: 'celo-mainnet:copm' })
      )
        .provide(providers)
        // With per-leg retry (2026-08-28 fix): leg 0 succeeds attempt 1, leg 1
        // fails attempt 1, delay 3s, leg 1 fails attempt 2 (retry exhausted).
        // Since leg 0 succeeded, legs.length > 0 -> multiSwapCompleted fires.
        // PartialSuccessSheet would NOT render because
        // failedAtIndex is never set - instead the success screen shows
        // aggregated totals over the legs that made it.
        .put(multiSwapStepSucceeded({ index: 0 }))
        .put.actionType(multiSwapCompleted.type)
        .not.put.actionType(multiSwapStepFailed.type)
        // Timeout must cover: leg 0 (~50ms), leg 1 attempt 1 fail (~50ms),
        // 3s retry delay, leg 1 attempt 2 fail (~50ms), + margin.
        .silentRun(6000)
    } finally {
      jest.useFakeTimers()
    }
  })

  it('sends nothing when one part has no fresh quote before the first send', async () => {
    jest.useRealTimers()
    jest
      .mocked(fetchSwapQuoteForExecution)
      .mockResolvedValueOnce(mockQuoteResult('celo-mainnet:usat') as any)
      .mockRejectedValueOnce(
        new Error('{"code":"swap_unavailable","reason":"price_impact_too_high"}')
      )
    try {
      await expectSaga(
        executeMultiSwapSaga,
        executeMultiSwap({ steps: [stepUsat, stepUsdm], toTokenId: 'celo-mainnet:copm' })
      )
        .provide(baseProviders())
        .put.like({ action: { type: multiSwapStepFailed.type, payload: { index: 0 } } })
        .put.actionType(multiSwapTransitionComplete.type)
        .not.put.actionType(multiSwapLegExecuting.type)
        .not.put.actionType(swapStart.type)
        .not.put.actionType(multiSwapCompleted.type)
        .silentRun(500)
      expect(fetchSwapQuoteForExecution).toHaveBeenCalledTimes(2)
    } finally {
      jest.useFakeTimers()
    }
  })

  it('stops after two failed legs instead of trying the rest', async () => {
    jest.useRealTimers()
    jest
      .mocked(fetchSwapQuoteForExecution)
      .mockResolvedValueOnce(mockQuoteResult('celo-mainnet:usat') as any)
      .mockResolvedValueOnce(mockQuoteResult('celo-mainnet:usat') as any)
      .mockResolvedValueOnce(mockQuoteResult('celo-mainnet:usat') as any)
      .mockRejectedValue(new Error('Squid 500'))
    try {
      await expectSaga(
        executeMultiSwapSaga,
        executeMultiSwap({
          steps: [stepUsat, stepUsdm, stepUsat],
          toTokenId: 'celo-mainnet:copm',
        })
      )
        .provide(baseProviders())
        .put.actionType(multiSwapStepFailed.type)
        .put(multiSwapLegsSkipped({ fromIndex: 2 }))
        .not.put.actionType(multiSwapCompleted.type)
        .silentRun(500)
      // 3 checks before sending, then legs 0 and 1.
      expect(fetchSwapQuoteForExecution).toHaveBeenCalledTimes(5)
    } finally {
      jest.useFakeTimers()
    }
  })

  it('emits stepFailed when a quote refetch throws', async () => {
    jest.useRealTimers()
    const quoteError = new Error('Squid 500')
    const providers: (EffectProviders | StaticProvider)[] = [
      ...baseProviders(),
      [matchers.call.fn(fetchSwapQuoteForExecution), Promise.reject(quoteError) as any],
    ]

    try {
      await expectSaga(
        executeMultiSwapSaga,
        executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
      )
        .provide(providers)
        .put.actionType(multiSwapStepFailed.type)
        .put.actionType(multiSwapTransitionComplete.type)
        .not.put.actionType(multiSwapCompleted.type)
        .silentRun(500)
    } finally {
      jest.useFakeTimers()
    }
  })
})
