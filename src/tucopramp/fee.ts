export interface P2PFeeFields {
  fee_amount_cop: number
  fee_absorbed_by: 'tucop' | 'user'
}

// fee_absorbed_by is the only source of who pays: with 'tucop' the person gets the gross amount
// and the fee is never theirs, even though fee_amount_cop is above zero.
export function p2pFeeSplit(fields: P2PFeeFields): { user: number; tucop: number } {
  const fee = Math.max(0, fields.fee_amount_cop)
  return fields.fee_absorbed_by === 'tucop' ? { user: 0, tucop: fee } : { user: fee, tucop: 0 }
}
