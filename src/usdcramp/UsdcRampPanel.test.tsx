import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { USDC_ADDRESS_CELO } from 'src/bridgeramp/mentoRouter'
import {
  fetchBridgeRampDestinations,
  fetchBridgeRampParty,
  refreshBridgeRampWithdrawQuote,
  startBridgeRampWithdraw,
} from 'src/bridgeramp/saga'
import { initialState as bridgerampInitialState, withdrawReset } from 'src/bridgeramp/slice'
import { replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { NetworkId } from 'src/transactions/types'
import { sendUsdcToBridgeWithdrawal } from 'src/usdcramp/saga'
import UsdcRampPanel from 'src/usdcramp/UsdcRampPanel'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import BigNumber from 'bignumber.js'
import networkConfig from 'src/web3/networkConfig'

const USDC_TOKEN_ID_MAINNET = networkConfig.usdcTokenId
import { RecursivePartial, createMockStore } from 'test/utils'

jest.mock('uuid', () => ({ v4: () => 'uuid-1' }))
jest.mock('src/viem/prepareTransactions', () => ({
  ...jest.requireActual('src/viem/prepareTransactions'),
  getFeeCurrencyAndAmounts: jest.fn(() => ({})),
}))
const mockRefreshPrepared = jest.fn(() => Promise.resolve())
jest.mock('src/send/usePrepareSendTransactions', () => ({
  usePrepareSendTransactions: () => ({
    prepareTransactionsResult: undefined,
    refreshPreparedTransactions: mockRefreshPrepared,
    clearPreparedTransactions: jest.fn(),
  }),
}))

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'
const DEPOSIT = '0xe2d21f9bd38d4555c340395d31af39ee3b11a995'

const verifiedParty = {
  id: 'pty_1',
  type: 'individual' as const,
  status: { kyc: 'approved', tos: 'accepted', endorsements: [{ name: 'cop', status: 'approved' }] },
  restricted: false,
  created_at: '',
  updated_at: '',
}

const destination = {
  id: 'dst_1',
  ownership: 'first_party' as const,
  rail: 'bre_b' as const,
  status: 'verified' as const,
  key_masked: '****4567',
  owner_name: null,
  holder: null,
  rejection_reason: null,
  verified_at: '',
  confirmed_at: null,
  created_at: '',
  updated_at: '',
}

const withdrawal = {
  id: 'wdr_1',
  product: 'withdraw' as const,
  status: 'active' as const,
  destination_id: 'dst_1',
  deposit: {
    address: DEPOSIT as `0x${string}`,
    chain: 'eip155:42220',
    asset: 'USDC' as const,
    token_contract: USDC_ADDRESS_CELO,
    minimum_destination_amount: { amount: '4000.00', asset: 'COP' },
  },
  fee_bps: 150,
  return_address: null,
  settlement_time: { min_minutes: 15, max_minutes: 30 },
  created_at: '',
}

function readyState(overrides: RecursivePartial<RootState['bridgeramp']> = {}) {
  return {
    ...bridgerampInitialState,
    party: {
      status: 'loaded',
      value: verifiedParty,
      needsOnboarding: false,
      errorCode: null,
      onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
    },
    destinations: {
      status: 'loaded',
      items: [destination],
      errorCode: null,
      registering: { destinationId: null, status: 'idle' },
    },
    ...overrides,
  } as RootState['bridgeramp']
}

function renderFlow(_direction: 'offramp', bridgeramp: RootState['bridgeramp']) {
  const store = createMockStore({
    web3: { account: USER },
    bridgeramp,
    tokens: {
      tokenBalances: {
        [USDC_TOKEN_ID_MAINNET]: {
          tokenId: USDC_TOKEN_ID_MAINNET,
          networkId: NetworkId['celo-mainnet'],
          address: USDC_ADDRESS_CELO.toLowerCase(),
          symbol: 'USDC',
          name: 'USDC',
          decimals: 6,
          imageUrl: '',
          balance: '2500',
          priceUsd: '1',
          priceFetchedAt: Date.now(),
          isFeeCurrency: true,
        },
      },
    },
  })
  const utils = render(
    <Provider store={store}>
      <UsdcRampPanel />
    </Provider>
  )
  return { ...utils, store }
}

describe('UsdcRampPanel', () => {
  beforeEach(() => jest.clearAllMocks())

  it('asks for the party before anything else', () => {
    const { store, getByTestId } = renderFlow('offramp', bridgerampInitialState)
    expect(store.getActions()).toContainEqual(fetchBridgeRampParty())
    expect(getByTestId('bridgeramp-party-loading')).toBeTruthy()
  })

  it('opens a withdrawal for the USDC typed, to the only verified key', () => {
    const { store, getByTestId } = renderFlow('offramp', readyState())
    expect(store.getActions()).toContainEqual(fetchBridgeRampDestinations())

    fireEvent.changeText(getByTestId('usdcramp-amount-input'), '60.5')
    fireEvent.press(getByTestId('usdcramp-continue'))

    expect(store.getActions()).toContainEqual(
      startBridgeRampWithdraw({
        destinationId: 'dst_1',
        copmAmountIn: '60500000',
        usdcMinOut: '60.5',
        idempotencyKey: 'uuid-1',
        currency: 'dollars',
      })
    )
  })

  it('blocks an amount above the USDC balance', () => {
    const { store, getByTestId } = renderFlow('offramp', readyState())

    fireEvent.changeText(getByTestId('usdcramp-amount-input'), '2600')
    expect(getByTestId('usdcramp-exceeds-balance')).toBeTruthy()
    fireEvent.press(getByTestId('usdcramp-continue'))

    expect(store.getActions().map((a: { type: string }) => a.type)).not.toContain(
      startBridgeRampWithdraw.type
    )
  })

  it.each(['49.99', '2000.01'])(
    'blocks %s dollars: each withdrawal is 50 to 2,000 dollars',
    (amount) => {
      const { store, getByTestId } = renderFlow('offramp', readyState())
      fireEvent.changeText(getByTestId('usdcramp-amount-input'), amount)
      expect(getByTestId('usdcramp-out-of-range')).toBeTruthy()
      fireEvent.press(getByTestId('usdcramp-continue'))
      expect(store.getActions().map((a: { type: string }) => a.type)).not.toContain(
        startBridgeRampWithdraw.type
      )
    }
  )

  it('fills the whole balance with Max', () => {
    const { getByTestId } = renderFlow('offramp', readyState())
    fireEvent.press(getByTestId('usdcramp-max'))
    expect(getByTestId('usdcramp-amount-input').props.value).toBe('2.500')
  })

  it.each([
    ['1.500', '1.500', '1500'],
    ['1.500,25', '1.500,25', '1500.25'],
    ['60,5', '60,5', '60.5'],
    ['60.', '60,', '60'],
    ['US$1.500', '1.500', '1500'],
    ['1.500 ', '1.500', '1500'],
    ['1,500.25', '1.500,25', '1500.25'],
  ])('reads %s in Colombian format', (typed, shown, usdcMinOut) => {
    const { store, getByTestId } = renderFlow('offramp', readyState())
    fireEvent.changeText(getByTestId('usdcramp-amount-input'), typed)
    expect(getByTestId('usdcramp-amount-input').props.value).toBe(shown)
    fireEvent.press(getByTestId('usdcramp-continue'))
    expect(store.getActions()).toContainEqual(
      expect.objectContaining({
        type: startBridgeRampWithdraw.type,
        payload: expect.objectContaining({ usdcMinOut }),
      })
    )
  })

  it('reviews and sends the USDC to the withdrawal address', () => {
    const { store, getByTestId, getByText } = renderFlow(
      'offramp',
      readyState({
        withdraw: {
          ...bridgerampInitialState.withdraw,
          status: 'review',
          copmAmountIn: '10500000',
          withdrawal,
          estimatedCop: '33000',
          attemptId: 'att-1',
        },
      })
    )
    expect(getByText('rampWithdraw.review.window, {"min":15,"max":30}')).toBeTruthy()

    fireEvent.press(getByTestId('usdcramp-confirm'))
    expect(store.getActions()).toContainEqual(sendUsdcToBridgeWithdrawal({ amount: '10500000' }))

    fireEvent.press(getByTestId('usdcramp-back'))
    expect(store.getActions()).toContainEqual(withdrawReset())
    // No draft from Retirar: a new withdrawal starts at Retirar, not at the old amount form.
    expect(replace).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'offramp' })
  })

  it('shows the network fee of the transfer in the review costs', () => {
    jest.mocked(getFeeCurrencyAndAmounts).mockReturnValue({
      feeCurrency: { symbol: 'USDC', priceUsd: new BigNumber(1) } as any,
      estimatedFeeAmount: new BigNumber('0.0123'),
      maxFeeAmount: new BigNumber('0.02'),
    })
    const { getByTestId } = renderFlow(
      'offramp',
      readyState({
        withdraw: {
          ...bridgerampInitialState.withdraw,
          status: 'review',
          copmAmountIn: '10500000',
          withdrawal,
          estimatedCop: '33000',
          attemptId: 'att-1',
        },
      })
    )
    expect(mockRefreshPrepared).toHaveBeenCalledWith(
      expect.objectContaining({ recipientAddress: DEPOSIT, walletAddress: USER.toLowerCase() })
    )
    // Fee in dollars, rounded up to the cent, next to the service fee.
    expect(getByTestId('usdcramp-review-costs')).toHaveTextContent(
      /rampWithdraw\.review\.costs(Both|Network)/
    )
    jest.mocked(getFeeCurrencyAndAmounts).mockReturnValue({} as any)
  })

  describe('value validity (s3-31c / s3-31b)', () => {
    const tucopQuote = {
      id: 'qte_1',
      product: 'withdraw' as const,
      destination_id: 'dst_1',
      destination_amount: { amount: '33000.00', asset: 'COP' },
      source_amount: { amount: '10.5', asset: 'USDC' },
      fees: { tucop: { amount: '0.15', asset: 'USDC' } },
      rate: {
        value: '3200',
        base: 'USDC' as const,
        quote: 'COP' as const,
        source: 'x',
        observed_at: '',
      },
      rounding_mode: 'ceil' as const,
      // Server clock: a 60 s quote issued long ago by this phone's reckoning.
      created_at: '2020-01-01T00:00:00Z',
      expires_at: '2020-01-01T00:01:00Z',
    }
    const reviewState = () =>
      readyState({
        withdraw: {
          ...bridgerampInitialState.withdraw,
          status: 'review',
          copmAmountIn: '10500000',
          quote: tucopQuote,
          withdrawal,
          estimatedCop: '33000',
          attemptId: 'att-1',
        },
      })

    beforeEach(() => {
      jest.useFakeTimers()
      jest.setSystemTime(new Date('2030-06-01T12:00:00Z'))
    })
    afterEach(() => {
      jest.useRealTimers()
    })

    it('counts the server TTL from arrival, whatever the phone clock says', () => {
      const { store, getByTestId, queryByTestId } = renderFlow('offramp', reviewState())
      expect(queryByTestId('usdcramp-review-expired')).toBeNull()
      expect(getByTestId('usdcramp-review-countdown')).toHaveTextContent(/1:00/)
      fireEvent.press(getByTestId('usdcramp-confirm'))
      expect(store.getActions()).toContainEqual(sendUsdcToBridgeWithdrawal({ amount: '10500000' }))
    })

    it('blocks the send once the value expired and refreshes it instead', async () => {
      const { store, getByTestId, queryByTestId } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(61_000)
      })
      expect(getByTestId('usdcramp-review-expired')).toBeTruthy()
      expect(queryByTestId('usdcramp-confirm')).toBeNull()
      fireEvent.press(getByTestId('usdcramp-requote'))
      expect(store.getActions()).toContainEqual(
        refreshBridgeRampWithdrawQuote({ usdcMinOut: '10.5', idempotencyKey: 'uuid-1' })
      )
      expect(store.getActions()).not.toContainEqual(
        sendUsdcToBridgeWithdrawal({ amount: '10500000' })
      )
    })
  })
})
