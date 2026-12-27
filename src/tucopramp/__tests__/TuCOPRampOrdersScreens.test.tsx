import Clipboard from '@react-native-clipboard/clipboard'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Linking } from 'react-native'
import { Provider } from 'react-redux'
import { useDirectHistory } from 'src/fiatExchanges/useDirectHistory'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { cancelOrder, getOrder, getProofFile, listOrders } from 'src/tucopramp/api'
import TuCOPRampOrderDetailScreen from 'src/tucopramp/TuCOPRampOrderDetailScreen'
import TuCOPRampOrdersScreen, {
  matchesOrderFilter,
  orderFilters,
} from 'src/tucopramp/TuCOPRampOrdersScreen'
import { P2POrderDetail } from 'src/tucopramp/orderStatus'
import { TucopRampError } from 'src/tucopramp/types'
import { unlockWallet } from 'src/tucopramp/unlock'
import { formatHourMinute } from 'src/utils/time'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockNavigation } from 'test/values'

jest.mock('src/tucopramp/api', () => ({
  ...jest.requireActual('src/tucopramp/api'),
  listOrders: jest.fn(),
  getOrder: jest.fn(),
  cancelOrder: jest.fn(),
  getProofFile: jest.fn(),
}))
jest.mock('src/web3/contracts', () => ({ getKeychainAccounts: jest.fn(async () => ({})) }))
jest.mock('uuid', () => ({ v4: () => 'uuid-1' }))
jest.mock('src/fiatExchanges/useDirectHistory', () => ({
  useDirectHistory: jest.fn(() => ({ items: [], status: 'off', refresh: jest.fn() })),
}))
jest.mock('src/tucopramp/unlock', () => ({ unlockWallet: jest.fn(async () => true) }))

const USER = '0x8f51dc0791cdddce08052fff939eb7cf0c17856'

const summary = {
  id: 'ord-1',
  order_type: 'offramp' as const,
  status: 'PROCESSING',
  auth_mode: 'wallet' as const,
  external_reference: null,
  gross_amount_cop: 150_000,
  gross_amount_copm: 150_000,
  created_at: '2026-12-01T15:00:00Z',
  expires_at: '2026-12-02T15:00:00Z',
}

function detail(overrides: Partial<P2POrderDetail> = {}): P2POrderDetail {
  return {
    id: 'ord-1',
    order_type: 'offramp',
    status: 'COMPLETED',
    auth_mode: 'wallet' as const,
    external_reference: null,
    outgoing_tx_hash: null,
    refund_tx_hash: null,
    deposit_address: null,
    deposit_confirmed_via: null,
    incoming_tx_from_address: null,
    refund_address: null,
    refund_to_sender: null,
    refunded_at: null,
    rejected_reason: null,
    gross_amount_cop: 150_000,
    gross_amount_copm: 150_000,
    fee_percent: 0,
    fee_amount_cop: 0,
    fee_absorbed_by: 'tucop',
    net_amount_to_user_cop: 150_000,
    payout: { method: 'bre_b_key', bre_b_key: '3001234567' },
    proofs_available: ['operator_outgoing'],
    created_at: '2026-12-01T15:00:00Z',
    updated_at: '2026-12-01T16:00:00Z',
    expires_at: '2026-12-02T15:00:00Z',
    incoming_tx_hash: '0xabc',
    ...overrides,
  }
}

function withStore(node: React.ReactElement) {
  return <Provider store={createMockStore({ web3: { account: USER } })}>{node}</Provider>
}

function mockDirect(status: string, items: unknown[] = []) {
  jest
    .mocked(useDirectHistory)
    .mockImplementation(() => ({ items, status, refresh: jest.fn() }) as never)
}

