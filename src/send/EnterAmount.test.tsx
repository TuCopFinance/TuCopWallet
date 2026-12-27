import { act, fireEvent, render, within } from '@testing-library/react-native'
import AmountKeypad from 'src/components/AmountKeypad'
import BigNumber from 'bignumber.js'
import React from 'react'
import { getNumberFormatSettings } from 'react-native-localize'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TokenBottomSheetEvents } from 'src/analytics/Events'
import EnterAmount, { SendProceed } from 'src/send/EnterAmount'
import { StoredTokenBalance, TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import { PreparedTransactionsPossible } from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'
import {
  mockCeloTokenBalance,
  mockCeloTokenId,
  mockCeurTokenId,
  mockCrealTokenId,
  mockCusdTokenId,
  mockEthTokenId,
  mockPoofTokenId,
  mockTestTokenTokenId,
  mockTokenBalances,
} from 'test/values'

jest.mock('react-native-localize')

const mockPrepareTransactionsResultPossible: PreparedTransactionsPossible = {
  type: 'possible',
  transactions: [
    {
      from: '0xfrom',
      to: '0xto',
      data: '0xdata',
      gas: BigInt('5'.concat('0'.repeat(15))), // 0.005 CELO
      maxFeePerGas: BigInt(1),
      maxPriorityFeePerGas: undefined,
      _baseFeePerGas: BigInt(1),
    },
    {
      from: '0xfrom',
      to: '0xto',
      data: '0xdata',
      gas: BigInt('1'.concat('0'.repeat(15))), // 0.001 CELO
      maxFeePerGas: BigInt(1),
      maxPriorityFeePerGas: undefined,
      _baseFeePerGas: BigInt(1),
    },
  ],
  feeCurrency: mockCeloTokenBalance,
}

const getMockStoreTokenBalances = (): Record<string, StoredTokenBalance> => ({
  ...mockTokenBalances,
  [mockCeloTokenId]: {
    ...mockTokenBalances[mockCeloTokenId],
    priceUsd: '0.5',
    balance: '10',
  },
  [mockEthTokenId]: {
    ...mockTokenBalances[mockEthTokenId],
    tokenId: mockEthTokenId,
    balance: '10',
    networkId: NetworkId['ethereum-mainnet'],
    showZeroBalance: true,
    isNative: true,
    symbol: 'ETH',
    priceFetchedAt: Date.now(),
    name: 'Ether',
  },
  [mockTestTokenTokenId]: {
    // token with no price
    balance: '10',
    tokenId: mockTestTokenTokenId,
    networkId: NetworkId['celo-mainnet'],
    showZeroBalance: false,
    isNative: false,
    symbol: 'TST',
    name: 'Test Token',
    decimals: 18,
    address: '0xtest',
  },
})
const mockStoreTokenBalances = getMockStoreTokenBalances()
const mockStore = {
  tokens: {
    tokenBalances: mockStoreTokenBalances,
  },
}

const mockStoreBalancesToTokenBalances = (storeBalances: StoredTokenBalance[]): TokenBalance[] => {
  return storeBalances.map(
    (token): TokenBalance => ({
      ...token,
      balance: new BigNumber(token.balance ?? 0),
      priceUsd: token.priceUsd ? new BigNumber(token.priceUsd) : null,
      lastKnownPriceUsd: token.priceUsd ? new BigNumber(token.priceUsd) : null,
    })
  )
}
const mockFeeCurrencies = mockStoreBalancesToTokenBalances([
  // Post Bug-E-reversal (2026-08-20): selector returns CELO first for
  // celo-mainnet, then stables in priority order. EnterAmount passes the
  // list unchanged to prepareTransactions, so CELO wins whenever it has
  // balance and stables are the cascade alternatives.
  mockStoreTokenBalances[mockCeloTokenId],
  mockStoreTokenBalances[mockCusdTokenId],
  mockStoreTokenBalances[mockCeurTokenId],
  mockStoreTokenBalances[mockCrealTokenId],
])
const onClearPreparedTransactionsSpy = jest.fn()
const onRefreshPreparedTransactionsSpy = jest.fn()
const onPressProceedSpy = jest.fn()
const defaultTokens = mockStoreBalancesToTokenBalances([
  mockStoreTokenBalances[mockPoofTokenId],
  mockStoreTokenBalances[mockCeloTokenId],
  mockStoreTokenBalances[mockEthTokenId],
  mockStoreTokenBalances[mockCusdTokenId],
])
const defaultParams = {
  tokens: defaultTokens,
  prepareTransactionsResult: undefined,
  onClearPreparedTransactions: onClearPreparedTransactionsSpy,
  onRefreshPreparedTransactions: onRefreshPreparedTransactionsSpy,
  prepareTransactionError: undefined,
  prepareTransactionsLoading: false,
  onPressProceed: onPressProceedSpy,
  ProceedComponent: SendProceed,
}

const pesosToken: TokenBalance = {
  tokenId: networkConfig.copmTokenId,
  address: networkConfig.copmTokenId.split(':')[1],
  networkId: NetworkId['celo-mainnet'],
  symbol: 'COPm',
  name: 'COPm',
  decimals: 18,
  balance: new BigNumber(948500),
  priceUsd: new BigNumber(0.00025),
  lastKnownPriceUsd: new BigNumber(0.00025),
  priceFetchedAt: Date.now(),
} as TokenBalance

function renderAmount(props: Partial<React.ComponentProps<typeof EnterAmount>> = {}) {
  return render(
    <Provider store={createMockStore(mockStore)}>
      <EnterAmount {...defaultParams} {...props} />
    </Provider>
  )
}

function typeDigits(getByTestId: (id: string) => any, digits: string) {
  for (const digit of digits) {
    fireEvent.press(getByTestId(digit === '.' ? 'digit,' : `digit${digit}`))
  }
}

describe('EnterAmount', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest
      .mocked(getNumberFormatSettings)
      .mockReturnValue({ decimalSeparator: '.', groupingSeparator: ',' })
  })

  it('shows the step, the question with the name, the info line and the keypad', () => {
    const { getByText, getByTestId } = renderAmount({ recipientName: 'Mama' })
    expect(getByTestId('StepProgress')).toHaveTextContent('registrationSteps')
    expect(getByText('sendFlow.amount.title, {"name":"Mama"}')).toBeTruthy()
    expect(getByTestId('SendEnterAmount/InfoLine')).toHaveTextContent(
      'sendFlow.amount.for, {"name":"Mama"}'
    )
    expect(getByTestId('digit1')).toBeTruthy()
    expect(getByTestId('SendEnterAmount/AmountOptions')).toBeTruthy()
    expect(getByTestId('SendEnterAmount/ReviewButton')).toBeDisabled()
  })

  it('asks without a name for an unnamed address', () => {
    const { getByText } = renderAmount()
    expect(getByText('sendFlow.amount.titleNoName')).toBeTruthy()
  })

  it('types with the keypad and refreshes the prepared transaction', () => {
    jest.useFakeTimers()
    const { getByTestId } = renderAmount()
    typeDigits(getByTestId, '1.5')
    expect(getByTestId('SendEnterAmount/TokenAmountInput').props.value).toBe('1,5')
    void act(() => {
      jest.runOnlyPendingTimers()
    })
    expect(onRefreshPreparedTransactionsSpy).toHaveBeenLastCalledWith(
      new BigNumber(1.5),
      defaultTokens[0],
      mockFeeCurrencies
    )
    jest.useRealTimers()
  })

  it('has no decimal key for Pesos and floors the percentage amounts', () => {
    const { queryByTestId, getByTestId, getByText } = renderAmount({
      tokens: [pesosToken, ...defaultTokens],
    })
    expect(queryByTestId('digit,')).toBeNull()
    fireEvent.press(getByText('percentage, {"percentage":25}'))
    expect(getByTestId('SendEnterAmount/TokenAmountInput').props.value).toBe('237.125')
  })

  it('shows the over-balance line and fills the maximum', () => {
    const { getByTestId } = renderAmount({
      tokens: mockStoreBalancesToTokenBalances([mockStoreTokenBalances[mockCeloTokenId]]),
    })
    typeDigits(getByTestId, '99')
    expect(getByTestId('SendEnterAmount/NotEnoughBalanceWarning')).toHaveTextContent(
      /sendFlow\.amount\.overBalance/
    )
    expect(getByTestId('SendEnterAmount/ReviewButton')).toBeDisabled()
    fireEvent.press(getByTestId('SendEnterAmount/UseMax'))
    expect(getByTestId('SendEnterAmount/TokenAmountInput').props.value).toBe('10')
  })

  it('offers Max beside the balance on short phones, with the same handler as the Max chip', () => {
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 375, height: 667, scale: 2, fontScale: 1 })
    const { getByTestId, queryByTestId } = renderAmount({
      tokens: mockStoreBalancesToTokenBalances([mockStoreTokenBalances[mockCeloTokenId]]),
    })
    expect(queryByTestId('SendEnterAmount/AmountOptions')).toBeNull()
    fireEvent.press(getByTestId('SendEnterAmount/Max'))
    expect(getByTestId('SendEnterAmount/TokenAmountInput').props.value).toBe('10')
    dimensions.mockRestore()
  })

  it('moves the over-balance line and Usar maximo into the fixed footer on short phones', () => {
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 1 })
    const { getByTestId } = renderAmount({
      tokens: mockStoreBalancesToTokenBalances([mockStoreTokenBalances[mockCeloTokenId]]),
    })
    typeDigits(getByTestId, '99')
    expect(
      within(getByTestId('SendEnterAmount/Footer')).getByTestId(
        'SendEnterAmount/NotEnoughBalanceWarning'
      )
    ).toBeTruthy()
    fireEvent.press(getByTestId('SendEnterAmount/UseMax'))
    expect(getByTestId('SendEnterAmount/TokenAmountInput').props.value).toBe('10')
    dimensions.mockRestore()
  })

  it('uses the compact keypad on tall phones too, so the amount card stays in view', () => {
    const { UNSAFE_getByType } = renderAmount()
    expect(UNSAFE_getByType(AmountKeypad).props.compact).toBe(true)
  })

  it('shows a failed prepare as a footer line with retry on short phones', () => {
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 1 })
    const onRefresh = jest.fn()
    const { getByTestId } = renderAmount({
      prepareTransactionError: new Error('boom'),
      onRefreshPreparedTransactions: onRefresh,
    })
    typeDigits(getByTestId, '5')
    expect(
      within(getByTestId('SendEnterAmount/Footer')).getByTestId('SendEnterAmount/PrepareFailed')
    ).toHaveTextContent('sendFlow.amount.prepareFailed')
    onRefresh.mockClear()
    fireEvent.press(getByTestId('SendEnterAmount/PrepareRetry'))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    dimensions.mockRestore()
  })

  it('keeps the line under the amount, outside the footer, on tall phones', () => {
    const { getByTestId } = renderAmount()
    expect(
      within(getByTestId('SendEnterAmount/Footer')).queryByTestId('SendEnterAmount/InfoLine')
    ).toBeNull()
    expect(getByTestId('SendEnterAmount/InfoLine')).toBeTruthy()
  })

  it('shows no balance Max on tall phones, where the Max chip is there', () => {
    const { getByTestId, queryByTestId } = renderAmount()
    expect(getByTestId('SendEnterAmount/AmountOptions')).toBeTruthy()
    expect(queryByTestId('SendEnterAmount/Max')).toBeNull()
  })

  it('offers the amount that leaves room for the network fee', () => {
    const { getByTestId, queryByTestId } = renderAmount({
      tokens: [pesosToken, ...defaultTokens],
      prepareTransactionsResult: {
        type: 'need-decrease-spend-amount-for-gas',
        feeCurrency: pesosToken,
        maxGasFeeInDecimal: new BigNumber(12),
        estimatedGasFeeInDecimal: new BigNumber(10),
        decreasedSpendAmount: new BigNumber(948488),
      },
    })
    typeDigits(getByTestId, '948500')
    expect(getByTestId('SendEnterAmount/MaxAmountWarning')).toHaveTextContent(
      /sendFlow\.amount\.missingFee, \{"amount":"COP\$12","coin":"sendFlow\.token\.pesos"\}/
    )
    expect(queryByTestId('SendEnterAmount/ReviewButton')).toBeNull()
    fireEvent.press(getByTestId('SendEnterAmount/UseAmountForFee'))
    expect(getByTestId('SendEnterAmount/TokenAmountInput').props.value).toBe('948.488')
  })

  it('lowers the amount on the first max tap when the fee comes out of it', () => {
    const { getByTestId, queryByTestId } = renderAmount({
      tokens: [pesosToken, ...defaultTokens],
      prepareTransactionsResult: {
        type: 'need-decrease-spend-amount-for-gas',
        feeCurrency: pesosToken,
        maxGasFeeInDecimal: new BigNumber(12),
        estimatedGasFeeInDecimal: new BigNumber(10),
        decreasedSpendAmount: new BigNumber(948488),
      },
    })
    fireEvent.press(within(getByTestId('SendEnterAmount/AmountOptions')).getByText('maxSymbol'))
    expect(getByTestId('SendEnterAmount/TokenAmountInput').props.value).toBe('948.488')
    expect(queryByTestId('SendEnterAmount/FeeAdjusted')).toBeNull()
  })

  it('names the fee currency when there is no balance for the fee', () => {
    const { getByTestId } = renderAmount({
      prepareTransactionsResult: {
        type: 'not-enough-balance-for-gas',
        feeCurrencies: [mockCeloTokenBalance],
      },
    })
    typeDigits(getByTestId, '1')
    expect(getByTestId('SendEnterAmount/NotEnoughForGasWarning')).toHaveTextContent(
      /sendFlow\.amount\.noFeeBalance/
    )
    expect(getByTestId('SendEnterAmount/ReviewButton')).toBeDisabled()
  })

  it('shows the fee in local currency and proceeds when possible', () => {
    const { getByTestId } = renderAmount({
      tokens: mockStoreBalancesToTokenBalances([
        mockStoreTokenBalances[mockCeloTokenId],
        mockStoreTokenBalances[mockCusdTokenId],
      ]),
      prepareTransactionsResult: mockPrepareTransactionsResultPossible,
    })
    typeDigits(getByTestId, '8')
    expect(getByTestId('SendEnterAmount/Fee')).toHaveTextContent(
      'sendFlow.amount.feeApprox, {"amount":"COP$1"}'
    )
    fireEvent.press(getByTestId('SendEnterAmount/ReviewButton'))
    expect(onPressProceedSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ amountEnteredIn: 'token', tokenAmount: new BigNumber(8) })
    )
  })

  it('changes the token from the sheet and clears the amount', () => {
    const { getByTestId } = renderAmount({ tokens: [...defaultTokens, pesosToken] })
    typeDigits(getByTestId, '1')
    fireEvent.press(getByTestId('SendEnterAmount/TokenSelect'))
    fireEvent.press(getByTestId('SendTokenGroups/Pesos'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      TokenBottomSheetEvents.token_selected,
      expect.objectContaining({ tokenId: networkConfig.copmTokenId })
    )
    expect(getByTestId('SendEnterAmount/TokenName')).toHaveTextContent('sendFlow.token.pesos')
    expect(getByTestId('SendEnterAmount/TokenAmountInput').props.value).toBe('')
  })

  it('cannot change the token when it is forced', () => {
    const { getByTestId } = renderAmount({ tokenSelectionDisabled: true })
    expect(getByTestId('SendEnterAmount/TokenSelect')).toBeDisabled()
  })
})

describe.each([
  ['en-US', { decimalSeparator: '.', groupingSeparator: ',' }],
  ['es-CO', { decimalSeparator: ',', groupingSeparator: '.' }],
])('EnterAmount keypad with the phone in %s', (_locale, phone) => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getNumberFormatSettings).mockReturnValue(phone)
  })

  it.each([
    ['1000', '1.000'],
    ['50000', '50.000'],
  ])('%s Pesos reach the prepared transaction unchanged', (keys, shown) => {
    jest.useFakeTimers()
    const { getByTestId } = renderAmount({ tokens: [pesosToken, ...defaultTokens] })
    for (const key of keys) fireEvent.press(getByTestId(`digit${key}`))
    expect(getByTestId('SendEnterAmount/TokenAmountInput').props.value).toBe(shown)
    void act(() => {
      jest.runOnlyPendingTimers()
    })
    expect(onRefreshPreparedTransactionsSpy).toHaveBeenLastCalledWith(
      new BigNumber(keys),
      pesosToken,
      mockFeeCurrencies
    )
    jest.useRealTimers()
  })
})
