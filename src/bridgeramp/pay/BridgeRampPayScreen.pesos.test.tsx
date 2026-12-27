import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import { Destination } from 'src/bridgeramp/api'
import BridgeRampPayScreen, {
  dollarsOnlyMaxCop,
  pesosForMissingUsdc,
} from 'src/bridgeramp/pay/BridgeRampPayScreen'
import { getPayState, resetPayState, updatePayState } from 'src/bridgeramp/pay/store'
import { initialState as bridgerampInitialState } from 'src/bridgeramp/slice'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/components/showToast')
jest.mock('src/fiatExchanges/useRampUnlock', () => ({
  useRampUnlock: jest.fn(() => ({ status: 'unlocked', retry: jest.fn() })),
}))

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'
const HOLDER: Destination = {
  id: 'dst_1',
  ownership: 'third_party',
  rail: 'bre_b',
  status: 'verified',
  key_masked: '****4567',
  owner_name: 'Rosa Diaz',
  holder: { name: 'ROSA DIAZ', bank: 'Banco X', document_last4: '1234' },
  rejection_reason: null,
  verified_at: '2026-12-10T00:01:00Z',
  confirmed_at: '2026-12-10T00:02:00Z',
  created_at: '2026-12-10T00:00:00Z',
  updated_at: '2026-12-10T00:00:00Z',
}

function token(
  tokenId: string,
  symbol: string,
  decimals: number,
  balance: string,
  priceUsd: string
) {
  return {
    tokenId,
    networkId: 'celo-mainnet' as any,
    address: tokenId.split(':').at(-1),
    symbol,
    decimals,
    balance,
    priceUsd,
    priceFetchedAt: Date.now(),
  }
}

function renderPay(usdcBalance: string, copmBalance: string) {
  const usdc = networkConfig.usdcTokenId
  const copm = networkConfig.copmTokenId
  const store = createMockStore({
    web3: { account: USER },
    tokens: {
      tokenBalances: {
        [usdc]: token(usdc, 'USDC', 6, usdcBalance, '1'),
        [copm]: token(copm, 'COPm', 18, copmBalance, '0.00025'),
      },
    },
    bridgeramp: {
      ...bridgerampInitialState,
      party: {
        status: 'loaded',
        value: {
          id: 'pty_1',
          type: 'individual',
          status: {
            kyc: 'approved',
            tos: 'accepted',
            endorsements: [{ name: 'cop', status: 'approved' }],
          },
          restricted: false,
          created_at: '',
          updated_at: '',
        },
        needsOnboarding: false,
        errorCode: null,
        onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
      },
    } as RootState['bridgeramp'],
  })
  return {
    store,
    ...render(
      <Provider store={store}>
        <BridgeRampPayScreen />
      </Provider>
    ),
  }
}

function typeAmount(getByTestId: (id: string) => any, digits: string) {
  for (const digit of digits) fireEvent.press(getByTestId(`digit${digit}`))
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getFeatureGate).mockReturnValue(true)
  jest.mocked(useRampUnlock).mockReturnValue({ status: 'unlocked', retry: jest.fn() })
  resetPayState()
})

afterEach(() => resetPayState())

describe('pesosForMissingUsdc', () => {
  it('prices only the dollars the wallet lacks, with the swap slippage', () => {
    const price = new BigNumber('0.00025')
    expect(pesosForMissingUsdc('50', new BigNumber(0), price).pesos?.toFixed()).toBe('202202')
    expect(pesosForMissingUsdc('50', new BigNumber(20), price).pesos?.toFixed()).toBe('121402')
    expect(pesosForMissingUsdc('50', new BigNumber(80), price).missing.toFixed()).toBe('0')
    expect(pesosForMissingUsdc('50', new BigNumber(0), null).pesos).toBeNull()
  })
})

