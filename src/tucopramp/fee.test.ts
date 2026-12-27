import { p2pFeeSplit } from 'src/tucopramp/fee'

const base = { gross_amount_cop: 500_000, fee_amount_cop: 10_000 }

describe('p2pFeeSplit', () => {
  it('puts the whole fee on TuCOP when TuCOP absorbs it', () => {
    expect(
      p2pFeeSplit({ ...base, fee_absorbed_by: 'tucop', net_amount_to_user_cop: 500_000 })
    ).toEqual({ user: 0, tucop: 10_000 })
  })

  it('puts the whole fee on the person when they pay it', () => {
    expect(
      p2pFeeSplit({ ...base, fee_absorbed_by: 'user', net_amount_to_user_cop: 490_000 })
    ).toEqual({ user: 10_000, tucop: 0 })
  })

  it("shows the shortfall as the person's when TuCOP is claimed but the net is lower", () => {
    expect(
      p2pFeeSplit({ ...base, fee_absorbed_by: 'tucop', net_amount_to_user_cop: 490_000 })
    ).toEqual({ user: 10_000, tucop: 0 })
    expect(
      p2pFeeSplit({ ...base, fee_absorbed_by: 'tucop', net_amount_to_user_cop: 496_000 })
    ).toEqual({ user: 4_000, tucop: 6_000 })
  })

  it("shows the fee as the person's when the amounts are missing", () => {
    expect(
      p2pFeeSplit({
        ...base,
        fee_absorbed_by: 'tucop',
        net_amount_to_user_cop: undefined as unknown as number,
      })
    ).toEqual({ user: 10_000, tucop: 0 })
  })

  it('never returns a negative fee', () => {
    expect(
      p2pFeeSplit({
        ...base,
        fee_amount_cop: -5,
        fee_absorbed_by: 'user',
        net_amount_to_user_cop: 0,
      })
    ).toEqual({ user: 0, tucop: 0 })
  })
})
