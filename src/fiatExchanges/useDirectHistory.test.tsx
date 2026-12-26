import { render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Text } from 'react-native'
import { Provider } from 'react-redux'
import { listDeposits, listWithdrawals } from 'src/bridgeramp/api'
import { Payment, getPayment, listClientPayments } from 'src/bridgeramp/pay/api'
import { useDirectHistory } from 'src/fiatExchanges/useDirectHistory'
import { clearPaymentCache, getPaymentOnce } from 'src/fiatExchanges/paymentCache'
import { createMockStore } from 'test/utils'

jest.mock('src/bridgeramp/api', () => ({
  ...jest.requireActual('src/bridgeramp/api'),
  listWithdrawals: jest.fn(async () => []),
  listDeposits: jest.fn(async () => []),
}))
jest.mock('src/bridgeramp/pay/api', () => ({
  ...jest.requireActual('src/bridgeramp/pay/api'),
  getPayment: jest.fn(),
  listClientPayments: jest.fn(async () => ({ items: [], next_cursor: null })),
}))

const WALLET = '0xabc0000000000000000000000000000000000001'
const OTHER = '0xdef0000000000000000000000000000000000002'

function payment(id: string, status: string): Payment {
  return {
    id,
    status,
    destination_amount: { amount: '100000.00', asset: 'COP' },
    source_amount: { amount: '25.00', asset: 'USDC' },
    created_at: '2026-12-07T10:00:00Z',
  } as Payment
}

function Probe() {
  const history = useDirectHistory(true)
  return (
    <Text testID="rows">
      {history.status}|
      {history.items
        .map((item) => `${item.id}:${item.labelKey}:${item.directRef ? 'd' : 'r'}`)
        .join(',')}
    </Text>
  )
}

function renderWith(pendingId: string | null) {
  const store = createMockStore({
    web3: { account: WALLET },
    bridgeramp: {
      session: { token: 'tok', expiresAt: Math.floor(Date.now() / 1000) + 3600, partyId: null },
      pendingPayment: pendingId ? { paymentId: pendingId, txHash: null, createdAt: 3 } : null,
      payments: [
        { paymentId: 'pay_3', walletAddress: WALLET, createdAt: 3 },
        { paymentId: 'pay_2', walletAddress: OTHER, createdAt: 2 },
        { paymentId: 'pay_1', walletAddress: WALLET, createdAt: 1 },
      ],
    },
  })
  return render(
    <Provider store={store}>
      <Probe />
    </Provider>
  )
}

