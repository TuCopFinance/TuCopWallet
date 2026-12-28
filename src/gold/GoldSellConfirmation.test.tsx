import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import GoldSellConfirmation from 'src/gold/GoldSellConfirmation'
import { resetGoldFlow, sellGoldStart } from 'src/gold/slice'
import { useGoldSellFlow } from 'src/gold/useGoldSellFlow'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { finishExchange } from 'src/swap/finishExchange'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import { Screens } from 'src/navigator/Screens'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/swap/finishExchange')
jest.mock('src/gold/useGoldSellFlow')
jest.mock('src/gold/useXaut0Balance')

const xaut0 = {
  tokenId: networkConfig.xaut0TokenId,
  networkId: NetworkId['celo-mainnet'],
  address: '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff',
  symbol: 'XAUt0',
  name: 'XAUt0',
  decimals: 6,
  balance: new BigNumber(0.5),
  priceUsd: new BigNumber(4000),
  lastKnownPriceUsd: new BigNumber(4000),
  priceFetchedAt: Date.now(),
} as TokenBalance

const pesos = {
  ...xaut0,
  tokenId: networkConfig.copmTokenId,
  address: '0x8a567e2ae79ca692bd748ab832081c45de4041ea',
  symbol: 'COPm',
  name: 'COPm',
  decimals: 18,
  balance: new BigNumber(1000),
  priceUsd: new BigNumber(0.00025),
  lastKnownPriceUsd: new BigNumber(0.00025),
} as TokenBalance

const goldQuote = { quote: { id: 'q' } }
const mockRefresh = jest.fn()

function mockFlow(overrides: Record<string, unknown> = {}) {
  jest.mocked(useGoldSellFlow).mockReturnValue({
    xaut0Token: xaut0,
    toToken: pesos,
    parsedOunces: new BigNumber(0.1),
    quote: goldQuote,
    loading: false,
    receiveAmount: new BigNumber(1600000),
    networkFee: { token: pesos, amount: new BigNumber(50) },
    networkFeeLocal: new BigNumber(50),
    slippagePercentage: '0.3',
    issue: null,
    canContinue: true,
    quoteStamp: goldQuote,
    refresh: mockRefresh,
    ...overrides,
  } as unknown as ReturnType<typeof useGoldSellFlow>)
}

const params = { toTokenId: pesos.tokenId, xautAmount: '0.1', priceUsd: '4000' }

function renderScreen(store = createMockStore({})) {
  const tree = render(
    <Provider store={store}>
      <GoldSellConfirmation {...getMockStackScreenProps(Screens.GoldSellConfirmation, params)} />
    </Provider>
  )
  return { ...tree, store }
}

