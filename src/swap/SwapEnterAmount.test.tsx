import { fireEvent, render, within } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { getNumberFormatSettings } from 'react-native-localize'
import { Provider } from 'react-redux'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import SwapEnterAmount from 'src/swap/SwapEnterAmount'
import {
  pesosUnavailableHint,
  cappedSlippagePercentage,
  suggestedSmallerAmount,
  useSwapFlowQuote,
  useSwapTokens,
} from 'src/swap/useSwapFlow'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('react-native-localize')
let mockWindowHeight = 874
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 320, height: mockWindowHeight, scale: 2, fontScale: 1 }),
}))
jest.mock('src/statsig')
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
  balance: new BigNumber(100000),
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
  balance: new BigNumber(85.2),
  priceUsd: new BigNumber(1),
  lastKnownPriceUsd: new BigNumber(1),
  priceFetchedAt: Date.now(),
} as TokenBalance

const usdt = { ...dolares, tokenId: networkConfig.usdtTokenId, symbol: 'USDT', decimals: 6 }

const mockRefresh = jest.fn()

function mockFlow(overrides: Partial<ReturnType<typeof useSwapFlowQuote>> = {}) {
  jest.mocked(useSwapFlowQuote).mockReturnValue({
    fromToken: pesos,
    toToken: dolares,
    quoteToToken: usdt,
    fromTokenBalance: pesos.balance,
    isVirtualDolares: false,
    parsedAmount: new BigNumber(0),
    quote: null,
    noQuoteForPair: false,
    multiSwapPlan: null,
    multiSwapQuote: {} as never,
    loading: false,
    receiveAmount: null,
    networkFee: undefined,
    networkFeeLocal: null,
    appFee: undefined,
    slippagePercentage: '0.3',
    issue: null,
    canContinue: false,
    refresh: mockRefresh,
    tokensById: {},
    ...overrides,
  } as ReturnType<typeof useSwapFlowQuote>)
}

function renderScreen(params: Record<string, unknown> = {}) {
  return render(
    <Provider store={createMockStore({})}>
      <MockedNavigator
        component={SwapEnterAmount}
        params={{
          fromTokenId: pesos.tokenId,
          toTokenId: DOLARES_VIRTUAL_TOKEN_ID,
          origin: 'home',
          totalSteps: 3,
          ...params,
        }}
      />
    </Provider>
  )
}

