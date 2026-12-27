import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { finishExchange } from 'src/swap/finishExchange'
import SwapReview from 'src/swap/SwapReview'
import { swapStart, walletActivationStart } from 'src/swap/slice'
import { useSwapFlowQuote, useSwapTokens } from 'src/swap/useSwapFlow'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import { Screens } from 'src/navigator/Screens'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')
jest.mock('uuid', () => ({ v4: () => 'act-1' }))
jest.mock('src/swap/finishExchange')
jest.mock('src/swap/useSwapFlow', () => ({
  ...jest.requireActual('src/swap/useSwapFlow'),
  useSwapTokens: jest.fn(),
  useSwapFlowQuote: jest.fn(),
}))

const pesos = {
  tokenId: networkConfig.copmTokenId,
  networkId: NetworkId['celo-mainnet'],
  address: '0x8a567e2ae79ca692bd748ab832081c45de4041ea',
  symbol: 'COPm',
  name: 'COPm',
  decimals: 18,
  balance: new BigNumber(948500),
  priceUsd: new BigNumber(0.00025),
  lastKnownPriceUsd: new BigNumber(0.00025),
  priceFetchedAt: Date.now(),
} as TokenBalance

const dolares = {
  tokenId: DOLARES_VIRTUAL_TOKEN_ID,
  networkId: NetworkId['celo-mainnet'],
  address: null,
  symbol: 'Dolares',
  name: 'Dolares',
  decimals: 2,
  balance: new BigNumber(0),
  priceUsd: new BigNumber(1),
  lastKnownPriceUsd: new BigNumber(1),
  priceFetchedAt: Date.now(),
} as TokenBalance

const usdt = {
  ...dolares,
  tokenId: networkConfig.usdtTokenId,
  address: '0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e',
  symbol: 'USDT',
  decimals: 6,
} as TokenBalance

const preparedTransactions = {
  type: 'possible' as const,
  transactions: [
    {
      from: '0x0000000000000000000000000000000000007e57',
      to: '0x0000000000000000000000000000000000000001',
      data: '0x00',
      gas: BigInt(100000),
      maxFeePerGas: BigInt(1),
      maxPriorityFeePerGas: BigInt(1),
      _baseFeePerGas: BigInt(1),
    },
  ],
  feeCurrency: pesos,
}

function quote(receivedAt: number) {
  return {
    swapType: 'same-chain',
    toTokenId: usdt.tokenId,
    fromTokenId: pesos.tokenId,
    swapAmount: new BigNumber(100000),
    price: '0.0002421',
    provider: 'squid',
    estimatedPriceImpact: '0.1',
    preparedTransactions,
    receivedAt,
    allowanceTarget: '0x0000000000000000000000000000000000000002',
    appFeePercentageIncludedInPrice: undefined,
    sellAmount: '100000',
  }
}

const reviewParams = {
  fromTokenId: pesos.tokenId,
  toTokenId: DOLARES_VIRTUAL_TOKEN_ID,
  amount: '100000',
  origin: 'home' as const,
  totalSteps: 3 as const,
}

const mockRefresh = jest.fn()

function mockFlow(overrides: Record<string, unknown> = {}) {
  jest.mocked(useSwapFlowQuote).mockReturnValue({
    fromToken: pesos,
    toToken: dolares,
    quoteToToken: usdt,
    fromTokenBalance: pesos.balance,
    isVirtualDolares: false,
    parsedAmount: new BigNumber(100000),
    quote: quote(1),
    noQuoteForPair: false,
    multiSwapPlan: null,
    multiSwapQuote: { perStepQuotes: [] },
    loading: false,
    receiveAmount: new BigNumber(24.21),
    networkFee: { token: pesos, amount: new BigNumber(12), maxAmount: new BigNumber(18) },
    networkFeeLocal: new BigNumber(12),
    appFee: undefined,
    slippagePercentage: '0.3',
    issue: null,
    canContinue: true,
    refresh: mockRefresh,
    tokensById: { [pesos.tokenId]: pesos, [usdt.tokenId]: usdt },
    ...overrides,
  } as unknown as ReturnType<typeof useSwapFlowQuote>)
}

