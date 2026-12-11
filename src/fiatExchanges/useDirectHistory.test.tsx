import { render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Text } from 'react-native'
import { Provider } from 'react-redux'
import { listDeposits, listWithdrawals } from 'src/bridgeramp/api'
import { Payment, getPayment } from 'src/bridgeramp/pay/api'
import { useDirectHistory } from 'src/fiatExchanges/useDirectHistory'
import { clearPaymentCache } from 'src/fiatExchanges/paymentCache'
import { createMockStore } from 'test/utils'

jest.mock('src/bridgeramp/api', () => ({
  ...jest.requireActual('src/bridgeramp/api'),
  listWithdrawals: jest.fn(async () => []),
  listDeposits: jest.fn(async () => []),
}))
jest.mock('src/bridgeramp/pay/api', () => ({
  ...jest.requireActual('src/bridgeramp/pay/api'),
  getPayment: jest.fn(),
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
    expect(rows).toContain('direct-pay-pay_3:rampOrders.status.paying:r')
    expect(rows).not.toContain('pay_2')
    expect(rows.match(/direct-pay-pay_3/g)).toHaveLength(1)
    expect(listWithdrawals).toHaveBeenCalled()
    expect(listDeposits).toHaveBeenCalled()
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
