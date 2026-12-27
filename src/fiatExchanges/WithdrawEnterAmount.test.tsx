import { getNumberFormatSettings } from 'react-native-localize'
import { act, fireEvent, render, within } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import WithdrawEnterAmount from 'src/fiatExchanges/WithdrawEnterAmount'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { usePrepareSendTransactions } from 'src/send/usePrepareSendTransactions'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { NetworkId } from 'src/transactions/types'
import { useClientLimitsState } from 'src/tucopramp/clientLimits'
import { useBridgeRampAvailability } from 'src/bridgeramp/useBridgeRampAvailability'
import { usePrimaryWithdrawRoute } from 'src/bridgeramp/withdrawRoute'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'
import { mockAccount } from 'test/values'

jest.mock('src/statsig')
jest.mock('src/send/usePrepareSendTransactions')
jest.mock('src/tucopramp/clientLimits', () => ({
  ...jest.requireActual('src/tucopramp/clientLimits'),
  useClientLimitsState: jest.fn(),
}))
jest.mock('src/bridgeramp/useBridgeRampAvailability', () => ({
  useBridgeRampAvailability: jest.fn(() => ({ state: 'available' })),
}))
jest.mock('src/bridgeramp/withdrawRoute', () => ({
  usePrimaryWithdrawRoute: jest.fn(() => null),
  useWithdrawRouteTokens: jest.fn(() => null),
}))
jest.mock('src/viem/prepareTransactions', () => ({
  ...jest.requireActual('src/viem/prepareTransactions'),
  getFeeCurrencyAndAmounts: jest.fn(() => ({})),
}))

const refresh = jest.fn(() => Promise.resolve())
const clear = jest.fn()

function setPrepared(result: any) {
  jest.mocked(usePrepareSendTransactions).mockReturnValue({
    prepareTransactionsResult: result,
    refreshPreparedTransactions: refresh,
    clearPreparedTransactions: clear,
    prepareTransactionError: undefined,
    prepareTransactionLoading: false,
  } as any)
}

function token(tokenId: string, symbol: string, decimals: number, balance: string, priceUsd = '1') {
  return {
    name: symbol,
    networkId: NetworkId['celo-mainnet'],
    tokenId,
    address: tokenId.split(':')[1],
    symbol,
    decimals,
    balance,
    priceUsd,
    priceFetchedAt: Date.now(),
  }
}

function renderScreen(copm = '200000', usdc = '100') {
  const store = createMockStore({
    web3: { account: mockAccount },
    tokens: {
      tokenBalances: {
        // US$1 = COP$4.000
        [networkConfig.copmTokenId]: token(networkConfig.copmTokenId, 'COPm', 18, copm, '0.00025'),
        [networkConfig.usdcTokenId]: token(networkConfig.usdcTokenId, 'USDC', 6, usdc),
      },
    },
  })
  return render(
    <Provider store={store}>
      <WithdrawEnterAmount />
    </Provider>
  )
}

function renderWith(
  store: ReturnType<typeof createMockStore>,
  useDollarsAt?: number,
  onUsedDollars?: () => void
) {
  return (
    <Provider store={store}>
      <WithdrawEnterAmount useDollarsAt={useDollarsAt} onUsedDollars={onUsedDollars} />
    </Provider>
  )
}

const p2pLimits = {
  level: 1,
  level_name: 'nuevo',
  manual: false,
  blocked: false,
  next_level: null,
  services: {
    p2p_offramp: {
      currency: 'COP',
      available: true,
      min_per_operation: '100000',
      max_per_operation: '2000000',
      day: null,
      month: null,
      open_operations: null,
    },
  },
}

