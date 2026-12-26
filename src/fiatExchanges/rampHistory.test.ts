import { DepositAccount, Withdrawal } from 'src/bridgeramp/api'
import { Payment } from 'src/bridgeramp/pay/api'
import {
  depositItems,
  clientPaymentItem,
  groupOrders,
  mergeHistory,
  p2pItem,
  paymentItem,
  payoutItem,
  payoutView,
  pendingPaymentItem,
} from 'src/fiatExchanges/rampHistory'
import { OrderSummary } from 'src/tucopramp/types'

const withdrawal = { id: 'wd_1', created_at: '2026-12-01T10:00:00Z' } as Withdrawal

const deposit = {
  id: 'dep_1',
  created_at: '2026-11-01T10:00:00Z',
  events: [
    {
      id: 'ev_3',
      type: 'payment_processed',
      amount: { amount: '100.00', asset: 'USDC' },
      created_at: '2026-12-04T11:10:00Z',
    },
    {
      id: 'ev_2',
      type: 'funds_received',
      amount: { amount: '300000.00', asset: 'COP' },
      created_at: '2026-12-04T11:02:00Z',
    },
    {
      id: 'ev_1',
      type: 'refund',
      amount: { amount: '50000.00', asset: 'COP' },
      created_at: '2026-12-02T09:00:00Z',
    },
  ],
} as DepositAccount

