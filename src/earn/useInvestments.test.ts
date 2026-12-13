import BigNumber from 'bignumber.js'
import { DollarFund, MarranitoStake, PesosTerm, investmentTotals } from 'src/earn/useInvestments'
import { parseEther } from 'viem'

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
      copm: { priceUsd: null, lastKnownPriceUsd: null } as any,
    })
    expect(total).toBeNull()
    expect(earned).toBeNull()
  })

  it('needs no price without dollar funds', () => {
    const { total } = investmentTotals({
      pesosTerms: [term(10000, 100)],
      dollarFunds: [],
      stakes: [stake('1')],
      copm: undefined,
    })
    expect(total?.toFixed(0)).toBe('10001')
  })
})