describe('SwapEnterAmount', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockWindowHeight = 874
    jest
      .mocked(getNumberFormatSettings)
      .mockReturnValue({ decimalSeparator: '.', groupingSeparator: ',' })
    jest.mocked(useSwapTokens).mockReturnValue({
      pickerFromTokens: [dolares, pesos],
      pickerToTokens: [dolares, pesos],
      swappableToTokens: [pesos, usdt],
      areSwapTokensShuffled: false,
      dollarSnapshots: [],
      dolaresVirtualTokenForPicker: dolares,
    } as unknown as ReturnType<typeof useSwapTokens>)
    mockFlow()
  })

  it('shows step 2 of 3, the question and a disabled Continuar with no amount', () => {
    const { getByText, getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/StepProgress')).toBeTruthy()
    expect(getByText('swapFlow.amount.title', { exact: false })).toBeTruthy()
    expect(getByTestId('SwapEnterAmount/Continue')).toBeDisabled()
  })

  it('asks "how many {{token}}" on the 2-step flow from a currency detail', () => {
    const { getByText } = renderScreen({ totalSteps: 2, origin: 'tokenDetails' })
    expect(getByText('swapFlow.amount.titleFromToken', { exact: false })).toBeTruthy()
  })

  it('shows the receive and fee line and goes to the review with the amount', () => {
    mockFlow({
      parsedAmount: new BigNumber(100000),
      receiveAmount: new BigNumber(24.21),
      networkFeeLocal: new BigNumber(12),
      canContinue: true,
      canReview: true,
    })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineInfo')).toHaveTextContent('swapFlow.amount.receive')
    expect(getByTestId('SwapEnterAmount/LineFee')).toHaveTextContent('swapFlow.amount.networkFee')
    fireEvent.press(getByTestId('SwapEnterAmount/Continue'))
    expect(navigate).toHaveBeenCalledWith(Screens.SwapReview, {
      fromTokenId: pesos.tokenId,
      toTokenId: DOLARES_VIRTUAL_TOKEN_ID,
      amount: '100000',
      origin: 'home',
      totalSteps: 3,
    })
  })

  it('shows the quoting line while the price loads', () => {
    mockFlow({ parsedAmount: new BigNumber(1000), loading: true })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/Quoting')).toBeTruthy()
    expect(getByTestId('SwapEnterAmount/Continue')).toBeDisabled()
  })

  it('offers "Usar máximo" when the amount is over the balance', () => {
    mockFlow({
      parsedAmount: new BigNumber(200000),
      issue: { kind: 'overBalance', balance: pesos.balance },
    })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent('swapFlow.amount.notEnough')
    expect(getByTestId('SwapEnterAmount/UseMax')).toBeTruthy()
    expect(getByTestId('SwapEnterAmount/Continue')).toBeDisabled()
  })

  it('offers "Usar mínimo" below the minimum', () => {
    mockFlow({
      parsedAmount: new BigNumber(1000),
      issue: { kind: 'belowMin', minAmount: new BigNumber(2000) },
    })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent('swapFlow.amount.min')
    expect(getByTestId('SwapEnterAmount/UseMin')).toBeTruthy()
  })

  it('offers to lower the amount when the fee does not fit', () => {
    mockFlow({
      parsedAmount: new BigNumber(100000),
      issue: { kind: 'feeShort', decreasedSpendAmount: new BigNumber(99950.4) },
    })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent('swapFlow.amount.feeShort')
    expect(getByTestId('SwapEnterAmount/UseMax')).toBeTruthy()
  })

  it('says Pesos are not available now when their quote could not be checked', () => {
    mockFlow({ parsedAmount: new BigNumber(1000), issue: { kind: 'noPrice', pesos: 'none' } })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent('pesosUnavailable.plain')
    expect(getByTestId('SwapEnterAmount/LineError')).not.toHaveTextContent(
      'pesosUnavailable.tryDollars'
    )
    expect(getByTestId('SwapEnterAmount/Retry')).toBeTruthy()
  })

  it('offers Dolares with Retry when every provider failed for Pesos', () => {
    mockFlow({
      parsedAmount: new BigNumber(1000),
      issue: { kind: 'noPrice', pesos: 'tryDollars' },
    })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent('pesosUnavailable.plain')
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent(
      'pesosUnavailable.tryDollars'
    )
    expect(getByTestId('SwapEnterAmount/Retry')).toBeTruthy()
  })

  it('retries the price from the error line', () => {
    mockFlow({ parsedAmount: new BigNumber(1000), issue: { kind: 'noPrice' } })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent('swapFlow.amount.noPrice')
    fireEvent.press(getByTestId('SwapEnterAmount/Retry'))
    expect(mockRefresh).toHaveBeenCalled()
  })

  it('asks for a smaller amount when there is no good price', () => {
    mockFlow({ parsedAmount: new BigNumber(1000), issue: { kind: 'noGoodPrice', maxAmount: null } })
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent(
      'swapFlow.amount.noGoodPrice'
    )
    expect(queryByTestId('SwapEnterAmount/TryUpTo')).toBeNull()
    fireEvent.press(getByTestId('SwapEnterAmount/Retry'))
    expect(mockRefresh).toHaveBeenCalled()
  })

  it('offers the suggested amount in one tap and quotes it again', () => {
    mockFlow({
      parsedAmount: new BigNumber(900000),
      issue: { kind: 'noGoodPrice', maxAmount: new BigNumber(776000) },
    })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent(
      'swapFlow.amount.tooLargeNow'
    )
    fireEvent.press(getByTestId('SwapEnterAmount/TryUpTo'))
    expect(jest.mocked(useSwapFlowQuote).mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ amount: '776000' })
    )
  })

  it('offers no Reintentar over the limit with no smaller amount', () => {
    mockFlow({
      parsedAmount: new BigNumber(900000),
      issue: { kind: 'noGoodPrice', maxAmount: null, tooLarge: 'loss' },
    })
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent(
      'swapFlow.amount.lossTooLarge',
      { normalizeWhitespace: true }
    )
    expect(queryByTestId('SwapEnterAmount/Retry')).toBeNull()
  })

  it('shows the offline text with the retry action', () => {
    mockFlow({ parsedAmount: new BigNumber(1000), issue: { kind: 'offline' } })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent('swapFlow.amount.offline')
    expect(getByTestId('SwapEnterAmount/Retry')).toBeTruthy()
  })

  it('shows the rate limit countdown without an action', () => {
    mockFlow({ parsedAmount: new BigNumber(1000), issue: { kind: 'rateLimited', seconds: 20 } })
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('SwapEnterAmount/LineError')).toHaveTextContent(
      'swapFlow.amount.rateLimited'
    )
    expect(queryByTestId('SwapEnterAmount/Retry')).toBeNull()
  })

  it('has no decimal key for Pesos and one for Dolares', () => {
    const pesosTree = renderScreen()
    expect(pesosTree.queryByTestId('digit,')).toBeNull()
    pesosTree.unmount()

    mockFlow({ fromToken: dolares, toToken: pesos, isVirtualDolares: true })
    const dollarsTree = renderScreen({
      fromTokenId: DOLARES_VIRTUAL_TOKEN_ID,
      toTokenId: pesos.tokenId,
    })
    expect(dollarsTree.getByTestId('digit,')).toBeTruthy()
  })

  it('types the amount with the keypad', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('digit5'))
    fireEvent.press(getByTestId('digit0'))
    expect(jest.mocked(useSwapFlowQuote).mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ amount: '50' })
    )
  })
  it('keeps a Max beside the balance on small phones, same amount as the Max chip', () => {
    const tall = renderScreen()
    expect(tall.queryByTestId('SwapEnterAmount/Max')).toBeNull()
    fireEvent.press(tall.getByText('maxSymbol'))
    const chipAmount = jest.mocked(useSwapFlowQuote).mock.lastCall?.[0].amount
    tall.unmount()

    mockWindowHeight = 568
    const small = renderScreen()
    expect(small.queryByTestId('SwapEnterAmount/AmountOptions')).toBeNull()
    fireEvent.press(small.getByTestId('SwapEnterAmount/Max'))
    expect(chipAmount).toBeTruthy()
    expect(jest.mocked(useSwapFlowQuote).mock.lastCall?.[0].amount).toEqual(chipAmount)
  })
  it('shows the error line and its action once, in the fixed footer, on small phones', () => {
    mockWindowHeight = 568
    mockFlow({
      parsedAmount: new BigNumber(200000),
      issue: { kind: 'overBalance', balance: pesos.balance },
    })
    const { getAllByTestId, getByTestId } = renderScreen()
    expect(getAllByTestId('SwapEnterAmount/LineError')).toHaveLength(1)
    expect(getAllByTestId('SwapEnterAmount/UseMax')).toHaveLength(1)
    const footer = within(getByTestId('SwapEnterAmount/Footer'))
    expect(footer.getByTestId('SwapEnterAmount/LineError')).toHaveTextContent(
      'swapFlow.amount.notEnough'
    )
    expect(footer.getByTestId('SwapEnterAmount/UseMax')).toBeTruthy()
  })
})