describe('BridgeRampPayScreen paying with pesos', () => {
  it('asks what to pay with after the holder is confirmed, as step 4 of 6', () => {
    updatePayState({ step: 'funding', destination: HOLDER })
    const { getByTestId, getByText } = renderPay('10', '500000')
    expect(getByTestId('bridgeramppay-funding')).toBeTruthy()
    expect(getByText('registrationSteps, {"step":4,"totalSteps":6}')).toBeTruthy()
    expect(getByTestId('bridgeramppay-funding-pesos')).toBeEnabled()
    expect(getByTestId('bridgeramppay-funding-dollars')).toBeEnabled()
    fireEvent.press(getByTestId('bridgeramppay-funding-pesos'))
    expect(getPayState()).toMatchObject({ funding: 'copm', step: 'amount' })
  })

  it('keeps how Pesos are used behind a question link', () => {
    updatePayState({ step: 'funding', destination: HOLDER })
    const { getByTestId, queryByText } = renderPay('10', '500000')
    expect(queryByText('bridgeRampPay.funding.body')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-funding-how'))
    expect(queryByText('bridgeRampPay.funding.body')).toBeTruthy()
  })

  it('greys out a coin the wallet does not hold', () => {
    updatePayState({ step: 'funding', destination: HOLDER })
    const { getByTestId } = renderPay('10', '0')
    expect(getByTestId('bridgeramppay-funding-pesos')).toBeDisabled()
    fireEvent.press(getByTestId('bridgeramppay-funding-dollars'))
    expect(getPayState()).toMatchObject({ funding: 'usdc', step: 'amount' })
  })

  it('keeps the typed key and name on "No, change key"', () => {
    updatePayState({
      step: 'confirm_recipient',
      destination: HOLDER,
      breBKey: '@ana123',
      ownerName: 'Ana',
    })
    const { getByTestId } = renderPay('10', '0')
    fireEvent.press(getByTestId('bridgeramppay-confirm-no'))
    expect(getPayState()).toMatchObject({
      step: 'recipient',
      destination: null,
      breBKey: '@ana123',
      ownerName: 'Ana',
    })
  })

  it('lets a wallet with pesos and no dollars start a payment', () => {
    const { queryByTestId } = renderPay('0', '500000')
    expect(queryByTestId('bridgeramppay-no-usdc')).toBeNull()
  })

  it('shows the pesos it will take and lets the pesos cover the amount', () => {
    updatePayState({ step: 'amount', destination: HOLDER, funding: 'copm' })
    const { getByTestId, queryByTestId, store } = renderPay('20', '500000')
    typeAmount(getByTestId, '50')
    expect(queryByTestId('bridgeramppay-exceeds-balance')).toBeNull()
    expect(getByTestId('bridgeramppay-pesos-estimate')).toHaveTextContent(
      /bridgeRampPay\.amount\.pesosMixedLine/
    )
    fireEvent.press(getByTestId('bridgeramppay-amount-continue'))
    const quoteAction = store
      .getActions()
      .find((a: { type: string }) => a.type === 'bridgeRampPay/requestQuote')
    expect(quoteAction?.payload).toMatchObject({ usdc: '50' })
  })

  it('with Pesos unavailable, offers what the Dolares can pay and hides the pesos line', () => {
    updatePayState({
      step: 'amount',
      destination: HOLDER,
      funding: 'copm',
      usdc: '50',
      effectiveRate: '4000',
      error: { scope: 'quote', code: 'copm_unavailable' },
    })
    const { getByTestId, queryByTestId } = renderPay('20', '500000')
    expect(getByTestId('bridgeramppay-error-copm_unavailable')).toHaveTextContent(
      /bridgeRampPay\.errors\.copm_unavailable_dollars, \{"amount":"COP\$79[.,]000"\}/
    )
    expect(queryByTestId('bridgeramppay-pesos-estimate')).toBeNull()
  })

  it('hides the pesos line next to a price refusal', () => {
    updatePayState({
      step: 'amount',
      destination: HOLDER,
      funding: 'copm',
      usdc: '50',
      effectiveRate: '4000',
      error: { scope: 'quote', code: 'copm_loss_too_large' },
    })
    const { getByTestId, queryByTestId } = renderPay('20', '500000')
    expect(getByTestId('bridgeramppay-error-copm_loss_too_large')).toBeTruthy()
    expect(queryByTestId('bridgeramppay-pesos-estimate')).toBeNull()
  })

  it('leaves out the Dolares line when they do not reach the minimum', () => {
    updatePayState({
      step: 'amount',
      destination: HOLDER,
      funding: 'copm',
      usdc: '50',
      effectiveRate: '4000',
      error: { scope: 'quote', code: 'copm_unavailable' },
    })
    const { getByTestId } = renderPay('2', '500000')
    expect(getByTestId('bridgeramppay-error-copm_unavailable')).not.toHaveTextContent(
      /copm_unavailable_dollars/
    )
  })

  it('still caps a dollars payment at the dollars held', () => {
    updatePayState({ step: 'amount', destination: HOLDER })
    const { getByTestId } = renderPay('20', '500000')
    typeAmount(getByTestId, '50')
    expect(getByTestId('bridgeramppay-exceeds-balance')).toHaveTextContent(
      /bridgeRampPay\.amount\.overBalance, \{"amount":"US\$[0-9.,]+"\}/
    )
  })

  it('adds the pesos to the dollars in the amount it says can be paid', () => {
    updatePayState({ step: 'amount', destination: HOLDER, funding: 'copm' })
    const { getByTestId } = renderPay('20', '500000')
    const text = String(getByTestId('bridgeramppay-available').props.children)
    const shown = text.match(/"amount":"US\$([0-9,.]+)"/)
    expect(text).toMatch(/bridgeRampPay\.amount\.availableWithPesos/)
    expect(Number(shown?.[1].replace(/,/g, ''))).toBeGreaterThan(20)
  })

  it('says how much the pesos and dollars reach together', () => {
    updatePayState({ step: 'amount', destination: HOLDER, funding: 'copm' })
    const { getByTestId } = renderPay('0', '40000')
    typeAmount(getByTestId, '50')
    expect(getByTestId('bridgeramppay-exceeds-balance')).toHaveTextContent(
      /bridgeRampPay\.amount\.overBalanceWithPesos/
    )
    expect(getByTestId('bridgeramppay-amount-continue')).toBeDisabled()
  })
})

describe('dollarsOnlyMaxCop', () => {
  const range = { min: 15, max: 500 }
  it('takes 1% off, rounds down to thousands, caps at the maximum and is null below the minimum', () => {
    expect(dollarsOnlyMaxCop(new BigNumber('20.4'), '3999', range)?.toFixed()).toBe('80000')
    expect(dollarsOnlyMaxCop(new BigNumber('900'), '4000', range)?.toFixed()).toBe('1980000')
    expect(dollarsOnlyMaxCop(new BigNumber('10'), '4000', range)).toBeNull()
    expect(dollarsOnlyMaxCop(new BigNumber('15.1'), '4000', range)).toBeNull()
    expect(dollarsOnlyMaxCop(new BigNumber('15.2'), '4000', range)?.toFixed()).toBe('60000')
    expect(dollarsOnlyMaxCop(new BigNumber('20'), null, range)).toBeNull()
  })
})