describe('useDirectHistory payments', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    clearPaymentCache()
    jest.mocked(listClientPayments).mockResolvedValue({ items: [], next_cursor: null })
  })

  it('reads the payments this wallet funded and lists the finished ones', async () => {
    jest
      .mocked(getPayment)
      .mockImplementation(async (_token, id) =>
        id === 'pay_3' ? payment('pay_3', 'processing') : payment('pay_1', 'completed')
      )
    const { getByTestId } = renderWith('pay_3')
    await waitFor(() => expect(getByTestId('rows')).toHaveTextContent(/^loaded\|/))
    expect(jest.mocked(getPayment).mock.calls.map((call) => call[1])).toEqual(['pay_3', 'pay_1'])
    const rows = getByTestId('rows').props.children.join('')
    expect(rows).toContain('direct-pay-pay_1:rampOrders.status.paid:d')
    // The payment the pay screen still tracks resumes that screen.
    expect(rows).toContain('direct-pay-pay_3:rampOrders.status.payingPayment:r')
    expect(rows).not.toContain('pay_2')
    expect(rows.match(/direct-pay-pay_3/g)).toHaveLength(1)
    expect(listWithdrawals).toHaveBeenCalled()
    expect(listDeposits).toHaveBeenCalled()
  })

  it('shows the backend list, reads only the recorded payments it lacks', async () => {
    jest.mocked(listClientPayments).mockResolvedValue({
      items: [
        {
          id: 'pay_1',
          created_at: '2026-12-07T10:00:00Z',
          status: 'refunded',
          status_at: '2026-12-07T11:00:00Z',
          amount_usdc: '25.00',
          amount_cop: '100000.00',
        },
        {
          id: 'pay_9',
          created_at: '2026-12-06T10:00:00Z',
          status: 'completed',
          status_at: '2026-12-06T10:05:00Z',
          amount_usdc: '10.00',
          amount_cop: null,
        },
      ],
      next_cursor: null,
    })
    jest.mocked(getPayment).mockImplementation(async (_token, id) => payment(id, 'completed'))
    const { getByTestId } = renderWith(null)
    await waitFor(() => expect(getByTestId('rows')).toHaveTextContent(/^loaded\|/))
    expect(listClientPayments).toHaveBeenCalledWith('tok', { limit: 20 })
    // pay_1 is in the backend list: its row wins and it is not read again.
    expect(jest.mocked(getPayment).mock.calls.map((call) => call[1])).toEqual(['pay_3'])
    const rows = getByTestId('rows').props.children.join('')
    expect(rows).toContain('direct-pay-pay_1:rampOrders.status.returnedToWallet:d')
    // A payment made from another phone or wallet of the client.
    expect(rows).toContain('direct-pay-pay_9:rampOrders.status.paid:d')
    expect(rows).toContain('direct-pay-pay_3:rampOrders.status.paid:d')
    expect(rows.match(/direct-pay-pay_1/g)).toHaveLength(1)
  })

  it('falls back to the recorded payments when the backend list fails', async () => {
    jest.mocked(listClientPayments).mockRejectedValue(new Error('not found'))
    jest.mocked(getPayment).mockImplementation(async (_token, id) => payment(id, 'completed'))
    const { getByTestId } = renderWith(null)
    await waitFor(() => expect(getByTestId('rows')).toHaveTextContent(/^loaded\|/))
    expect(jest.mocked(getPayment).mock.calls.map((call) => call[1])).toEqual(['pay_3', 'pay_1'])
    const rows = getByTestId('rows').props.children.join('')
    expect(rows).toContain('direct-pay-pay_1:rampOrders.status.paid:d')
    expect(rows).toContain('direct-pay-pay_3:rampOrders.status.paid:d')
  })

  it('leaves out a payment that cannot be read instead of failing the list', async () => {
    jest.mocked(getPayment).mockImplementation(async (_token, id) => {
      if (id === 'pay_3') throw new Error('gone')
      return payment('pay_1', 'refunded')
    })
    const { getByTestId } = renderWith(null)
    await waitFor(() => expect(getByTestId('rows')).toHaveTextContent(/^loaded\|/))
    const rows = getByTestId('rows').props.children.join('')
    expect(rows).toContain('direct-pay-pay_1:rampOrders.status.returnedToWallet:d')
    expect(rows).not.toContain('pay_3')
  })
})

function LockedProbe() {
  const history = useDirectHistory(true, false)
  return (
    <Text testID="rows">
      {history.status}|{history.items.map((item) => item.id).join(',')}
    </Text>
  )
}

describe('useDirectHistory without the PIN', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    clearPaymentCache()
  })

  it('opens no session, lists nothing upstream and shows what this phone has', async () => {
    jest.mocked(getPayment).mockResolvedValue(payment('pay_1', 'completed'))
    await getPaymentOnce('earlier-token', 'pay_1')
    jest.mocked(getPayment).mockClear()

    const store = createMockStore({
      web3: { account: WALLET },
      bridgeramp: {
        session: null,
        pendingPayment: { paymentId: 'pay_3', txHash: null, createdAt: 3 },
        payments: [
          { paymentId: 'pay_3', walletAddress: WALLET, createdAt: 3 },
          { paymentId: 'pay_1', walletAddress: WALLET, createdAt: 1 },
        ],
      },
    })
    const { getByTestId } = render(
      <Provider store={store}>
        <LockedProbe />
      </Provider>
    )

    const rows = getByTestId('rows').props.children.join('')
    expect(rows).toMatch(/^locked\|/)
    expect(rows).toContain('direct-pay-pay_3')
    expect(rows).toContain('direct-pay-pay_1')
    expect(store.getActions()).toEqual([])
    expect(getPayment).not.toHaveBeenCalled()
    expect(listWithdrawals).not.toHaveBeenCalled()
    expect(listClientPayments).not.toHaveBeenCalled()
  })
})