describe('GoldSellConfirmation', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(useXaut0Balance).mockReturnValue({
      balance: new BigNumber(0.5),
    } as unknown as ReturnType<typeof useXaut0Balance>)
    mockFlow()
  })

  it('shows the review rows', () => {
    const { getByTestId, getByText, queryByTestId } = renderScreen()
    expect(getByText('goldFlow.review.sellTitle', { exact: false })).toBeTruthy()
    // A sale gives gold: the row is the ounces, the pesos only a sub-line.
    expect(getByTestId('LineItemRow/GoldSellConfirmation/YouSell')).toHaveTextContent(
      'goldFlow.review.ouncesOfGold'
    )
    expect(getByTestId('LineItemRow/GoldSellConfirmation/YouReceive')).toBeTruthy()
    expect(queryByTestId('LineItemRow/GoldSellConfirmation/NetworkFee')).toBeNull()
    fireEvent.press(getByTestId('GoldSellConfirmation/Details/Toggle'))
    expect(getByTestId('LineItemRow/GoldSellConfirmation/NetworkFee')).toBeTruthy()
    expect(getByTestId('GoldSellConfirmation/StepProgress')).toBeTruthy()
  })

  it('shows what the price costs on what is received', () => {
    const priceCost = { percent: '4.0', measured: true, side: 'buy', amount: '64000' }
    mockFlow({ quote: { quote: { id: 'q', priceCost } } })
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('LineItemRow/GoldSellConfirmation/PriceCost')).toHaveTextContent(
      /swapFlow\.review\.lossValue.*"percent":"4"/
    )
    fireEvent.press(getByTestId('GoldSellConfirmation/Details/Toggle'))
    expect(queryByTestId('LineItemRow/GoldSellConfirmation/LossAmount')).toBeNull()
  })

  it('re-quotes on the CTA and sells when the value did not move', () => {
    const { getByTestId, store, rerender } = renderScreen()
    fireEvent.press(getByTestId('GoldSellConfirmation/Confirm'))
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    expect(store.getActions().filter((a) => a.type === sellGoldStart.type)).toHaveLength(0)

    const fresh = { quote: { id: 'q2' } }
    mockFlow({ quote: fresh, quoteStamp: fresh })
    rerender(
      <Provider store={store}>
        <GoldSellConfirmation {...getMockStackScreenProps(Screens.GoldSellConfirmation, params)} />
      </Provider>
    )
    const started = store.getActions().filter((a) => a.type === sellGoldStart.type)
    expect(started).toHaveLength(1)
    expect(started[0].payload).toEqual({
      toTokenId: pesos.tokenId,
      xautAmount: '0.1',
      quote: fresh.quote,
      origin: 'gold',
      pinReason: expect.stringContaining('goldFlow.pin.sellPurpose'),
    })
  })

  it('shows the expired notice instead of selling when the value moved', () => {
    const { getByTestId, store, rerender } = renderScreen()
    fireEvent.press(getByTestId('GoldSellConfirmation/Confirm'))

    const fresh = { quote: { id: 'q2' } }
    mockFlow({ quote: fresh, quoteStamp: fresh, receiveAmount: new BigNumber(1500000) })
    rerender(
      <Provider store={store}>
        <GoldSellConfirmation {...getMockStackScreenProps(Screens.GoldSellConfirmation, params)} />
      </Provider>
    )
    expect(store.getActions().filter((a) => a.type === sellGoldStart.type)).toHaveLength(0)
    expect(getByTestId('GoldSellConfirmation/Expired')).toBeTruthy()
    expect(getByTestId('GoldSellConfirmation/Confirm')).toHaveTextContent('swapFlow.review.refresh')
  })

  it('says so when the re-quote on the CTA fails', () => {
    const { getByTestId, store, rerender } = renderScreen()
    fireEvent.press(getByTestId('GoldSellConfirmation/Confirm'))
    const fresh = { quote: { id: 'q3' } }
    mockFlow({ quote: fresh, quoteStamp: fresh, canContinue: false })
    rerender(
      <Provider store={store}>
        <GoldSellConfirmation {...getMockStackScreenProps(Screens.GoldSellConfirmation, params)} />
      </Provider>
    )
    expect(store.getActions().filter((a) => a.type === sellGoldStart.type)).toHaveLength(0)
    expect(getByTestId('GoldSellConfirmation/RequoteFailed')).toBeTruthy()
  })

  it('Cancelar resets the flow and goes back to Oro', () => {
    const { getByTestId, store } = renderScreen()
    fireEvent.press(getByTestId('GoldSellConfirmation/Cancel'))
    expect(store.getActions()).toContainEqual(resetGoldFlow())
    expect(finishExchange).toHaveBeenCalledWith('gold')
  })

  it('says how much is missing for the network fee', () => {
    mockFlow({
      canContinue: false,
      issue: {
        kind: 'feeMissing',
        feeTokens: ['COPm'],
        shortfall: { feeCurrency: pesos, amount: new BigNumber(2000) },
      },
    })
    const { getByTestId } = renderScreen()
    expect(getByTestId('GoldSellConfirmation/Issue')).toHaveTextContent(/feeMissing\.withAmount/)
  })

  it('disables the CTA when the quote cannot continue', () => {
    mockFlow({ canContinue: false, issue: { kind: 'noPrice' } })
    const { getByTestId } = renderScreen()
    expect(getByTestId('GoldSellConfirmation/Confirm')).toBeDisabled()
    expect(getByTestId('GoldSellConfirmation/Issue')).toBeTruthy()
  })

  it('never sells while the quote has not arrived', () => {
    mockFlow({ quote: null, quoteStamp: null, receiveAmount: null, canContinue: false })
    const { getByTestId, store } = renderScreen()
    expect(getByTestId('GoldSellConfirmation/Confirm')).toBeDisabled()
    fireEvent.press(getByTestId('GoldSellConfirmation/Confirm'))
    expect(store.getActions().filter((a) => a.type === sellGoldStart.type)).toHaveLength(0)
  })

  it('names the amount in ounces when there is no gold price', () => {
    const noPrice = { ...xaut0, priceUsd: null, lastKnownPriceUsd: null }
    mockFlow({ xaut0Token: noPrice })
    const store = createMockStore({ gold: { goldPriceUsd: null } } as never)
    const { getByTestId } = render(
      <Provider store={store}>
        <GoldSellConfirmation
          {...getMockStackScreenProps(Screens.GoldSellConfirmation, {
            toTokenId: pesos.tokenId,
            xautAmount: '0.1',
          })}
        />
      </Provider>
    )
    expect(getByTestId('GoldSellConfirmation/Confirm')).toHaveTextContent(/goldFlow\.home\.ounces/)
  })
})
