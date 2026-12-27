import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { finishExchange } from 'src/swap/finishExchange'
import SwapReview from 'src/swap/SwapReview'
import { swapStart } from 'src/swap/slice'
import { useSwapFlowQuote, useSwapTokens } from 'src/swap/useSwapFlow'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import { Screens } from 'src/navigator/Screens'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')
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
    const { getByTestId, getByText } = renderScreen()
    expect(getByText('swapFlow.review.title', { exact: false })).toBeTruthy()
    expect(getByText('swapFlow.review.irreversible', { exact: false })).toBeTruthy()
    expect(getByTestId('LineItemRow/SwapReview/YouSwap')).toBeTruthy()
    expect(getByTestId('LineItemRow/SwapReview/YouReceive')).toBeTruthy()
    expect(getByText('swapFlow.review.arrivesAs', { exact: false })).toBeTruthy()
    expect(getByTestId('LineItemRow/SwapReview/DollarPrice')).toBeTruthy()
    expect(getByTestId('LineItemRow/SwapReview/Total')).toBeTruthy()
    expect(getByTestId('SwapReview/Confirm')).toHaveTextContent('swapFlow.review.cta')
  })

  it('after step 1 of a two-step purchase, never offers step 1 again', () => {
    const twoStep = {
      intermediateTokenId: usdt.tokenId,
      intermediatePrice: '0.0002421',
      intermediateAmount: '24.21',
      nextLeg: {
        token: 'signed',
        maxSellAmount: '24210000',
        expiresAt: '2099-01-01T00:00:00Z',
        expectedBuyAmount: '100000000000000000000000',
      },
    }
    mockFlow({ quote: { ...quote(1), twoStep } })
    const { getByTestId, queryByTestId, store, rerender } = renderScreen()
    fireEvent.press(getByTestId('SwapReview/Confirm'))
    mockFlow({ quote: { ...quote(2), twoStep } })
    rerender(
      <Provider store={store}>
        <SwapReview {...getMockStackScreenProps(Screens.SwapReview, reviewParams)} />
      </Provider>
    )
    const started = store.getActions().filter((a) => a.type === swapStart.type)
    expect(started).toHaveLength(1)
    const id = started[0].payload.swapId

    const after = createMockStore({
      swap: { currentSwap: { id, status: 'success' } },
      twoStepSwap: {
        byId: {
          [id]: {
            id,
            sellTokenId: pesos.tokenId,
            sellAmount: '100000',
            intermediateTokenId: usdt.tokenId,
            finalTokenId: pesos.tokenId,
            nextLeg: twoStep.nextLeg,
            status: 'awaiting_step2',
            receivedAmount: '24210000',
            createdAt: 1,
          },
        },
      },
    } as any)
    rerender(
      <Provider store={after}>
        <SwapReview {...getMockStackScreenProps(Screens.SwapReview, reviewParams)} />
      </Provider>
    )
    expect(getByTestId('SwapReview/Step1Done')).toBeTruthy()
    expect(queryByTestId('SwapReview/Confirm')).toBeNull()
    expect(getByTestId('SwapReview/Step1Done/Continue')).toBeTruthy()

    // Step 2 started (currentSwap is now its own), then the record is gone.
    const stepTwo = createMockStore({
      swap: { currentSwap: { id: 'swap-2', status: 'started' } },
      twoStepSwap: { byId: {} },
    } as any)
    rerender(
      <Provider store={stepTwo}>
        <SwapReview {...getMockStackScreenProps(Screens.SwapReview, reviewParams)} />
      </Provider>
    )
    expect(getByTestId('SwapReview/Step1Done')).toBeTruthy()
    expect(queryByTestId('SwapReview/Confirm')).toBeNull()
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

  it('shows what the price costs past 2%, as a lower bound', () => {
    const priceCost = { percent: '3.2', measured: false, side: 'sell', amount: '6400' }
    mockFlow({ quote: { ...quote(1), priceCost } })
    const { getByTestId } = renderScreen()
    expect(getByTestId('LineItemRow/SwapReview/PriceCost')).toHaveTextContent(
      'swapFlow.review.priceCostAtLeast',
      { normalizeWhitespace: true }
    )
  })

  it('shows the cost on every priced swap, also at 2% or less', () => {
    const priceCost = { percent: '0.6', measured: true, side: 'sell', amount: '1200' }
    mockFlow({ quote: { ...quote(1), priceCost } })
    const { getByTestId } = renderScreen()
    expect(getByTestId('LineItemRow/SwapReview/PriceCost')).toHaveTextContent(
      'swapFlow.review.priceCostValue',
      { normalizeWhitespace: true }
    )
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
    const { getByTestId, getByText } = renderScreen()
    expect(getByText('swapFlow.review.youReceiveAtLeast')).toBeTruthy()
    expect(getByTestId('LineItemRow/SwapReview/YouReceive')).toHaveTextContent(/US\$23,50/)
    expect(getByTestId('LineItemRow/SwapReview/PriceCost')).toHaveTextContent(
      'swapFlow.review.priceCostValue',
      { normalizeWhitespace: true }
    )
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

  it('leaves the cost row out when nothing could be measured', () => {
    mockFlow({ quote: { ...quote(1), priceCost: null } })
    const { queryByTestId } = renderScreen()
    expect(queryByTestId('LineItemRow/SwapReview/PriceCost')).toBeNull()
  })

  it('shows the fee source under the fee when it is not the swapped currency', () => {
    const usdm = { ...usdt, tokenId: networkConfig.usdmTokenId, symbol: 'USDm' }
    mockFlow({ networkFee: { token: usdm, amount: new BigNumber(0.003) } })
    const { getByText, queryByTestId } = renderScreen()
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

  it('Cancelar goes back to where the flow started', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('SwapReview/Cancel'))
    expect(finishExchange).toHaveBeenCalledWith('home')
  })
})
