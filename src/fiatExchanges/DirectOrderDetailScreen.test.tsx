import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { navigate } from 'src/navigator/NavigationService'
import { Provider } from 'react-redux'
import { DepositAccount, Withdrawal, getDeposit, getWithdrawal } from 'src/bridgeramp/api'
import { Payment, getPayDestination, getPayment } from 'src/bridgeramp/pay/api'
import DirectOrderDetailScreen, { pollDelayMs } from 'src/fiatExchanges/DirectOrderDetailScreen'
import { DirectOrderRef } from 'src/fiatExchanges/rampHistory'
import { Screens } from 'src/navigator/Screens'
import { TucopRampError } from 'src/tucopramp/types'
import { clearPaymentCache } from 'src/fiatExchanges/paymentCache'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/bridgeramp/pay/api', () => ({
  ...jest.requireActual('src/bridgeramp/pay/api'),
  getPayment: jest.fn(),
  getPayDestination: jest.fn(),
}))
jest.mock('src/bridgeramp/api', () => ({
  ...jest.requireActual('src/bridgeramp/api'),
  getWithdrawal: jest.fn(),
  getDeposit: jest.fn(),
}))

const withdrawal = {
  id: 'wd_1',
  created_at: '2026-12-01T10:00:00Z',
  payouts: [
    {
      id: 'po_1',
      status: 'completed',
      amount: { amount: '100.240000', asset: 'USDC' },
      destination_amount: { amount: '392800.00', asset: 'COP' },
      created_at: '2026-12-06T09:20:00Z',
      updated_at: '2026-12-06T09:24:00Z',
    },
  ],
} as Withdrawal