describe('TuCOPRampOrdersScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockDirect('off')
  })

  it('keeps payments to keys under Pagos, apart from Ventas', () => {
    expect(matchesOrderFilter('pay', 'pay')).toBe(true)
    expect(matchesOrderFilter('sell', 'pay')).toBe(false)
    expect(matchesOrderFilter('sell', 'sell')).toBe(true)
    expect(matchesOrderFilter('buy', 'pay')).toBe(false)
    expect(matchesOrderFilter('all', 'pay')).toBe(true)
  })

  it('shows the Pagos chip only when payments can show', () => {
    expect(orderFilters(true)).toContain('pay')
    expect(orderFilters(false)).not.toContain('pay')
  })

  it('with the services off, reads the history only for someone who used them', () => {
    const renderOrders = (payments: { paymentId: string }[]) =>
      render(
        <Provider
          store={createMockStore({
            web3: { account: USER },
            bridgeramp: {
              payments: payments.map((p) => ({ ...p, walletAddress: USER, createdAt: 1 })),
            },
          })}
        >
          <TuCOPRampOrdersScreen {...getMockStackScreenProps(Screens.TuCOPRampOrdersScreen)} />
        </Provider>
      )
    renderOrders([]).unmount()
    expect(jest.mocked(useDirectHistory).mock.calls.every(([enabled]) => !enabled)).toBe(true)
    jest.mocked(useDirectHistory).mockClear()
    renderOrders([{ paymentId: 'pay_1' }])
    expect(jest.mocked(useDirectHistory).mock.calls[0][0]).toBe(true)
  })

  it('lists the orders and opens one', async () => {
    jest.mocked(listOrders).mockResolvedValue({ orders: [summary], next_cursor: null })
    const { getByTestId, getByText } = render(
      withStore(
        <TuCOPRampOrdersScreen {...getMockStackScreenProps(Screens.TuCOPRampOrdersScreen)} />
      )
    )
    await waitFor(() => expect(getByTestId('p2p-order-ord-1')).toBeTruthy())
    expect(getByText('p2pOrders.status.offramp.PROCESSING, {"status":"PROCESSING"}')).toBeTruthy()
    // The service goes on the date line, so the title is never cut at 320 pt.
    expect(getByTestId(/^ramp-order-tag-/)).toHaveTextContent(/^rampOrders\.kind\.\w+$/)
    expect(getByTestId(/^ramp-order-service-/)).toHaveTextContent(/^rampOrders\.rowMeta/)

    fireEvent.press(getByTestId('p2p-order-ord-1'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOrderDetailScreen, { orderId: 'ord-1' })
  }, 20000)

  it('reads the list again when the user comes back, so a reopened order shows its new status', async () => {
    jest
      .mocked(listOrders)
      .mockResolvedValueOnce({ orders: [{ ...summary, status: 'COMPLETED' }], next_cursor: null })
      .mockResolvedValueOnce({ orders: [{ ...summary, status: 'PROCESSING' }], next_cursor: null })
    const { findByText } = render(
      withStore(
        <TuCOPRampOrdersScreen {...getMockStackScreenProps(Screens.TuCOPRampOrdersScreen)} />
      )
    )
    expect(
      await findByText('p2pOrders.status.offramp.COMPLETED, {"status":"COMPLETED"}')
    ).toBeTruthy()
    const onFocus = jest
      .mocked(mockNavigation.addListener)
      .mock.calls.find(([event]) => event === 'focus')?.[1] as () => void
    expect(onFocus).toBeDefined()
    await act(async () => onFocus())
    expect(
      await findByText('p2pOrders.status.offramp.PROCESSING, {"status":"PROCESSING"}')
    ).toBeTruthy()
    expect(listOrders).toHaveBeenCalledTimes(2)
  }, 20000)

  it('shows the pay-by time only on a buy still waiting for its payment', async () => {
    const expiresMs = Date.now() + 2 * 60 * 60 * 1000
    const buy = {
      ...summary,
      id: 'ord-buy',
      order_type: 'onramp' as const,
      status: 'AWAITING_PROOF',
      expires_at: new Date(expiresMs).toISOString(),
    }
    const doneBuy = { ...buy, id: 'ord-done', status: 'COMPLETED' }
    jest
      .mocked(listOrders)
      .mockResolvedValue({ orders: [buy, doneBuy, summary], next_cursor: null })
    const { findByTestId, queryByTestId } = render(
      withStore(
        <TuCOPRampOrdersScreen {...getMockStackScreenProps(Screens.TuCOPRampOrdersScreen)} />
      )
    )
    const payBy = await findByTestId('p2p-order-pay-by-ord-buy')
    const time = formatHourMinute(expiresMs, { language: 'en' } as never)
    expect(payBy).toHaveTextContent(time)
    expect(payBy).toHaveTextContent(/p2pOrders\.payBy/)
    expect(queryByTestId('p2p-order-pay-by-ord-done')).toBeNull()
    expect(queryByTestId('p2p-order-pay-by-ord-1')).toBeNull()
  })

  it('shows the empty state', async () => {
    jest.mocked(listOrders).mockResolvedValue({ orders: [], next_cursor: null })
    const { findByTestId } = render(
      withStore(
        <TuCOPRampOrdersScreen {...getMockStackScreenProps(Screens.TuCOPRampOrdersScreen)} />
      )
    )
    expect(await findByTestId('p2p-orders-empty')).toBeTruthy()
  })

  it('warns instead of saying there are none when P2P TuCOP fails and Rampa Externa is empty', async () => {
    mockDirect('loaded')
    jest.mocked(listOrders).mockRejectedValue(
      new TucopRampError({
        httpStatus: 500,
        code: 'internal',
        message: '',
        envelope: { code: 'internal' },
      })
    )
    const { findByTestId, queryByTestId } = render(
      withStore(
        <TuCOPRampOrdersScreen {...getMockStackScreenProps(Screens.TuCOPRampOrdersScreen)} />
      )
    )
    expect(await findByTestId('ramp-orders-partial-error')).toHaveTextContent(
      'rampOrders.partialError.p2p'
    )
    expect(queryByTestId('p2p-orders-empty')).toBeNull()
  })

  it('warns instead of saying there are none when Rampa Externa fails', async () => {
    mockDirect('error')
    jest.mocked(listOrders).mockResolvedValue({ orders: [], next_cursor: null })
    const { findByTestId, queryByTestId } = render(
      withStore(
        <TuCOPRampOrdersScreen {...getMockStackScreenProps(Screens.TuCOPRampOrdersScreen)} />
      )
    )
    expect(await findByTestId('ramp-orders-partial-error')).toHaveTextContent(
      'rampOrders.partialError.direct'
    )
    expect(queryByTestId('p2p-orders-empty')).toBeNull()
  })

  it('with a filter on, says there are none of that type', async () => {
    jest.mocked(listOrders).mockResolvedValue({ orders: [summary], next_cursor: null })
    const { findByTestId, getByText, getByTestId, queryByTestId } = render(
      withStore(
        <TuCOPRampOrdersScreen {...getMockStackScreenProps(Screens.TuCOPRampOrdersScreen)} />
      )
    )
    expect(await findByTestId('p2p-order-ord-1')).toBeTruthy()
    fireEvent.press(getByText('rampOrders.filters.buy'))
    expect(getByTestId('p2p-orders-empty-filtered')).toHaveTextContent(
      'rampOrders.emptyFiltered.buy'
    )
    expect(queryByTestId('p2p-orders-empty')).toBeNull()
  })

  it('asks for the PIN instead of failing when it is cancelled, then loads', async () => {
    jest.mocked(unlockWallet).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    jest.mocked(listOrders).mockResolvedValue({ orders: [summary], next_cursor: null })
    const { findByTestId, getByTestId, queryByTestId } = render(
      withStore(
        <TuCOPRampOrdersScreen {...getMockStackScreenProps(Screens.TuCOPRampOrdersScreen)} />
      )
    )

    expect(await findByTestId('ramp-orders-pin-cancelled')).toHaveTextContent(
      'rampOrders.pinCancelledList.title'
    )
    expect(unlockWallet).toHaveBeenCalledWith(USER, 'rampProviders.pinReason.orders')
    expect(queryByTestId('p2p-orders-error')).toBeNull()
    expect(queryByTestId('p2p-orders-empty')).toBeNull()
    expect(listOrders).not.toHaveBeenCalled()

    fireEvent.press(getByTestId('ramp-orders-pin-cancelled/EnterPin'))
    expect(await findByTestId('p2p-order-ord-1')).toBeTruthy()
    expect(unlockWallet).toHaveBeenCalledTimes(2)
    expect(queryByTestId('ramp-orders-pin-cancelled')).toBeNull()
  })

  it('shows the error and retries', async () => {
    jest
      .mocked(listOrders)
      .mockRejectedValueOnce(
        new TucopRampError({
          httpStatus: 401,
          code: 'signature_invalid',
          message: '',
          envelope: { code: 'signature_invalid' },
        })
      )
      .mockResolvedValueOnce({ orders: [summary], next_cursor: null })
    const { findByTestId, getByTestId } = render(
      withStore(
        <TuCOPRampOrdersScreen {...getMockStackScreenProps(Screens.TuCOPRampOrdersScreen)} />
      )
    )
    expect(await findByTestId('p2p-orders-error')).toHaveTextContent(
      'tucopramp.errors.signature_invalid'
    )
    fireEvent.press(getByTestId('p2p-orders-retry'))
    expect(await findByTestId('p2p-order-ord-1')).toBeTruthy()
  })
})