describe('cappedSlippagePercentage', () => {
  it.each([
    ['0.3', '0.3'],
    ['1', '1'],
    ['2.5', '1'],
    ['', '1'],
    [undefined, '1'],
    ['abc', '1'],
  ])('remote %s -> asks %s', (configured, expected) => {
    expect(cappedSlippagePercentage(configured)).toBe(expected)
  })
})

describe('pesosUnavailableHint', () => {
  const gold = networkConfig.xaut0TokenId
  it.each([
    ['Pesos to Dólares', networkConfig.copmTokenId, networkConfig.usdtTokenId, 'none'],
    ['Dólares to Pesos', networkConfig.usdtTokenId, networkConfig.copmTokenId, 'none'],
    ['Pesos to Oro', networkConfig.copmTokenId, gold, 'tryDollars'],
    ['Oro to Pesos', gold, networkConfig.copmTokenId, 'receiveDollars'],
    ['Dólares to Oro', networkConfig.usdtTokenId, gold, undefined],
  ])('%s', (_name, sell, buy, expected) => {
    expect(pesosUnavailableHint(sell, buy)).toBe(expected)
  })
})

describe('suggestedSmallerAmount', () => {
  const tooHigh = (estimate: string) =>
    new Error(
      `SWAP_UPSTREAM_TRANSIENT:502:{"reason":"price_impact_too_high","price_impact":{"max_sell_amount_estimate":"${estimate}"}}`
    )
  const usdt = { tokenId: networkConfig.usdtTokenId, decimals: 6 }
  const copm = { tokenId: networkConfig.copmTokenId, decimals: 18 }

  it.each([
    [tooHigh('776000000'), usdt, '776'],
    [tooHigh('149990000'), usdt, '149'],
    [tooHigh('7760000'), usdt, '7.76'],
    [tooHigh('5000'), usdt, null],
    [tooHigh('548765' + '0'.repeat(18)), copm, '548000'],
    [tooHigh('750' + '0'.repeat(18)), copm, '750'],
    [new Error('timeout'), usdt, null],
  ])('%s -> %s', (error, token, expected) => {
    expect(suggestedSmallerAmount(error, token)?.toString() ?? null).toBe(expected)
  })

  it('offers no "try up to" that is not below the amount asked (a tiny gold buy)', () => {
    const asked = new BigNumber(500)
    expect(suggestedSmallerAmount(tooHigh('750' + '0'.repeat(18)), copm, asked)).toBe(null)
    expect(suggestedSmallerAmount(tooHigh('500' + '0'.repeat(18)), copm, asked)).toBe(null)
    expect(suggestedSmallerAmount(tooHigh('300' + '0'.repeat(18)), copm, asked)?.toString()).toBe(
      '300'
    )
  })
})

describe.each([
  ['en-US', { decimalSeparator: '.', groupingSeparator: ',' }],
  ['es-CO', { decimalSeparator: ',', groupingSeparator: '.' }],
])('SwapEnterAmount keypad with the phone in %s', (_locale, phone) => {
  beforeEach(() => {
    jest.mocked(getNumberFormatSettings).mockReturnValue(phone)
  })

  it.each([
    ['1000', '1.000'],
    ['50000', '50.000'],
  ])('%s Pesos reach the quote unchanged', (keys, shown) => {
    const { getByTestId } = renderScreen()
    for (const key of keys) fireEvent.press(getByTestId(`digit${key}`))
    expect(getByTestId('SwapEnterAmount/TokenAmountInput').props.value).toBe(shown)
    expect(jest.mocked(useSwapFlowQuote).mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ amount: keys })
    )
  })
})
