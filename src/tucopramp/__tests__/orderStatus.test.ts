import {
  P2POrderDetail,
  availableReceipt,
  canCancelOrder,
  describeOrderStatus,
  orderTxHash,
} from 'src/tucopramp/orderStatus'

function order(overrides: Partial<P2POrderDetail>): P2POrderDetail {
  return {
    id: 'ord-1',
    order_type: 'offramp',
    status: 'AWAITING_DEPOSIT',
    auth_mode: 'wallet' as const,
    external_reference: null,
    incoming_tx_hash: null,
    outgoing_tx_hash: null,
    refund_tx_hash: null,
    deposit_address: null,
    deposit_confirmed_via: null,
    incoming_tx_from_address: null,
    refund_address: null,
    refund_to_sender: null,
    refunded_at: null,
    rejected_reason: null,
    gross_amount_cop: 100_000,
    gross_amount_copm: 100_000,
    fee_percent: 0,
    fee_amount_cop: 0,
    fee_absorbed_by: 'tucop',
    net_amount_to_user_cop: 100_000,
    proofs_available: [],
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    expires_at: '2026-12-02T00:00:00Z',
    ...overrides,
  }
}

describe('describeOrderStatus', () => {
  it('keeps following an off-ramp order that was cancelled or expired', () => {
    expect(describeOrderStatus('offramp', 'CANCELLED').followed).toBe(true)
    expect(describeOrderStatus('offramp', 'EXPIRED').followed).toBe(true)
  })

  it('treats on-ramp CANCELLED and EXPIRED as final', () => {
    expect(describeOrderStatus('onramp', 'CANCELLED').followed).toBe(false)
    expect(describeOrderStatus('onramp', 'EXPIRED').followed).toBe(false)
  })

  it('never treats REFUND_OWED as final', () => {
    expect(describeOrderStatus('offramp', 'REFUND_OWED')).toMatchObject({
      followed: true,
      tone: 'warning',
    })
    expect(describeOrderStatus('onramp', 'REFUND_OWED').followed).toBe(true)
  })

  it('treats an unknown status as not final', () => {
    expect(describeOrderStatus('onramp', 'SOMETHING_NEW')).toEqual({
      tone: 'pending',
      key: 'p2pOrders.status.unknown',
      followed: true,
      receipt: null,
    })
  })

  it('builds the i18n key from type and status', () => {
    expect(describeOrderStatus('onramp', 'VERIFYING').key).toBe('p2pOrders.status.onramp.VERIFYING')
  })
})

describe('canCancelOrder', () => {
  it('lets an off-ramp be cancelled only before the COPm left', () => {
    expect(canCancelOrder(order({}))).toBe(true)
    expect(canCancelOrder(order({ incoming_tx_hash: '0xabc' }))).toBe(false)
    expect(canCancelOrder(order({ status: 'DEPOSIT_CONFIRMED' }))).toBe(false)
  })

  it('lets an on-ramp be cancelled only before the receipt', () => {
    expect(canCancelOrder(order({ order_type: 'onramp', status: 'AWAITING_PROOF' }))).toBe(true)
    expect(canCancelOrder(order({ order_type: 'onramp', status: 'AWAITING_REVIEW' }))).toBe(false)
  })
})

describe('availableReceipt', () => {
  it('offers the payout receipt of a paid off-ramp when TuCOPRamp has it', () => {
    expect(
      availableReceipt(order({ status: 'COMPLETED', proofs_available: ['operator_outgoing'] }))
    ).toBe('operator_outgoing')
    expect(availableReceipt(order({ status: 'COMPLETED', proofs_available: [] }))).toBeNull()
  })

  it('offers the refund receipt of a refunded on-ramp', () => {
    expect(
      availableReceipt(
        order({
          order_type: 'onramp',
          status: 'REFUNDED',
          auth_mode: 'wallet' as const,
          external_reference: null,
          incoming_tx_hash: null,
          outgoing_tx_hash: null,
          refund_tx_hash: null,
          deposit_address: null,
          deposit_confirmed_via: null,
          incoming_tx_from_address: null,
          refund_address: null,
          refund_to_sender: null,
          refunded_at: null,
          rejected_reason: null,
          proofs_available: ['user_incoming', 'operator_refund'],
        })
      )
    ).toBe('operator_refund')
  })
})

describe('orderTxHash', () => {
  it('links the COPm sent for an on-ramp', () => {
    expect(orderTxHash(order({ order_type: 'onramp', outgoing_tx_hash: '0x1' }))).toBe('0x1')
  })

  it('links the refund of a refunded off-ramp, else the deposit', () => {
    expect(
      orderTxHash(order({ status: 'REFUNDED', refund_tx_hash: '0x2', incoming_tx_hash: '0x3' }))
    ).toBe('0x2')
    expect(orderTxHash(order({ status: 'PROCESSING', incoming_tx_hash: '0x3' }))).toBe('0x3')
  })
})