describe('TuCOPRampOrderDetailScreen', () => {
  beforeEach(() => jest.clearAllMocks())

  function renderDetail() {
    return render(
      withStore(
        <TuCOPRampOrderDetailScreen
          {...getMockStackScreenProps(Screens.TuCOPRampOrderDetailScreen, { orderId: 'ord-1' })}
        />
      )
    )
  }

  it('shows a fee TuCOP pays as zero for the person in the full detail', async () => {
    jest.mocked(getOrder).mockResolvedValue(
      detail({
        order_type: 'onramp',
        status: 'COMPLETED',
        gross_amount_cop: 500_000,
        gross_amount_copm: 500_000,
        fee_percent: 2,
        fee_amount_cop: 10_000,
        fee_absorbed_by: 'tucop',
        net_amount_to_user_cop: 500_000,
      })
    )
    const { findByTestId, getByTestId } = renderDetail()
    fireEvent.press(await findByTestId('p2p-order-show-detail'))
    const fee = getByTestId('p2p-order-fee')
    expect(fee).toHaveTextContent(/rampCommon\.feeForYou/)
    expect(fee).toHaveTextContent(/rampCommon\.feeTucopPays.*10.000/)
  })

  it("shows the fee as the person's own when they pay it", async () => {
    jest.mocked(getOrder).mockResolvedValue(
      detail({
        order_type: 'offramp',
        status: 'COMPLETED',
        fee_percent: 2,
        fee_amount_cop: 3_000,
        fee_absorbed_by: 'user',
        net_amount_to_user_cop: 147_000,
      })
    )
    const { findByTestId, getByTestId } = renderDetail()
    fireEvent.press(await findByTestId('p2p-order-show-detail'))
    const fee = getByTestId('p2p-order-fee')
    expect(fee).toHaveTextContent(/rampCommon\.feeForYou.*3.000/)
    expect(fee).not.toHaveTextContent(/rampCommon\.feeTucopPays/)
  })

  it('offers a late receipt on a buy expired less than 7 days ago', async () => {
    const expiredAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    jest.mocked(getOrder).mockResolvedValue(
      detail({
        order_type: 'onramp',
        status: 'EXPIRED',
        expires_at: expiredAt,
        proofs_available: [],
      })
    )
    const { findByTestId } = renderDetail()
    fireEvent.press(await findByTestId('p2p-order-late-proof'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOnrampFlow, {
      lateProofOrderId: 'ord-1',
    })
  })

  it('offers no late receipt once the 7 days are over, nor on a sale', async () => {
    const longAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()
    jest.mocked(getOrder).mockResolvedValueOnce(
      detail({
        order_type: 'onramp',
        status: 'EXPIRED',
        expires_at: longAgo,
        proofs_available: [],
      })
    )
    const first = renderDetail()
    expect(await first.findByTestId('p2p-order-status-EXPIRED')).toBeTruthy()
    expect(first.queryByTestId('p2p-order-late-proof')).toBeNull()
    first.unmount()

    jest
      .mocked(getOrder)
      .mockResolvedValueOnce(
        detail({ status: 'EXPIRED', expires_at: new Date().toISOString(), proofs_available: [] })
      )
    const second = renderDetail()
    expect(await second.findByTestId('p2p-order-status-EXPIRED')).toBeTruthy()
    expect(second.queryByTestId('p2p-order-late-proof')).toBeNull()
  })

  it('keeps refreshing an expired buy only while it takes a late receipt', async () => {
    const intervalSpy = jest.spyOn(global, 'setInterval')
    const clearSpy = jest.spyOn(global, 'clearInterval')
    try {
      jest.mocked(getOrder).mockResolvedValueOnce(
        detail({
          order_type: 'onramp',
          status: 'EXPIRED',
          expires_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
          proofs_available: [],
        })
      )
      const recent = renderDetail()
      expect(await recent.findByTestId('p2p-order-status-EXPIRED')).toBeTruthy()
      expect(intervalSpy).toHaveBeenCalledWith(expect.any(Function), 15_000)
      expect(clearSpy).not.toHaveBeenCalled()
      recent.unmount()

      clearSpy.mockClear()
      jest.mocked(getOrder).mockResolvedValueOnce(
        detail({
          order_type: 'onramp',
          status: 'EXPIRED',
          expires_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
          proofs_available: [],
        })
      )
      const old = renderDetail()
      expect(await old.findByTestId('p2p-order-status-EXPIRED')).toBeTruthy()
      await waitFor(() => expect(clearSpy).toHaveBeenCalledTimes(1))
    } finally {
      intervalSpy.mockRestore()
      clearSpy.mockRestore()
    }
  })

  it('shows the payout receipt inside the app, never through a link', async () => {
    jest.mocked(getOrder).mockResolvedValue(detail())
    jest.mocked(getProofFile).mockResolvedValue({ contentType: 'image/jpeg', base64: 'AAAA' })
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
    const { findByTestId, queryByTestId } = renderDetail()

    // The short view keeps the status and the amount; the rest is behind "Ver detalle".
    expect(queryByTestId('p2p-order-receipt')).toBeNull()
    fireEvent.press(await findByTestId('p2p-order-show-detail'))
    fireEvent.press(await findByTestId('p2p-order-receipt'))
    const image = await findByTestId('ProofViewer/Image')
    expect(image.props.source).toEqual({ uri: 'data:image/jpeg;base64,AAAA' })
    expect(jest.mocked(getProofFile).mock.calls[0][1]).toBe('ord-1')
    expect(jest.mocked(getProofFile).mock.calls[0][2]).toBe('operator_outgoing')
    expect(openURL).not.toHaveBeenCalled()
    expect(queryByTestId('p2p-order-cancel')).toBeNull()

    fireEvent.press(await findByTestId('ProofViewer/Close'))
    await waitFor(() => expect(queryByTestId('ProofViewer/Image')).toBeNull())
  })

  it('shows a dash for a missing amount and keeps a real 0', async () => {
    jest
      .mocked(getOrder)
      .mockResolvedValue(detail({ net_amount_to_user_cop: null as unknown as number }))
    const missing = renderDetail()
    const missingRow = await missing.findByTestId('p2p-order-net-short')
    expect(missingRow).toHaveTextContent('-')
    expect(missingRow).not.toHaveTextContent('NaN')
    expect(missingRow).not.toHaveTextContent('bridgeramp.units')
    missing.unmount()

    jest.mocked(getOrder).mockResolvedValue(detail({ net_amount_to_user_cop: 0 }))
    const zero = renderDetail()
    expect(await zero.findByTestId('p2p-order-net-short')).toHaveTextContent(
      'bridgeramp.units.pesos, {"amount":"0"}'
    )
  })

  it('shows why a refund is owed', async () => {
    jest.mocked(getOrder).mockResolvedValue(
      detail({
        status: 'REFUND_OWED',
        rejected_reason: 'La llave no existe',
        proofs_available: [],
      })
    )
    const { findByTestId } = renderDetail()
    expect(await findByTestId('p2p-order-status-REFUND_OWED')).toBeTruthy()
    expect(await findByTestId('p2p-order-rejected-reason')).toHaveTextContent(
      'p2pOrders.rejectedReason, {"reason":"La llave no existe"}'
    )
  })

  it('opens the buy screen to upload a new receipt after a rejection, without cancel', async () => {
    jest.mocked(getOrder).mockResolvedValue(
      detail({
        order_type: 'onramp',
        status: 'AWAITING_PROOF',
        rejected_reason: 'Ilegible',
        proofs_available: [],
      })
    )
    const { findByTestId, queryByTestId, getByText } = renderDetail()
    const upload = await findByTestId('p2p-order-upload-proof')
    expect(upload).toHaveTextContent('p2pOrders.uploadNewProofCta')
    expect(getByText(/p2pOrders\.body\.onramp\.PROOF_REJECTED/)).toBeTruthy()
    expect(queryByTestId('p2p-order-cancel')).toBeNull()
    fireEvent.press(upload)
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOnrampFlow, { orderId: 'ord-1' })
  })

  it('offers to pay and upload on a buy still waiting for its receipt', async () => {
    jest
      .mocked(getOrder)
      .mockResolvedValue(
        detail({ order_type: 'onramp', status: 'AWAITING_PROOF', proofs_available: [] })
      )
    const { findByTestId } = renderDetail()
    expect(await findByTestId('p2p-order-upload-proof')).toHaveTextContent(
      'p2pOrders.continuePayCta'
    )
  })

  it('stops promising the 7 days once they are over', async () => {
    const longAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()
    jest.mocked(getOrder).mockResolvedValue(
      detail({
        order_type: 'onramp',
        status: 'EXPIRED',
        expires_at: longAgo,
        proofs_available: [],
      })
    )
    const { findByText, queryByText } = renderDetail()
    expect(await findByText(/p2pOrders\.body\.onramp\.EXPIRED_CLOSED/)).toBeTruthy()
    expect(queryByText(/p2pOrders\.body\.onramp\.EXPIRED,/)).toBeNull()
  })

  it('cancels an on-ramp still waiting for its receipt', async () => {
    jest
      .mocked(getOrder)
      .mockResolvedValue(
        detail({ order_type: 'onramp', status: 'AWAITING_PROOF', proofs_available: [] })
      )
    jest
      .mocked(cancelOrder)
      .mockResolvedValue({ id: 'ord-1', status: 'CANCELLED', cancelled_at: '' })
    const { findByTestId } = renderDetail()

    fireEvent.press(await findByTestId('p2p-order-cancel'))
    expect(cancelOrder).not.toHaveBeenCalled()
    fireEvent.press(await findByTestId('p2p-order-cancel-confirm/PrimaryAction'))
    await waitFor(() => expect(cancelOrder).toHaveBeenCalled())
    expect(jest.mocked(cancelOrder).mock.calls[0][1]).toBe('ord-1')
    expect(jest.mocked(cancelOrder).mock.calls[0][2]).toBe('uuid-1')
    await waitFor(() => expect(getOrder).toHaveBeenCalledTimes(2))
  })

  it('asks for the PIN before reading the order', async () => {
    jest.mocked(unlockWallet).mockResolvedValueOnce(false)
    const { findByTestId } = renderDetail()
    expect(await findByTestId('p2p-order-pin-cancelled')).toBeTruthy()
    expect(jest.mocked(unlockWallet).mock.calls[0][1]).toBe('rampProviders.pinReason.order')
    expect(getOrder).not.toHaveBeenCalled()
  })

  it('drops the upload promise from an expired buy once the 7 days are over', async () => {
    const longAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()
    jest.mocked(getOrder).mockResolvedValue(
      detail({
        order_type: 'onramp',
        status: 'EXPIRED',
        expires_at: longAgo,
        proofs_available: [],
      })
    )
    const { findByTestId } = renderDetail()
    expect(await findByTestId('p2p-order-status-EXPIRED')).toHaveTextContent(
      /p2pOrders\.body\.onramp\.EXPIRED_CLOSED/
    )
  })

  it('shows the bank name instead of its code', async () => {
    jest.mocked(getOrder).mockResolvedValue(
      detail({
        payout: { method: 'bank_account', bank_code: '1007', bank_account_number_last_4: '4321' },
      } as Partial<P2POrderDetail>)
    )
    const { findByText, findByTestId } = render(
      <Provider
        store={createMockStore({
          web3: { account: USER },
          tucopramp: {
            banks: [
              {
                code: '1007',
                display_name: 'Bancolombia',
                supported_account_types: [],
                ach_code: null,
              },
            ],
          },
        })}
      >
        <TuCOPRampOrderDetailScreen
          {...getMockStackScreenProps(Screens.TuCOPRampOrderDetailScreen, { orderId: 'ord-1' })}
        />
      </Provider>
    )
    fireEvent.press(await findByTestId('p2p-order-show-detail'))
    expect(
      await findByText('p2pOrders.bankAccountEnding, {"bank":"Bancolombia","last4":"4321"}')
    ).toBeTruthy()
  })

  it('shows the whole hash of the Pesos sent, behind the detail, and copies it', async () => {
    const hash = '0x' + 'ab'.repeat(32)
    jest.mocked(getOrder).mockResolvedValue(detail({ status: 'AWAITING_DEPOSIT' }))
    const { findByTestId, getByTestId, queryByTestId } = render(
      <Provider
        store={createMockStore({
          web3: { account: USER },
          sentTransactionLog: {
            byFlow: {
              'offramp-deposit-ord-1': [
                { flowId: 'offramp-deposit-ord-1', index: 0, nonce: 1, hash, status: 'pending' },
              ],
            },
          },
        })}
      >
        <TuCOPRampOrderDetailScreen
          {...getMockStackScreenProps(Screens.TuCOPRampOrderDetailScreen, { orderId: 'ord-1' })}
        />
      </Provider>
    )
    fireEvent.press(await findByTestId('p2p-order-show-detail'))
    const value = getByTestId('p2p-order-sent-hash/Value')
    // Two halves of 33 for display; the label and the copy carry the whole hash.
    expect(value.props.children).toBe(`${hash.slice(0, 33)}\n${hash.slice(33)}`)
    expect(value.props.accessibilityLabel).toBe(hash)
    fireEvent.press(getByTestId('p2p-order-sent-hash/Copy'))
    expect(Clipboard.setString).toHaveBeenCalledWith(hash)
    expect(queryByTestId('p2p-order-sent-hash')).toBeTruthy()
  })

  it('shows no sent hash when this wallet has no record of the send', async () => {
    jest.mocked(getOrder).mockResolvedValue(detail())
    const { findByTestId, queryByTestId } = renderDetail()
    fireEvent.press(await findByTestId('p2p-order-show-detail'))
    expect(queryByTestId('p2p-order-sent-hash')).toBeNull()
  })

  it('opens support with the order id', async () => {
    jest.mocked(getOrder).mockResolvedValue(detail())
    const { findByTestId } = renderDetail()
    fireEvent.press(await findByTestId('p2p-order-help'))
    expect(navigate).toHaveBeenCalledWith(Screens.SupportContact, { order: { id: 'ord-1' } })
  })
})
