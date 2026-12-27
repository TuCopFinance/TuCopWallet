import { combinePriceCosts, SwapPriceCost } from 'src/swap/quoteGuards'

const cost = (over: Partial<SwapPriceCost>): SwapPriceCost => ({
  percent: '1.0',
  limitPercent: '0.4',
  measured: true,
  side: 'buy',
  amount: '1000',
  ...over,
})

describe('combinePriceCosts', () => {
  it("sums the amounts and weights the percent by each leg's dollars", () => {
    expect(
      combinePriceCosts([
        { cost: cost({ percent: '1.0', limitPercent: '0.4', amount: '1200' }), weightUsd: 30 },
        { cost: cost({ percent: '2.0', limitPercent: '1.4', amount: '4100' }), weightUsd: 50 },
      ])
    ).toEqual({
      percent: '1.7',
      limitPercent: '1.1',
      measured: true,
      side: 'buy',
      amount: '5300',
    })
  })

  it('is a lower bound when any leg was not measured', () => {
    expect(
      combinePriceCosts([
        { cost: cost({}), weightUsd: 10 },
        { cost: cost({ measured: false }), weightUsd: 10 },
      ])?.measured
    ).toBe(false)
  })

  it('shows nothing when any leg cannot tell its cost', () => {
    expect(
      combinePriceCosts([
        { cost: cost({}), weightUsd: 10 },
        { cost: null, weightUsd: 10 },
      ])
    ).toBeNull()
    expect(
      combinePriceCosts([
        { cost: cost({}), weightUsd: 10 },
        { cost: undefined, weightUsd: 10 },
      ])
    ).toBeNull()
  })

  it('shows nothing when legs count the cost on different sides or have no weight', () => {
    expect(
      combinePriceCosts([
        { cost: cost({ side: 'buy' }), weightUsd: 10 },
        { cost: cost({ side: 'sell' }), weightUsd: 10 },
      ])
    ).toBeNull()
    expect(combinePriceCosts([{ cost: cost({}), weightUsd: 0 }])).toBeNull()
    expect(combinePriceCosts([])).toBeNull()
  })
})