describe('rampHistory', () => {
  it('turns a payment to a key into a row that opens its detail', () => {
    const payment = {
      id: 'pay_7',
      status: 'completed',
      destination_amount: { amount: '200000.00', asset: 'COP' },
      source_amount: { amount: '50.00', asset: 'USDC' },
      total_amount: { amount: '50.75', asset: 'USDC' },
      created_at: '2026-12-07T10:00:00Z',
    } as Payment
    expect(paymentItem(payment)).toMatchObject({
      id: 'direct-pay-pay_7',
      kind: 'pay',
      amountCop: '200000.00',
      amountUsd: '50.75',
      tone: 'success',
      labelKey: 'rampOrders.status.paid',
      directRef: { kind: 'pay', paymentId: 'pay_7' },
    })
    expect(paymentItem({ ...payment, status: 'processing' }, true)).not.toHaveProperty('directRef')
    expect(paymentItem({ ...payment, status: 'refunded' }).labelKey).toBe(
      'rampOrders.status.returnedToWallet'
    )
  })

  it('names the key a payment on its way goes to, never "your key"', () => {
    const payment = {
      id: 'pay_8',
      status: 'processing',
      destination_amount: null,
      source_amount: { amount: '50.00', asset: 'USDC' },
      created_at: '2026-12-07T10:00:00Z',
    } as Payment
    expect(paymentItem(payment, false, '****4567')).toMatchObject({
      labelKey: 'rampOrders.status.payingTo',
      labelParams: { key: '****4567' },
    })
    expect(paymentItem(payment).labelKey).toBe('rampOrders.status.payingPayment')
    expect(pendingPaymentItem({ paymentId: 'pay_8', createdAt: 1 }, '****4567')).toMatchObject({
      labelKey: 'rampOrders.status.payingTo',
      labelParams: { key: '****4567' },
    })
    expect(paymentItem({ ...payment, status: 'completed' }, false, '****4567').labelKey).toBe(
      'rampOrders.status.paid'
    )
  })

  it('turns a payment from the backend list into the same row', () => {
    const payment = {
      id: 'pay_7',
      created_at: '2026-12-07T10:00:00Z',
      status: 'completed',
      status_at: '2026-12-07T10:05:00Z',
      amount_usdc: '50.75',
      amount_cop: null,
    }
    expect(clientPaymentItem(payment)).toMatchObject({
      id: 'direct-pay-pay_7',
      kind: 'pay',
      amountCop: null,
      amountUsd: '50.75',
      labelKey: 'rampOrders.status.paid',
      directRef: { kind: 'pay', paymentId: 'pay_7' },
    })
    expect(clientPaymentItem({ ...payment, amount_cop: '200000.00' }).amountCop).toBe('200000.00')
    const noStatusTime = clientPaymentItem({ ...payment, status_at: null })
    expect(noStatusTime.createdAt).toBe('2026-12-07T10:00:00Z')
    expect(noStatusTime.labelKey).toBe('rampOrders.status.paid')
    expect(clientPaymentItem({ ...payment, status: 'awaiting_funds' }, true)).not.toHaveProperty(
      'directRef'
    )
  })

  it('reads the payout statuses the API sends, and the older names', () => {
    expect(payoutView('processing')).toEqual({ tone: 'pending', label: 'paying' })
    expect(payoutView('completed')).toEqual({ tone: 'success', label: 'paid' })
    expect(payoutView('failed')).toEqual({ tone: 'error', label: 'failed' })
    expect(payoutView('refunded')).toEqual({ tone: 'warning', label: 'returnedToWallet' })
    expect(payoutView('canceled')).toEqual({ tone: 'neutral', label: 'canceled' })
    expect(payoutView('payment_processed')).toEqual({ tone: 'success', label: 'paid' })
  })

  it('lets dollar rows open their detail', () => {
    const sale = payoutItem(withdrawal, {
      id: 'po_9',
      status: 'processing',
      amount: null,
      destination_amount: null,
      created_at: '2026-12-06T09:20:00Z',
      updated_at: '2026-12-06T09:24:00Z',
    })
    expect(sale.directRef).toEqual({ kind: 'sell', withdrawalId: 'wd_1', payoutId: 'po_9' })
    expect(depositItems(deposit).map((item) => item.directRef)).toEqual([
      { kind: 'buy', depositId: 'dep_1', eventId: 'ev_2' },
      { kind: 'buy', depositId: 'dep_1', eventId: 'ev_1' },
    ])
  })

  it('gives each deposit row the amount of its own line', () => {
    expect(depositItems(deposit).map((item) => item.amountCop)).toEqual(['300000.00', '50000.00'])
  })

  it('turns a sale payout into a row with the pesos paid', () => {
    const item = payoutItem(withdrawal, {
      id: 'po_1',
      status: 'completed',
      amount: { amount: '100.240000', asset: 'USDC' },
      destination_amount: { amount: '392800.00', asset: 'COP' },
      created_at: '2026-12-06T09:20:00Z',
      updated_at: '2026-12-06T09:24:00Z',
    })
    expect(item).toMatchObject({
      ramp: 'direct',
      kind: 'sell',
      amountCop: '392800.00',
      amountUsd: '100.240000',
      tone: 'success',
      labelKey: 'rampOrders.status.paid',
    })
  })

  it('keeps an unknown payout status as in progress', () => {
    const item = payoutItem(withdrawal, {
      id: 'po_2',
      status: 'something_new',
      amount: null,
      destination_amount: null,
      created_at: '2026-12-06T09:20:00Z',
      updated_at: '2026-12-06T09:20:00Z',
    })
    expect(item).toMatchObject({ tone: 'pending', labelKey: 'rampOrders.status.inProgress' })
  })

  it('lists arrived and refunded deposits, not the intermediate events', () => {
    const items = depositItems(deposit)
    expect(items.map((i) => i.labelKey)).toEqual([
      'rampOrders.status.received',
      'rampOrders.status.returnedToAccount',
    ])
    expect(items[0]).toMatchObject({ kind: 'buy', amountCop: '300000.00' })
  })

  it('merges both ramps newest first', () => {
    const order = {
      id: 'ord-1',
      order_type: 'onramp',
      status: 'AWAITING_PROOF',
      gross_amount_cop: 150000,
      created_at: '2026-12-05T16:12:00Z',
    } as unknown as OrderSummary
    const merged = mergeHistory([p2pItem(order)], depositItems(deposit), [
      pendingPaymentItem({ paymentId: 'pay_1', createdAt: Date.parse('2026-12-05T18:30:00Z') }),
    ])
    expect(merged.map((i) => i.id)).toEqual([
      'direct-pay-pay_1',
      'p2p-ord-1',
      'direct-buy-dep_1-ev_2',
      'direct-buy-dep_1-ev_1',
    ])
    expect(merged[1]).toMatchObject({ ramp: 'p2p', kind: 'buy', p2pOrderId: 'ord-1' })
  })

  it('carries expires_at as payBy only on a buy waiting for its payment', () => {
    const base = {
      id: 'ord-2',
      gross_amount_cop: 150000,
      created_at: '2026-12-23T12:00:00Z',
      expires_at: '2026-12-23T14:00:00Z',
    }
    const item = (o: object) => p2pItem({ ...base, ...o } as unknown as OrderSummary)
    expect(item({ order_type: 'onramp', status: 'AWAITING_PROOF' }).payBy).toBe(
      '2026-12-23T14:00:00Z'
    )
    expect(item({ order_type: 'onramp', status: 'AWAITING_REVIEW' }).payBy).toBeUndefined()
    expect(item({ order_type: 'offramp', status: 'AWAITING_DEPOSIT' }).payBy).toBeUndefined()
  })

  it('shows the dollars of a payment still on its way', () => {
    expect(pendingPaymentItem({ paymentId: 'pay_9', createdAt: 1, usdc: '25.5' })).toMatchObject({
      amountUsd: '25.5',
      amountCop: null,
    })
  })

  it('groups in progress first and cuts each group to five rows until opened', () => {
    const row = (n: number, tone: 'pending' | 'success') => ({
      ...pendingPaymentItem({ paymentId: `${tone}_${n}`, createdAt: n }),
      tone,
    })
    const items = [
      row(1, 'success'),
      row(2, 'pending'),
      ...[3, 4, 5, 6, 7, 8].map((n) => row(n, 'success')),
    ]
    const entries = groupOrders(items)
    expect(entries.map((e) => (e.type === 'item' ? e.item.id : `${e.type}:${e.group}`))).toEqual([
      'header:inProgress',
      'direct-pay-pending_2',
      'header:finished',
      'direct-pay-success_1',
      'direct-pay-success_3',
      'direct-pay-success_4',
      'direct-pay-success_5',
      'direct-pay-success_6',
      'more:finished',
    ])
    expect(groupOrders(items, { finished: true }).filter((e) => e.type === 'item')).toHaveLength(8)
    expect(groupOrders([])).toEqual([])
  })
})
