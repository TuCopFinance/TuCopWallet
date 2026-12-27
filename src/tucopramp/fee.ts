export interface P2PFeeFields {
  fee_amount_cop: number
  fee_absorbed_by: 'tucop' | 'user'
  gross_amount_cop: number
  net_amount_to_user_cop: number
}

// fee_absorbed_by says who pays. When it claims TuCOP pays but the net is below the gross, the
// shortfall is shown as the person's, so the fee row never contradicts what they receive.
export function p2pFeeSplit(fields: P2PFeeFields): { user: number; tucop: number } {
  const fee = Number.isFinite(fields.fee_amount_cop) ? Math.max(0, fields.fee_amount_cop) : 0
  const { gross_amount_cop: gross, net_amount_to_user_cop: net } = fields
  if (fields.fee_absorbed_by !== 'tucop' || !Number.isFinite(gross) || !Number.isFinite(net)) {
    return { user: fee, tucop: 0 }
  }
  const shortfall = Math.min(fee, Math.max(0, gross - net))
  return { user: shortfall, tucop: fee - shortfall }
}
