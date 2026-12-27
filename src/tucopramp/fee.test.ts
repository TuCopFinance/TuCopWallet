import { p2pFeeSplit } from 'src/tucopramp/fee'

describe('p2pFeeSplit', () => {
  it('puts the whole fee on TuCOP when TuCOP absorbs it', () => {
    expect(p2pFeeSplit({ fee_amount_cop: 10000, fee_absorbed_by: 'tucop' })).toEqual({
      user: 0,
      tucop: 10000,
    })
  })

  it('puts the whole fee on the person when they pay it', () => {
    expect(p2pFeeSplit({ fee_amount_cop: 10000, fee_absorbed_by: 'user' })).toEqual({
      user: 10000,
      tucop: 0,
    })
  })

  it('never returns a negative fee', () => {
    expect(p2pFeeSplit({ fee_amount_cop: -5, fee_absorbed_by: 'user' })).toEqual({
      user: 0,
      tucop: 0,
    })
  })
})
