export interface P2PFeeFields {
  fee_amount_cop: number
  fee_absorbed_by: 'tucop' | 'user'
  gross_amount_cop: number
  net_amount_to_user_cop: number
}

// fee_absorbed_by says who pays. When it claims TuCOP pays but the net is below the gross, the
// shortfall is shown as the person's, so the fee row never contradicts what they receive.
export function p2pFeeSplit(fields: P2PFeeFields): { user: number; tucop: number } {
  const fee = Math.max(0, fields.fee_amount_cop)
  if (fields.fee_absorbed_by !== 'tucop') return { user: fee, tucop: 0 }
  const shortfall = Math.min(
    fee,
    Math.max(0, fields.gross_amount_cop - fields.net_amount_to_user_cop)
  )
  return { user: shortfall, tucop: fee - shortfall }
}