describe('WithdrawEnterAmount', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) =>
        [
          StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
        ].includes(gate)
      )
    jest
      .mocked(useClientLimitsState)
      .mockImplementation((half) =>
        half === 'p2p'
          ? ({ status: 'loaded', limits: p2pLimits } as any)
          : ({ status: 'loaded', limits: null } as any)
      )
    setPrepared(undefined)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('continues with the amount once the fee is known', async () => {
    setPrepared({ type: 'possible', transactions: [], feeCurrency: {} })
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '150000')
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    expect(refresh).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: new BigNumber(150000),
        recipientAddress: mockAccount.toLowerCase(),
      })
    )
    fireEvent.press(getByTestId('WithdrawEnterAmount/Continue'))
    expect(navigate).toHaveBeenCalledWith(Screens.WithdrawDestination, {
      draft: { currency: 'pesos', amount: '150000' },
    })
  })

  it('types the amount with the in-app keypad, not the system keyboard', () => {
    const { getByTestId } = renderScreen()
    const input = getByTestId('WithdrawEnterAmount/Input')
    expect(input.props.showSoftInputOnFocus).toBe(false)
    for (const key of ['digit1', 'digit5', 'digit0', 'digit0', 'digit0', 'digit0']) {
      fireEvent.press(getByTestId(key))
    }
    expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe('COP$150.000')
    fireEvent.press(getByTestId('Backspace'))
    expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe('COP$15.000')
    expect(
      within(getByTestId('WithdrawEnterAmount/Footer')).getByTestId(
        'WithdrawEnterAmount/AmountOptions'
      )
    ).toBeTruthy()
  })

  it('blocks an amount above the balance and offers the maximum', () => {
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '300000')
    expect(getByTestId('WithdrawEnterAmount/Error')).toHaveTextContent(
      /rampWithdraw\.amount\.notEnough/
    )
    expect(getByTestId('WithdrawEnterAmount/Continue')).toBeDisabled()
    expect(refresh).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('WithdrawEnterAmount/UseMax'))
    expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe('COP$200.000')
  })

  it('shows the range of both services in Pesos only once the amount is outside it', () => {
    const { getByTestId, queryByTestId } = renderScreen()
    expect(queryByTestId('WithdrawEnterAmount/Range')).toBeNull()
    expect(queryByTestId('WithdrawEnterAmount/Fee')).toBeNull()
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '5000')
    // P2P TuCOP from COP$100,000; Rampa Externa US$50 to US$2.000 at COP$4.000, with margin.
    expect(getByTestId('WithdrawEnterAmount/Range')).toHaveTextContent(
      'rampWithdraw.amount.range, {"min":"COP$100.000","max":"COP$7.840.000"}'
    )
  })

  it('turns off Continuar outside the range without a new line', () => {
    setPrepared({ type: 'possible', transactions: [], feeCurrency: {} })
    const { getByTestId, queryByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '5000')
    expect(getByTestId('WithdrawEnterAmount/Continue')).toBeDisabled()
    expect(queryByTestId('WithdrawEnterAmount/Error')).toBeNull()
    expect(getByTestId('WithdrawEnterAmount/Range')).toHaveStyle({ color: expect.any(String) })
  })

  it('says on step 1 when Rampa Externa cannot price Pesos', () => {
    jest.mocked(useBridgeRampAvailability).mockReturnValue({ state: 'unavailable' } as any)
    jest.mocked(usePrimaryWithdrawRoute).mockReturnValue(false)
    const { getByTestId, queryByTestId } = renderScreen()
    // P2P TuCOP still takes Pesos, so the line names only Rampa Externa.
    expect(getByTestId('WithdrawEnterAmount/DirectClosed')).toHaveTextContent(
      'rampWithdraw.amount.externalNoPesos'
    )
    // No Dolares to switch to, so only the short text shows.
    expect(queryByTestId('WithdrawEnterAmount/UseDollars')).toBeNull()
    // Only P2P TuCOP's range is left.
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '5000')
    expect(getByTestId('WithdrawEnterAmount/Range')).toHaveTextContent(
      'rampWithdraw.amount.range, {"min":"COP$100.000","max":"COP$2.000.000"}'
    )
  })

  it('says Pesos are not available when P2P TuCOP is off too', () => {
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) =>
        [
          StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP,
        ].includes(gate)
      )
    jest.mocked(useBridgeRampAvailability).mockReturnValue({ state: 'unavailable' } as any)
    jest.mocked(usePrimaryWithdrawRoute).mockReturnValue(false)
    const { getByTestId } = renderScreen()
    expect(getByTestId('WithdrawEnterAmount/DirectClosed')).toHaveTextContent(
      'pesosUnavailable.plain'
    )
    expect(getByTestId('WithdrawEnterAmount/UseDollars')).toHaveTextContent(
      'rampWithdraw.amount.useDollars'
    )
  })

  it('opens in Dolares when step 3 sends the user back for them', () => {
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) =>
        [
          StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP,
        ].includes(gate)
      )
    const store = createMockStore({
      web3: { account: mockAccount },
      tokens: {
        tokenBalances: {
          [networkConfig.copmTokenId]: token(
            networkConfig.copmTokenId,
            'COPm',
            18,
            '200000',
            '0.00025'
          ),
          [networkConfig.usdcTokenId]: token(networkConfig.usdcTokenId, 'USDC', 6, '100'),
        },
      },
    })
    const { getByTestId, rerender } = render(renderWith(store))
    expect(getByTestId('WithdrawEnterAmount/Currency')).toHaveTextContent('assets.pesos')
    const onUsedDollars = jest.fn()
    rerender(renderWith(store, 1, onUsedDollars))
    expect(getByTestId('WithdrawEnterAmount/Currency')).toHaveTextContent('assets.dollars')
    // Cleared once used, so the amount step does not switch by itself when it opens again.
    expect(onUsedDollars).toHaveBeenCalledTimes(1)
  })

  it('switches to Dolares with one tap when Rampa Externa cannot price Pesos', () => {
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) =>
        [
          StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP,
        ].includes(gate)
      )
    jest.mocked(useBridgeRampAvailability).mockReturnValue({ state: 'unavailable' } as any)
    jest.mocked(usePrimaryWithdrawRoute).mockReturnValue(false)
    const { getByTestId, queryByTestId } = renderScreen()
    fireEvent.press(getByTestId('WithdrawEnterAmount/UseDollars'))
    expect(getByTestId('WithdrawEnterAmount/Currency')).toHaveTextContent('assets.dollars')
    // In Dolares nothing needs the Pesos price, so the notice goes.
    expect(queryByTestId('WithdrawEnterAmount/DirectClosed')).toBeNull()
  })

  it('keeps Rampa Externa when the primary route prices Pesos off hours', () => {
    jest.mocked(useBridgeRampAvailability).mockReturnValue({ state: 'unavailable' } as any)
    jest.mocked(usePrimaryWithdrawRoute).mockReturnValue(true)
    const { queryByTestId } = renderScreen()
    expect(queryByTestId('WithdrawEnterAmount/DirectClosed')).toBeNull()
  })

  it('offers the amount that leaves room for the network fee', () => {
    setPrepared({
      type: 'need-decrease-spend-amount-for-gas',
      decreasedSpendAmount: new BigNumber(199000),
      feeCurrency: {},
      maxGasFeeInDecimal: new BigNumber(1000),
      estimatedGasFeeInDecimal: new BigNumber(1000),
    })
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '200000')
    expect(getByTestId('WithdrawEnterAmount/Error')).toHaveTextContent(
      'tucopramp.balanceErrors.needDecreaseForGas'
    )
    fireEvent.press(getByTestId('WithdrawEnterAmount/UseMax'))
    expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe('COP$199.000')
  })

  it('does not offer dollars when the dollar withdrawal is off', () => {
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('WithdrawEnterAmount/Currency')).toBeDisabled()
    expect(queryByTestId('WithdrawEnterAmount/CurrencySheet/dollars')).toBeNull()
  })

  it('takes one separator and two decimals in Dolares', () => {
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) =>
        [
          StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP,
        ].includes(gate)
      )
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('WithdrawEnterAmount/CurrencySheet/dollars'))
    for (const key of ['digit2', 'digit0', 'digit,', 'digit5', 'digit,', 'digit1', 'digit9']) {
      fireEvent.press(getByTestId(key))
    }
    expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe('US$20,51')
  })

  it('keeps the range line above the keypad and drops the chips on short phones', () => {
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 1 })
    const { getByTestId, queryByTestId } = renderScreen()
    const footer = within(getByTestId('WithdrawEnterAmount/Footer'))
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '5000')
    expect(footer.getByTestId('WithdrawEnterAmount/Range')).toBeTruthy()
    expect(queryByTestId('WithdrawEnterAmount/AmountOptions')).toBeNull()
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '300000')
    expect(footer.getByTestId('WithdrawEnterAmount/Error')).toHaveTextContent(
      /rampWithdraw\.amount\.notEnough/
    )
    fireEvent.press(getByTestId('WithdrawEnterAmount/Max'))
    expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe('COP$200.000')
    dimensions.mockRestore()
  })
  it.each([
    ['50.5', 'US$50,5'],
    ['50,5', 'US$50,5'],
    ['0.005', 'US$0,00'],
  ])('reads %s typed on the system keyboard in Dolares as a decimal', (typed, shown) => {
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) =>
        [
          StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP,
        ].includes(gate)
      )
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('WithdrawEnterAmount/CurrencySheet/dollars'))
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), typed)
    expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe(shown)
  })

  describe.each([
    ['en-US', { decimalSeparator: '.', groupingSeparator: ',' }],
    ['es-CO', { decimalSeparator: ',', groupingSeparator: '.' }],
  ])('keypad with the phone in %s', (_locale, phone) => {
    beforeEach(() => {
      jest.mocked(getNumberFormatSettings).mockReturnValue(phone)
    })

    it.each([
      ['100000', 'COP$100.000'],
      ['150000', 'COP$150.000'],
    ])('%s Pesos read the same on screen and in the draft', async (keys, shown) => {
      setPrepared({ type: 'possible', transactions: [], feeCurrency: {} })
      const { getByTestId } = renderScreen()
      for (const key of keys) fireEvent.press(getByTestId(`digit${key}`))
      await act(async () => {
        jest.advanceTimersByTime(300)
      })
      expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe(shown)
      fireEvent.press(getByTestId('WithdrawEnterAmount/Continue'))
      expect(navigate).toHaveBeenLastCalledWith(Screens.WithdrawDestination, {
        draft: { currency: 'pesos', amount: keys },
      })
    })
  })
})
