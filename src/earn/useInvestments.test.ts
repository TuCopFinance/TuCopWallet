import { act, renderHook, waitFor } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import MarranitosContract from 'src/earn/marranitos/MarranitosContract'
import {
  DollarFund,
  MarranitoStake,
  PesosTerm,
  clearMarranitoStakesCache,
  investmentTotals,
  useMarranitoStakes,
} from 'src/earn/useInvestments'
import { createMockStore } from 'test/utils'
import { parseEther } from 'viem'

jest.mock('src/earn/marranitos/MarranitosContract', () => ({
  __esModule: true,
  default: { getUserStakes: jest.fn() },
}))

const copm = { priceUsd: new BigNumber(0.00025), lastKnownPriceUsd: null } as any

const term = (total: number, earned: number, held = true) =>
  ({
    positions: held ? [{}] : [],
    total: new BigNumber(total),
    earned: new BigNumber(earned),
  }) as unknown as PesosTerm

const fund = (balanceUsd: number, earnedUsd: number | null) =>
  ({
    balanceUsd: new BigNumber(balanceUsd),
    earnedUsd: earnedUsd === null ? null : new BigNumber(earnedUsd),
  }) as unknown as DollarFund

const stake = (cop: string) => ({ amount: parseEther(cop) }) as unknown as MarranitoStake

describe('investmentTotals', () => {
  it('adds Pesos terms, dollar funds in Pesos and Marranito stakes', () => {
    const { total, earned } = investmentTotals({
      pesosTerms: [term(10000, 100), term(999, 9, false)],
      dollarFunds: [fund(10, 1), fund(0, 5)],
      stakes: [stake('5000')],
      stakesKnown: true,
      copm,
    })
    expect(total?.toFixed(0)).toBe('55000')
    expect(earned?.toFixed(0)).toBe('4100')
  })

  it('is null when dollars are held but the Pesos price is unknown', () => {
    const { total, earned } = investmentTotals({
      pesosTerms: [term(10000, 100)],
      dollarFunds: [fund(10, 1)],
      stakes: [],
      stakesKnown: true,
      copm: { priceUsd: null, lastKnownPriceUsd: null } as any,
    })
    expect(total).toBeNull()
    expect(earned).toBeNull()
  })

  it('has no total when the Marranito stakes are unknown', () => {
    const { total, earned } = investmentTotals({
      pesosTerms: [term(10000, 100)],
      dollarFunds: [],
      stakes: [],
      stakesKnown: false,
      copm,
    })
    expect(total).toBeNull()
    expect(earned?.toFixed(0)).toBe('100')
  })

  it('needs no price without dollar funds', () => {
    const { total } = investmentTotals({
      pesosTerms: [term(10000, 100)],
      dollarFunds: [],
      stakes: [stake('1')],
      stakesKnown: true,
      copm: undefined,
    })
    expect(total?.toFixed(0)).toBe('10001')
  })
})

describe('useMarranitoStakes', () => {
  const store = createMockStore({})
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(Provider, { store, children })

  beforeEach(() => {
    jest.clearAllMocks()
    clearMarranitoStakesCache()
  })

  it('shares one contract read between screens and skips claimed stakes', async () => {
    jest.mocked(MarranitosContract.getUserStakes).mockResolvedValue([
      { amount: parseEther('10'), claimed: false },
      { amount: parseEther('20'), claimed: true },
    ] as any)
    const first = renderHook(() => useMarranitoStakes(), { wrapper })
    await waitFor(() => expect(first.result.current.stakesKnown).toBe(true))
    expect(first.result.current.stakes).toEqual([
      expect.objectContaining({ index: 0, claimed: false }),
    ])
    const second = renderHook(() => useMarranitoStakes(), { wrapper })
    expect(second.result.current.stakesKnown).toBe(true)
    expect(second.result.current.stakes).toHaveLength(1)
    expect(MarranitosContract.getUserStakes).toHaveBeenCalledTimes(1)

    await act(async () => {
      second.result.current.loadStakes()
    })
    expect(MarranitosContract.getUserStakes).toHaveBeenCalledTimes(2)
  })

  it('reports unknown stakes when the read fails', async () => {
    jest.mocked(MarranitosContract.getUserStakes).mockRejectedValue(new Error('rpc'))
    const { result } = renderHook(() => useMarranitoStakes(), { wrapper })
    await waitFor(() => expect(result.current.stakesError).toBe(true))
    expect(result.current.stakesKnown).toBe(false)
  })

  it('never shows the previous wallet stakes after a wallet switch', async () => {
    jest
      .mocked(MarranitosContract.getUserStakes)
      .mockResolvedValueOnce([{ amount: parseEther('10'), claimed: false }] as any)
      .mockReturnValueOnce(new Promise(() => undefined))
    let currentStore = createMockStore({})
    const switchingWrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(Provider, { store: currentStore, children })
    const { result, rerender } = renderHook(() => useMarranitoStakes(), {
      wrapper: switchingWrapper,
    })
    await waitFor(() => expect(result.current.stakes).toHaveLength(1))

    currentStore = createMockStore({
      web3: { account: '0x00000000000000000000000000000000000000b2' },
    })
    rerender({})

    expect(result.current.stakes).toEqual([])
    expect(result.current.stakesKnown).toBe(false)
  })

  it('drops a read that finishes after the cache was cleared', async () => {
    let resolveRead: (value: unknown) => void = () => undefined
    jest
      .mocked(MarranitosContract.getUserStakes)
      .mockReturnValueOnce(new Promise((resolve) => (resolveRead = resolve)) as any)
      .mockResolvedValueOnce([] as any)
    const first = renderHook(() => useMarranitoStakes(), { wrapper })
    clearMarranitoStakesCache()
    await act(async () => {
      resolveRead([{ amount: parseEther('10'), claimed: false }])
    })
    first.unmount()

    const second = renderHook(() => useMarranitoStakes(), { wrapper })
    expect(second.result.current.stakesKnown).toBe(false)
    await waitFor(() => expect(MarranitosContract.getUserStakes).toHaveBeenCalledTimes(2))
  })

  it('updates every mounted screen after a reload', async () => {
    jest
      .mocked(MarranitosContract.getUserStakes)
      .mockResolvedValueOnce([{ amount: parseEther('10'), claimed: false }] as any)
      .mockResolvedValueOnce([] as any)
    const home = renderHook(() => useMarranitoStakes(), { wrapper })
    const invest = renderHook(() => useMarranitoStakes(), { wrapper })
    await waitFor(() => expect(home.result.current.stakes).toHaveLength(1))
    expect(invest.result.current.stakes).toHaveLength(1)

    await act(async () => {
      invest.result.current.loadStakes()
    })
    expect(invest.result.current.stakes).toHaveLength(0)
    expect(home.result.current.stakes).toHaveLength(0)
  })

  it('reports loading until the first read finishes', async () => {
    jest.mocked(MarranitosContract.getUserStakes).mockReturnValue(new Promise(() => undefined))
    const { result } = renderHook(() => useMarranitoStakes(), { wrapper })
    expect(result.current.stakesLoading).toBe(true)
    expect(result.current.stakesKnown).toBe(false)
    expect(result.current.stakesError).toBe(false)
  })
})