const deposit = {
  id: 'dep_1',
  status: 'active',
  created_at: '2026-11-01T10:00:00Z',
  events: [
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

function renderScreen(ref: DirectOrderRef) {
  const store = createMockStore({
    bridgeramp: {
      session: { token: 'tok', expiresAt: Math.floor(Date.now() / 1000) + 3600, partyId: null },
    },
  })
  return render(
    <Provider store={store}>
      <DirectOrderDetailScreen {...getMockStackScreenProps(Screens.DirectOrderDetailScreen, ref)} />
    </Provider>
  )
}

describe('DirectOrderDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    clearPaymentCache()
  })

  it('shows a sale from its payout: dollars sent, pesos paid, status and code', async () => {
    jest.mocked(getWithdrawal).mockResolvedValue(withdrawal)
    const { getByTestId, getByText } = renderScreen({
      kind: 'sell',
      withdrawalId: 'wd_1',
      payoutId: 'po_1',
    })
    await waitFor(() => expect(getByTestId('direct-order-sent')).toBeTruthy())
    expect(jest.mocked(getWithdrawal).mock.calls[0].slice(0, 2)).toEqual(['tok', 'wd_1'])
    expect(getByTestId('direct-order-sent')).toHaveTextContent(/100,24/)
    expect(getByTestId('direct-order-received')).toHaveTextContent(/392\.800/)
    expect(getByTestId('direct-order-id')).toHaveTextContent(/po_1/)
    expect(getByText(/rampOrders\.status\.paid/)).toBeTruthy()
  })

  it('shows a purchase with the amount of its own line', async () => {
    jest.mocked(getDeposit).mockResolvedValue(deposit)
    const { getByTestId, getByText } = renderScreen({
      kind: 'buy',
      depositId: 'dep_1',
      eventId: 'ev_1',
    })
    await waitFor(() => expect(getByTestId('direct-order-amount')).toBeTruthy())
    expect(getByTestId('direct-order-amount')).toHaveTextContent(/50\.000/)
    expect(getByTestId('direct-order-amount')).not.toHaveTextContent(/300,000/)
    expect(getByText(/rampOrders\.status\.returnedToAccount/)).toBeTruthy()
  })

  it('shows a finished payment to a key from GET /payments/{id}', async () => {
    jest.mocked(getPayment).mockResolvedValue({
      id: 'pay_7',
      status: 'completed',
      destination_amount: { amount: '200000.00', asset: 'COP' },
      source_amount: { amount: '50.00', asset: 'USDC' },
      total_amount: { amount: '50.75', asset: 'USDC' },
      created_at: '2026-12-07T10:00:00Z',
      updated_at: '2026-12-07T10:20:00Z',
    } as Payment)
    const { getByTestId, getByText } = renderScreen({ kind: 'pay', paymentId: 'pay_7' })
    await waitFor(() => expect(getByTestId('direct-order-sent')).toBeTruthy())
    expect(jest.mocked(getPayment).mock.calls[0].slice(0, 2)).toEqual(['tok', 'pay_7'])
    expect(getByTestId('direct-order-sent')).toHaveTextContent(/50,75/)
    expect(getByTestId('direct-order-received')).toHaveTextContent(/200\.000/)
    expect(getByText(/rampOrders\.status\.paid/)).toBeTruthy()
  })

  it('shows who a payment went to and names their key while it is on its way', async () => {
    jest.mocked(getPayment).mockResolvedValue({
      id: 'pay_9',
      status: 'processing',
      destination_id: 'dst_1',
      destination_amount: { amount: '200000.00', asset: 'COP' },
      source_amount: { amount: '50.00', asset: 'USDC' },
      created_at: '2026-12-07T10:00:00Z',
      updated_at: '2026-12-07T10:20:00Z',
    } as Payment)
    jest.mocked(getPayDestination).mockResolvedValue({
      id: 'dst_1',
      key_masked: '****4567',
      owner_name: 'Rosa',
      holder: { name: 'ROSA DIAZ' },
    } as any)
    const { getByTestId, getByText } = renderScreen({ kind: 'pay', paymentId: 'pay_9' })
    await waitFor(() => expect(getByTestId('direct-order-payee')).toBeTruthy())
    expect(jest.mocked(getPayDestination).mock.calls[0].slice(0, 2)).toEqual(['tok', 'dst_1'])
    expect(getByTestId('direct-order-payee')).toHaveTextContent(/ROSA DIAZ/)
    expect(getByTestId('direct-order-payee-key')).toHaveTextContent(/\*\*\*\*4567/)
    expect(getByText(/rampOrders\.status\.payingTo.*4567/)).toBeTruthy()
  })

  it('still shows a payment when its recipient cannot be read', async () => {
    jest.mocked(getPayment).mockResolvedValue({
      id: 'pay_10',
      status: 'processing',
      destination_id: 'dst_2',
      destination_amount: { amount: '200000.00', asset: 'COP' },
      source_amount: { amount: '50.00', asset: 'USDC' },
      created_at: '2026-12-07T10:00:00Z',
      updated_at: '2026-12-07T10:20:00Z',
    } as Payment)
    jest.mocked(getPayDestination).mockRejectedValue(new Error('network'))
    const { getByTestId, getByText, queryByTestId } = renderScreen({
      kind: 'pay',
      paymentId: 'pay_10',
    })
    await waitFor(() => expect(getByTestId('direct-order-sent')).toBeTruthy())
    expect(queryByTestId('direct-order-payee')).toBeNull()
    expect(getByText(/rampOrders\.status\.payingPayment/)).toBeTruthy()
  })

  it('polls every 15 s and backs off to 30 and 60 s after failed reads', () => {
    expect([0, 1, 2, 3, 10].map(pollDelayMs)).toEqual([15000, 30000, 60000, 60000, 60000])
  })

  it('backs off the poll of a pending payout when reads fail', async () => {
    jest.useFakeTimers()
    try {
      const pending = {
        ...withdrawal,
        payouts: [{ ...withdrawal.payouts![0], status: 'processing' }],
      }
      jest.mocked(getWithdrawal).mockResolvedValueOnce(pending)
      jest.mocked(getWithdrawal).mockRejectedValue(new Error('network'))
      const { getByTestId } = renderScreen({ kind: 'sell', withdrawalId: 'wd_1', payoutId: 'po_1' })
      await waitFor(() => expect(getByTestId('direct-order-sent')).toBeTruthy())
      await act(async () => {
        jest.advanceTimersByTime(15000)
      })
      expect(getWithdrawal).toHaveBeenCalledTimes(2)
      // One failure: the next read waits 30 s, not 15 s.
      await act(async () => {
        jest.advanceTimersByTime(15000)
      })
      expect(getWithdrawal).toHaveBeenCalledTimes(2)
      await act(async () => {
        jest.advanceTimersByTime(15000)
      })
      expect(getWithdrawal).toHaveBeenCalledTimes(3)
      // The data already read stays on screen.
      expect(getByTestId('direct-order-sent')).toBeTruthy()
    } finally {
      jest.useRealTimers()
    }
  })

  it('says when the order is not there anymore', async () => {
    jest.mocked(getDeposit).mockResolvedValue({ ...deposit, events: [] })
    const { getByTestId } = renderScreen({ kind: 'buy', depositId: 'dep_1', eventId: 'ev_9' })
    await waitFor(() =>
      expect(getByTestId('direct-order-error')).toHaveTextContent(/rampOrders\.detail\.notFound/)
    )
  })

  it('treats a 404 as not found and other failures as retryable errors', async () => {
    jest
      .mocked(getWithdrawal)
      .mockRejectedValueOnce(
        new TucopRampError({ httpStatus: 404, code: 'not_found' } as ConstructorParameters<
          typeof TucopRampError
        >[0])
      )
    const notFound = renderScreen({ kind: 'sell', withdrawalId: 'wd_1', payoutId: 'po_1' })
    await waitFor(() =>
      expect(notFound.getByTestId('direct-order-error')).toHaveTextContent(
        /rampOrders\.detail\.notFound/
      )
    )

    jest.mocked(getWithdrawal).mockRejectedValueOnce(new Error('network'))
    jest.mocked(getWithdrawal).mockResolvedValueOnce(withdrawal)
    const failed = renderScreen({ kind: 'sell', withdrawalId: 'wd_1', payoutId: 'po_1' })
    await waitFor(() =>
      expect(failed.getByTestId('direct-order-error')).toHaveTextContent(
        /rampOrders\.detail\.error/
      )
    )
    fireEvent.press(failed.getByTestId('direct-order-retry'))
    await waitFor(() => expect(failed.getByTestId('direct-order-sent')).toBeTruthy())
  })

  it('opens support with the operation id', async () => {
    jest.mocked(getWithdrawal).mockResolvedValue(withdrawal)
    const { getByTestId } = renderScreen({ kind: 'sell', withdrawalId: 'wd_1', payoutId: 'po_1' })
    await waitFor(() => expect(getByTestId('direct-order-help')).toBeTruthy())
    fireEvent.press(getByTestId('direct-order-help'))
    expect(navigate).toHaveBeenCalledWith(Screens.SupportContact, { order: { id: 'po_1' } })
  })
})
