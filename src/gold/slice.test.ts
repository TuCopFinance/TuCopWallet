import { REHYDRATE } from 'redux-persist'
import reducer, { setGoldPrice } from 'src/gold/slice'

const realPrice = {
  priceUsd: 4000,
  price24hChange: 1,
  timestamp: 1000,
  providerSource: 'dia' as const,
}
const fixedFallback = {
  priceUsd: 3050,
  price24hChange: 0,
  timestamp: 2000,
  providerSource: 'hardcoded' as const,
}

describe('gold slice setGoldPrice', () => {
  it('keeps the last real price when both sources fail', () => {
    const withReal = reducer(undefined, setGoldPrice(realPrice))
    const state = reducer(withReal, setGoldPrice(fixedFallback))
    expect(state.goldPriceUsd).toBe(4000)
    expect(state.goldPriceFetchedAt).toBe(1000)
    expect(state.goldPriceProviderSource).toBe('hardcoded')
  })

  it('stores no price when both sources fail and there is none saved', () => {
    const state = reducer(undefined, setGoldPrice(fixedFallback))
    expect(state.goldPriceUsd).toBeNull()
    expect(state.goldPriceProviderSource).toBe('hardcoded')
  })

  it('after a restart the saved price is the last real one, never the fixed fallback', () => {
    const beforeRestart = reducer(
      reducer(undefined, setGoldPrice(realPrice)),
      setGoldPrice(fixedFallback)
    )
    const restarted = reducer(undefined, {
      type: REHYDRATE,
      key: 'root',
      payload: { gold: beforeRestart },
    } as any)
    expect(restarted.goldPriceUsd).toBe(4000)
    expect(restarted.goldPriceFetchedAt).toBe(1000)
  })
})

describe('gold slice rehydrate', () => {
  it('drops a fixed fallback price saved by an older build', () => {
    const restarted = reducer(undefined, {
      type: REHYDRATE,
      key: 'root',
      payload: { gold: { goldPriceUsd: 3050, goldPriceFetchedAt: 5, goldPrice24hChange: 0 } },
    } as never)
    expect(restarted.goldPriceUsd).toBeNull()
    expect(restarted.goldPriceFetchedAt).toBeNull()
  })

  it('keeps a real saved price', () => {
    const restarted = reducer(undefined, {
      type: REHYDRATE,
      key: 'root',
      payload: { gold: { goldPriceUsd: 4000, goldPriceFetchedAt: 5 } },
    } as never)
    expect(restarted.goldPriceUsd).toBe(4000)
    expect(restarted.goldPriceFetchedAt).toBe(5)
  })
})
