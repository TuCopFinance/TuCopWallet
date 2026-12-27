import { render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { useMoneyBuckets } from 'src/home/useMoneyBuckets'
import TabInvest from 'src/invest/TabInvest'
import { getFeatureGate } from 'src/statsig'
import { createMockStore } from 'test/utils'

jest.mock('src/home/useMoneyBuckets', () => ({
  ...jest.requireActual('src/home/useMoneyBuckets'),
  useMoneyBuckets: jest.fn(),
}))
jest.mock('src/gold/useXaut0Balance')
jest.mock('src/statsig')

const zero = new BigNumber(0)

function renderInvest({
  loaded = true,
  gold = { balance: zero, loading: false, error: null as string | null },
  positionsStatus = 'success',
  positions = [] as unknown[],
}: {
  loaded?: boolean
  gold?: { balance: BigNumber; loading: boolean; error: string | null }
  positionsStatus?: string
  positions?: unknown[]
} = {}) {
  jest.mocked(useMoneyBuckets).mockReturnValue({
    loaded,
    pesosLocal: zero,
    dollarsUsd: zero,
    dollarsLocal: zero,
    goldLocal: zero,
    goldPriceMissing: false,
    goldPriceOld: false,
    dollarsRateMissing: false,
    investedLocal: zero,
    totalLocal: zero,
    usdToLocalRate: null,
    isEmpty: true,
  })
  jest.mocked(useXaut0Balance).mockReturnValue({ ...gold, refetch: jest.fn() } as never)
  const store = createMockStore({
    positions: { status: positionsStatus, positions } as never,
  })
  return render(
    <Provider store={store}>
      <TabInvest />
    </Provider>
  )
}

describe('TabInvest empty state', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getFeatureGate).mockReturnValue(true)
  })

  it('shows when everything loaded and the real amounts are zero', () => {
    expect(renderInvest().getByTestId('TabInvest/Empty')).toBeTruthy()
  })

  it('stays hidden while balances load', () => {
    expect(renderInvest({ loaded: false }).queryByTestId('TabInvest/Empty')).toBeNull()
  })

  it('stays hidden while gold loads or when gold failed', () => {
    expect(
      renderInvest({ gold: { balance: zero, loading: true, error: null } }).queryByTestId(
        'TabInvest/Empty'
      )
    ).toBeNull()
    expect(
      renderInvest({ gold: { balance: zero, loading: false, error: 'x' } }).queryByTestId(
        'TabInvest/Empty'
      )
    ).toBeNull()
  })

  it('stays hidden while positions load or when they failed', () => {
    expect(renderInvest({ positionsStatus: 'loading' }).queryByTestId('TabInvest/Empty')).toBeNull()
    expect(renderInvest({ positionsStatus: 'error' }).queryByTestId('TabInvest/Empty')).toBeNull()
  })

  it('stays hidden with gold even when there is no rate to value it', () => {
    expect(
      renderInvest({
        gold: { balance: new BigNumber('0.01'), loading: false, error: null },
      }).queryByTestId('TabInvest/Empty')
    ).toBeNull()
  })

  it('stays hidden with an investment even when it is worth 0 in Pesos', () => {
    const position = {
      type: 'app-token',
      appId: 'neeru-vaults',
      balance: '10',
      tokens: [],
    }
    expect(renderInvest({ positions: [position] }).queryByTestId('TabInvest/Empty')).toBeNull()
  })
})
