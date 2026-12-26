import {
  P2POrderDetail,
  availableReceipt,
  canCancelOrder,
  LATE_PROOF_WINDOW_MS,
  describeOrderStatus,
  orderTxHash,
  rejectedReasonText,
  withinLateProofWindow,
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

const DAY = 24 * 60 * 60 * 1000

describe('withinLateProofWindow', () => {
  it('is open until 7 days after expires_at', () => {
    const expires = '2026-12-01T00:00:00.000Z'
    const expiresMs = Date.parse(expires)
    expect(LATE_PROOF_WINDOW_MS).toBe(7 * DAY)
    expect(withinLateProofWindow(expires, expiresMs + 7 * DAY - 1)).toBe(true)
    expect(withinLateProofWindow(expires, expiresMs + 7 * DAY)).toBe(false)
    expect(withinLateProofWindow(null, expiresMs)).toBe(false)
    expect(withinLateProofWindow(undefined, expiresMs)).toBe(false)
  })
})

describe('describeOrderStatus', () => {
  it('keeps following an off-ramp order that was cancelled or expired', () => {
    expect(describeOrderStatus('offramp', 'CANCELLED').followed).toBe(true)
    expect(describeOrderStatus('offramp', 'EXPIRED').followed).toBe(true)
  })

  it('treats on-ramp CANCELLED as final, and EXPIRED without a known deadline', () => {
    expect(describeOrderStatus('onramp', 'CANCELLED').followed).toBe(false)
    expect(describeOrderStatus('onramp', 'EXPIRED').followed).toBe(false)
    expect(describeOrderStatus('onramp', 'EXPIRED', 'not-a-date').followed).toBe(false)
  })

  it('keeps following an expired buy only while it still takes a late receipt', () => {
    const dayAgo = new Date(Date.now() - DAY).toISOString()
    const eightDaysAgo = new Date(Date.now() - 8 * DAY).toISOString()
    expect(describeOrderStatus('onramp', 'EXPIRED', dayAgo)).toMatchObject({
      followed: true,
      tone: 'neutral',
      key: 'p2pOrders.status.onramp.EXPIRED',
    })
    expect(describeOrderStatus('onramp', 'EXPIRED', eightDaysAgo).followed).toBe(false)
    expect(describeOrderStatus('onramp', 'CANCELLED', dayAgo).followed).toBe(false)
    expect(describeOrderStatus('offramp', 'EXPIRED', eightDaysAgo).followed).toBe(true)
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

  it('never lets a buy with a rejected receipt be cancelled: it was paid already', () => {
    expect(
      canCancelOrder(
        order({ order_type: 'onramp', status: 'AWAITING_PROOF', rejected_reason: 'Ilegible' })
      )
    ).toBe(false)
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

describe('rejectedReasonText', () => {
  it('shows operator text as one capped line', () => {
    expect(rejectedReasonText(null)).toBeNull()
    expect(rejectedReasonText('   ')).toBeNull()
    expect(rejectedReasonText(' Receipt\n  is blurry ')).toBe('Receipt is blurry')
    const capped = rejectedReasonText('a'.repeat(500))
    expect(capped).toHaveLength(280)
    expect(capped?.endsWith('...')).toBe(true)
  })

  describe('canCancelOrder after a rejected receipt', () => {
    it('does not offer cancel once the user paid and the receipt was rejected', () => {
      const base = {
        order_type: 'onramp',
        status: 'AWAITING_PROOF',
        proofs_available: [],
      } as unknown as P2POrderDetail
      expect(canCancelOrder(base)).toBe(true)
      expect(canCancelOrder({ ...base, rejected_reason: 'blurry' })).toBe(false)
    })
  })
})