function renderScreen(store = createMockStore({})) {
  const tree = render(
    <Provider store={store}>
      <SwapReview {...getMockStackScreenProps(Screens.SwapReview, reviewParams)} />
    </Provider>
  )
  return { ...tree, store }
}

describe('SwapReview', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(useSwapTokens).mockReturnValue({
      areSwapTokensShuffled: false,
    } as unknown as ReturnType<typeof useSwapTokens>)
    mockFlow()
  })

  it('shows the rows, the total from Pesos and the CTA with the amount', () => {
    const { getByTestId, getByText, queryByTestId } = renderScreen()
    expect(getByText('swapFlow.review.title', { exact: false })).toBeTruthy()
    expect(getByText('swapFlow.review.irreversible', { exact: false })).toBeTruthy()
    expect(getByTestId('LineItemRow/SwapReview/YouSwap')).toBeTruthy()
    expect(getByTestId('LineItemRow/SwapReview/YouReceive')).toBeTruthy()
    expect(getByText('swapFlow.review.arrivesAs', { exact: false })).toBeTruthy()
    // Pagas holds everything that leaves the wallet; the parts are one tap away.
    expect(getByTestId('LineItemRowTitle/SwapReview/YouSwap')).toHaveTextContent(
      'swapFlow.review.youPay'
    )
    expect(queryByTestId('LineItemRow/SwapReview/DollarPrice')).toBeNull()
    expect(queryByTestId('LineItemRow/SwapReview/NetworkFee')).toBeNull()
    fireEvent.press(getByTestId('SwapReview/Details/Toggle'))
    expect(getByTestId('LineItemRow/SwapReview/DollarPrice')).toBeTruthy()
    expect(getByTestId('LineItemRow/SwapReview/Total')).toBeTruthy()
    expect(getByTestId('LineItemRow/SwapReview/NetworkFee')).toBeTruthy()
    expect(getByTestId('SwapReview/Confirm')).toHaveTextContent('swapFlow.review.cta')
  })

  it('re-quotes on the CTA and sends the swap when the value did not move', () => {
    const { getByTestId, store, rerender } = renderScreen()
    fireEvent.press(getByTestId('SwapReview/Confirm'))
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    expect(store.getActions()).toEqual([])

    // Fresh quote with the same receive amount.
    mockFlow({ quote: quote(2) })
    rerender(
      <Provider store={store}>
        <SwapReview {...getMockStackScreenProps(Screens.SwapReview, reviewParams)} />
      </Provider>
    )
    const started = store.getActions().filter((a) => a.type === swapStart.type)
    expect(started).toHaveLength(1)
    expect(started[0].payload).toEqual(
      expect.objectContaining({
        origin: 'home',
        userInput: expect.objectContaining({
          fromTokenId: pesos.tokenId,
          toTokenId: usdt.tokenId,
        }),
      })
    )
  })

  it('shows "Este valor venció" instead of sending when the value moved', () => {
    const { getByTestId, store, rerender, queryByText } = renderScreen()
    fireEvent.press(getByTestId('SwapReview/Confirm'))

    mockFlow({ quote: quote(2), receiveAmount: new BigNumber(23.9) })
    rerender(
      <Provider store={store}>
        <SwapReview {...getMockStackScreenProps(Screens.SwapReview, reviewParams)} />
      </Provider>
    )
    expect(store.getActions().filter((a) => a.type === swapStart.type)).toHaveLength(0)
    expect(getByTestId('SwapReview/Expired')).toBeTruthy()
    expect(queryByText('swapFlow.review.irreversible', { exact: false })).toBeNull()
    expect(getByTestId('SwapReview/Confirm')).toHaveTextContent('swapFlow.review.refresh')

    fireEvent.press(getByTestId('SwapReview/Confirm'))
    expect(mockRefresh).toHaveBeenCalledTimes(2)
  })

  it('warns about the price impact above the threshold', () => {
    mockFlow({ quote: { ...quote(1), estimatedPriceImpact: '6' } })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapReview/PriceImpact')).toBeTruthy()
  })

  it('shows the loss as a lower bound when only that is known', () => {
    const priceCost = { percent: '3.2', measured: false, side: 'sell', amount: '6400' }
    mockFlow({ quote: { ...quote(1), priceCost } })
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('LineItemRowTitle/SwapReview/PriceCost')).toHaveTextContent(
      'swapFlow.review.loss'
    )
    expect(getByTestId('LineItemRow/SwapReview/PriceCost')).toHaveTextContent(
      /swapFlow\.review\.lossAtLeast.*"percent":"3,2"/
    )
    fireEvent.press(getByTestId('SwapReview/Details/Toggle'))
    expect(queryByTestId('LineItemRow/SwapReview/LossAmount')).toBeNull()
  })

  it('shows the cost on every priced swap, also at 2% or less', () => {
    const priceCost = { percent: '0.6', measured: true, side: 'sell', amount: '1200' }
    mockFlow({ quote: { ...quote(1), priceCost } })
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('LineItemRow/SwapReview/PriceCost')).toHaveTextContent(
      /swapFlow\.review\.lossValue.*"percent":"0,6"/
    )
    // The loss is a percent only, never in money (user, 2026-12-27).
    fireEvent.press(getByTestId('SwapReview/Details/Toggle'))
    expect(queryByTestId('LineItemRow/SwapReview/LossAmount')).toBeNull()
  })

  it('before the loss is accepted, shows what the person gets at least and what it costs', () => {
    const offer = { totalBps: 800, percent: '8', side: 'sell', amount: '12000', receive: '23.5' }
    mockFlow({
      quote: null,
      receiveAmount: null,
      networkFee: undefined,
      networkFeeLocal: undefined,
      issue: { kind: 'acceptLoss', offer, changed: false, maxAmount: null },
      lossToAccept: offer,
      canContinue: false,
    })
    const { getByTestId, getByText, queryByTestId } = renderScreen()
    expect(getByText('swapFlow.review.youReceiveAtLeast')).toBeTruthy()
    expect(getByTestId('LineItemRow/SwapReview/YouReceive')).toHaveTextContent(/US\$23,50/)
    expect(getByTestId('LineItemRow/SwapReview/PriceCost')).toHaveTextContent(
      /swapFlow\.review\.lossValue.*"percent":"8,0"/
    )
    // No fee and no money line: nothing left for the detail, so it is not shown.
    expect(queryByTestId('SwapReview/Details/Toggle')).toBeNull()
    expect(queryByTestId('LineItemRowTitle/SwapReview/NetworkFee')).toBeNull()
  })

  it('offers no Reintentar when the backend said the loss is too large', () => {
    mockFlow({
      issue: { kind: 'noGoodPrice', maxAmount: null, tooLarge: 'loss' },
      canContinue: false,
    })
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('SwapReview/Issue/LineError')).toHaveTextContent(
      'swapFlow.amount.lossTooLarge',
      { normalizeWhitespace: true }
    )
    expect(queryByTestId('SwapReview/Retry')).toBeNull()
  })

  it('leaves the loss row out when nothing could be measured and says so in the detail', () => {
    mockFlow({ quote: { ...quote(1), priceCost: null } })
    const { getByTestId, queryByTestId } = renderScreen()
    expect(queryByTestId('LineItemRow/SwapReview/PriceCost')).toBeNull()
    fireEvent.press(getByTestId('SwapReview/Details/Toggle'))
    expect(getByTestId('LineItemRow/SwapReview/Details/LossUnmeasured')).toHaveTextContent(
      'swapFlow.review.lossUnmeasured'
    )
  })

  it('shows the fee source under the fee when it is not the swapped currency', () => {
    const usdm = { ...usdt, tokenId: networkConfig.usdmTokenId, symbol: 'USDm' }
    mockFlow({ networkFee: { token: usdm, amount: new BigNumber(0.003) } })
    const { getByTestId, getByText, queryByTestId } = renderScreen()
    fireEvent.press(getByTestId('SwapReview/Details/Toggle'))
    expect(queryByTestId('LineItemRow/SwapReview/Total')).toBeNull()
    expect(getByText('swapFlow.review.fromYour', { exact: false })).toBeTruthy()
  })

  it('shows the price problem above the summary with Reintentar beside it', () => {
    mockFlow({ issue: { kind: 'noGoodPrice', maxAmount: null }, canContinue: false })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapReview/Issue/LineError')).toHaveTextContent(
      'swapFlow.amount.noGoodPrice'
    )
    expect(getByTestId('SwapReview/Confirm')).toBeDisabled()
    fireEvent.press(getByTestId('SwapReview/Retry'))
    expect(mockRefresh).toHaveBeenCalled()
  })

  describe('when the wallet must be activated first', () => {
    const GUARANTEED = '170000000000000000000000'
    const activating = (activation: Record<string, unknown> | null) =>
      createMockStore({ swap: { activation } } as any)
    const needsActivation = (extra: Record<string, unknown> = {}) => ({
      ...quote(1),
      provider: 'uniswap-v4',
      needsActivation: true,
      guaranteedBuyAmount: GUARANTEED,
      priceCost: { percent: '2.0', limitPercent: '1.5', measured: true, side: 'sell', amount: '1' },
      ...extra,
    })
    const cost = (percent: string) => ({
      percent,
      limitPercent: '1.5',
      measured: true,
      side: 'sell',
      amount: '1',
    })
    // Press, activation done, then the fresh quote lands.
    const activateThen = (fresh: Record<string, unknown>, first = needsActivation()) => {
      mockFlow({ quote: first })
      const { getByTestId, queryByTestId, rerender } = renderScreen(activating(null))
      fireEvent.press(getByTestId('SwapReview/Confirm'))
      const done = activating({ id: 'act-1', status: 'done' })
      rerenderWith(rerender, done)
      mockFlow({
        quote: { ...needsActivation({ needsActivation: false, ...fresh }), receivedAt: 2 },
      })
      rerenderWith(rerender, done)
      const sent = done.getActions().filter((a) => a.type === swapStart.type).length
      return { sent, getByTestId, queryByTestId }
    }
    const rerenderWith = (rerender: any, store: any) =>
      rerender(
        <Provider store={store}>
          <SwapReview {...getMockStackScreenProps(Screens.SwapReview, reviewParams)} />
        </Provider>
      )

    it('says so on the review and does it all on the one press', () => {
      mockFlow({ quote: needsActivation() })
      const first = activating(null)
      const { getByTestId, queryByText, rerender } = renderScreen(first)
      expect(getByTestId('SwapReview/ActivationNotice')).toBeTruthy()
      fireEvent.press(getByTestId('SwapReview/Details/Toggle'))
      // The fee reserve counts in Pagas when it comes out of what is sold.
      expect(getByTestId('LineItemRow/SwapReview/Total')).toBeTruthy()
      expect(getByTestId('LineItemRow/SwapReview/NetworkFee')).toBeTruthy()
      expect(queryByText('swapFlow.activation.feeLater')).toBeNull()

      fireEvent.press(getByTestId('SwapReview/Confirm'))
      expect(first.getActions()).toEqual([walletActivationStart({ id: 'act-1' })])
      expect(mockRefresh).not.toHaveBeenCalled()

      // Activated: asks the price again by itself.
      const done = activating({ id: 'act-1', status: 'done' })
      rerenderWith(rerender, done)
      expect(mockRefresh).toHaveBeenCalledTimes(1)

      // Same guaranteed amount, now runnable: sent with no second press.
      mockFlow({ quote: { ...needsActivation({ needsActivation: false }), receivedAt: 2 } })
      rerenderWith(rerender, done)
      expect(done.getActions().filter((a) => a.type === swapStart.type)).toHaveLength(1)
    })

    it('says the fee comes at confirmation when there is no estimate', () => {
      mockFlow({ quote: needsActivation(), networkFee: undefined, networkFeeLocal: undefined })
      const { getByTestId, getByText } = renderScreen(activating(null))
      fireEvent.press(getByTestId('SwapReview/Details/Toggle'))
      expect(getByText('swapFlow.activation.feeLater')).toBeTruthy()
    })

    it('signs nothing and asks again when the guaranteed amount went down', () => {
      mockFlow({ quote: needsActivation() })
      const { getByTestId, rerender } = renderScreen(activating(null))
      fireEvent.press(getByTestId('SwapReview/Confirm'))
      const done = activating({ id: 'act-1', status: 'done' })
      rerenderWith(rerender, done)
      mockFlow({
        quote: {
          ...needsActivation({
            needsActivation: false,
            guaranteedBuyAmount: '169000000000000000000000',
          }),
          receivedAt: 2,
        },
      })
      rerenderWith(rerender, done)
      expect(done.getActions().filter((a) => a.type === swapStart.type)).toHaveLength(0)
      expect(getByTestId('SwapReview/Expired')).toBeTruthy()
    })

    it('asks again when the loss row rose more than 0.1 point', () => {
      const { sent, getByTestId } = activateThen({ priceCost: cost('2.2') })
      expect(sent).toBe(0)
      expect(getByTestId('SwapReview/Expired')).toBeTruthy()
    })

    it('sends when the loss row rose at most 0.1 point', () => {
      expect(activateThen({ priceCost: cost('2.1') }).sent).toBe(1)
    })

    it('asks again when the fresh quote has no loss row', () => {
      expect(activateThen({ priceCost: null }).sent).toBe(0)
    })

    it('asks again when the confirmed quote had no guaranteed amount', () => {
      const { sent, getByTestId } = activateThen(
        {},
        needsActivation({ guaranteedBuyAmount: undefined })
      )
      expect(sent).toBe(0)
      expect(getByTestId('SwapReview/Expired')).toBeTruthy()
    })

    it('never signs a fresh quote that needs activation after a normal press', () => {
      mockFlow({ quote: { ...needsActivation({ needsActivation: false }) } })
      const store = activating(null)
      const { getByTestId, rerender } = renderScreen(store)
      fireEvent.press(getByTestId('SwapReview/Confirm'))
      mockFlow({ quote: { ...needsActivation(), receivedAt: 2 } })
      rerenderWith(rerender, store)
      expect(store.getActions().filter((a) => a.type === swapStart.type)).toHaveLength(0)
      expect(getByTestId('SwapReview/ActivationNotice')).toBeTruthy()
    })

    it('Reintentar clears the activation refusal', () => {
      mockFlow({ quote: needsActivation() })
      const { getByTestId, queryByTestId, rerender } = renderScreen(activating(null))
      fireEvent.press(getByTestId('SwapReview/Confirm'))
      rerenderWith(rerender, activating({ id: 'act-1', status: 'failed', reason: 'relay' }))
      fireEvent.press(getByTestId('SwapReview/Retry'))
      expect(queryByTestId('SwapReview/ActivationFailed/LineError')).toBeNull()
      expect(mockRefresh).toHaveBeenCalledTimes(1)
    })

    it('shows a refusal and moves nothing when the activation fails', () => {
      mockFlow({ quote: needsActivation() })
      const { getByTestId, rerender } = renderScreen(activating(null))
      fireEvent.press(getByTestId('SwapReview/Confirm'))
      const failed = activating({ id: 'act-1', status: 'failed', reason: 'relay' })
      rerenderWith(rerender, failed)
      expect(getByTestId('SwapReview/ActivationFailed/LineError')).toBeTruthy()
      expect(mockRefresh).not.toHaveBeenCalled()
      expect(failed.getActions().filter((a) => a.type === swapStart.type)).toHaveLength(0)
    })

    it('goes quietly back to the review when the PIN is not given', () => {
      mockFlow({ quote: needsActivation() })
      const { getByTestId, queryByTestId, rerender } = renderScreen(activating(null))
      fireEvent.press(getByTestId('SwapReview/Confirm'))
      rerenderWith(rerender, activating({ id: 'act-1', status: 'failed', reason: 'cancelled' }))
      expect(queryByTestId('SwapReview/ActivationFailed/LineError')).toBeNull()
      expect(getByTestId('SwapReview/ActivationNotice')).toBeTruthy()
    })
  })

  it('Cancelar goes back to where the flow started', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('SwapReview/Cancel'))
    expect(finishExchange).toHaveBeenCalledWith('home')
  })
})
