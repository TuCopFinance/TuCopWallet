import {
  neeruFreeWindowDaysSelector,
  neeruPenaltyPercentSelector,
} from 'src/earn/neeru/configSelectors'

const stateWith = (categories: object[]) =>
  ({
    neeruConfig: {
      catalogue: { categories, token: { address: '0x', decimals: 18, symbol: 'COPm' } },
    },
  }) as any

const flexible = { id: 0, secs: '0', penaltyBps: 2000, freeWindowSecs: 604800 }
const term = (id: number, extra: object = {}) => ({
  id,
  secs: String(id * 2592000),
  penaltyBps: 2000,
  freeWindowSecs: 604800,
  ...extra,
})

describe('catalogue terms selectors', () => {
  it('reads one category', () => {
    const state = stateWith([flexible, term(1, { penaltyBps: 1250, freeWindowSecs: 259200 })])
    expect(neeruPenaltyPercentSelector(state, 1)).toBe(12.5)
    expect(neeruFreeWindowDaysSelector(state, 1)).toBe(3)
  })

  it('gives the shared term value, ignoring flexible', () => {
    const state = stateWith([{ ...flexible, penaltyBps: 0 }, term(1), term(2)])
    expect(neeruPenaltyPercentSelector(state, null)).toBe(20)
    expect(neeruFreeWindowDaysSelector(state, null)).toBe(7)
  })

  it('gives null when terms differ or a value is missing', () => {
    expect(
      neeruPenaltyPercentSelector(stateWith([term(1), term(2, { penaltyBps: 1000 })]), null)
    ).toBeNull()
    expect(
      neeruFreeWindowDaysSelector(
        stateWith([term(1), term(2, { freeWindowSecs: undefined })]),
        null
      )
    ).toBeNull()
  })

  it('gives null for the older backend, bad values and no catalogue', () => {
    const old = stateWith([{ id: 1, secs: '2592000' }])
    expect(neeruPenaltyPercentSelector(old, 1)).toBeNull()
    expect(neeruFreeWindowDaysSelector(old, 1)).toBeNull()
    const bad = stateWith([term(1, { penaltyBps: 20000, freeWindowSecs: 1000 })])
    expect(neeruPenaltyPercentSelector(bad, 1)).toBeNull()
    expect(neeruFreeWindowDaysSelector(bad, 1)).toBeNull()
    const none = { neeruConfig: { catalogue: null } } as any
    expect(neeruPenaltyPercentSelector(none, null)).toBeNull()
    expect(neeruFreeWindowDaysSelector(none, 1)).toBeNull()
  })
})
