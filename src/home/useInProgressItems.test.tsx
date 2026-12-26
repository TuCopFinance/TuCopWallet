import { renderHook } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TabHomeEvents } from 'src/analytics/Events'
import { useInProgressItems } from 'src/home/useInProgressItems'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { TokenTransactionTypeV2 } from 'src/transactions/types'
import { unlockWallet } from 'src/tucopramp/unlock'
import networkConfig from 'src/web3/networkConfig'
import { RecursivePartial, createMockStore } from 'test/utils'

const mockPending: unknown[] = []
jest.mock('src/transactions/feed/useActivityFeed', () => ({
  useStoredActivityFeed: () => ({ confirmed: [], pending: mockPending }),
}))
jest.mock('src/tucopramp/unlock', () => ({ unlockWallet: jest.fn(async () => true) }))

const recipient = '0x00000000000000000000000000000000000000a1'

function items(state: RecursivePartial<RootState> = {}) {
  const store = createMockStore(state)
  const { result } = renderHook(() => useInProgressItems(), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
  return result.current
}

describe('useInProgressItems', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockPending.length = 0
  })

  it('is empty when nothing is in progress', () => {
    expect(items()).toEqual([])
  })

  it('lists a direct withdrawal waiting for its payout in pesos', () => {
    const [row] = items({
      bridgeramp: {
        withdraw: { status: 'awaiting_payout', copmAmountIn: '150000000000000000000000' },
      },
    })
    expect(row).toEqual(expect.objectContaining({ kind: 'directWithdraw', currency: 'COP' }))
    expect(row.amount?.toString()).toBe('150000')
  })

  it('lists a dollars withdrawal in dollars', () => {
    const [row] = items({
      bridgeramp: {
        withdraw: { status: 'awaiting_payout', copmAmountIn: '60500000', currency: 'dollars' },
      },
    })
    expect(row).toEqual(expect.objectContaining({ kind: 'directWithdraw', currency: 'USD' }))
    expect(row.amount?.toString()).toBe('60.5')
  })

  it('lists a pending Pesos send with its amount and opens its detail', () => {
    const tx = {
      type: TokenTransactionTypeV2.Sent,
      transactionHash: '0x1234',
      address: recipient,
      amount: { tokenId: networkConfig.copmTokenId, value: '-5000' },
    }
    mockPending.push(tx)
    const [row] = items()
    expect(row).toEqual(
      expect.objectContaining({
        kind: 'send',
        title: 'inProgress.sendTo, {"name":"inProgress.aWallet"}',
        currency: 'COP',
        outgoing: true,
      })
    )
    expect(row.amount?.toString()).toBe('5000')
    row.onPress()
    expect(AppAnalytics.track).toHaveBeenCalledWith(TabHomeEvents.home_in_progress_row_pressed, {
      kind: 'send',
    })
    expect(navigate).toHaveBeenCalledWith(Screens.TransactionDetailsScreen, { transaction: tx })
  })

  it('shows no amount for a send of another token', () => {
    mockPending.push({
      type: TokenTransactionTypeV2.Sent,
      transactionHash: '0x5678',
      address: recipient,
      amount: { tokenId: 'celo-mainnet:native', value: '-1' },
    })
    expect(items()[0].amount).toBeNull()
  })

  it('ignores pending transactions that are not sends', () => {
    mockPending.push({
      type: TokenTransactionTypeV2.Received,
      transactionHash: '0x9abc',
      address: recipient,
      amount: { tokenId: networkConfig.copmTokenId, value: '5000' },
    })
    expect(items()).toEqual([])
  })

  describe('useInProgressItems ramp rows', () => {
    beforeEach(() => {
      jest.clearAllMocks()
      mockPending.length = 0
    })

    it('says a P2P purchase waits for the payment until the receipt is up', () => {
      const order = { order_id: 'on-1', gross_amount_cop: 50000 }
      const waiting = items({
        tucopramp: { onramp: { currentOrder: order, status: 'awaiting-proof-upload' } },
      } as any)
      expect(waiting[0].status).toBe('inProgress.awaitingYourPayment')
      const reviewing = items({
        tucopramp: { onramp: { currentOrder: order, status: 'awaiting-review' } },
      } as any)
      expect(reviewing[0].status).toBe('inProgress.inReview')
    })

    it('says a P2P sale waits for the Pesos, then pays the bank', () => {
      const order = { order_id: 'off-1', gross_amount_copm: 70000 }
      const waiting = items({
        tucopramp: { offramp: { currentOrder: order, status: 'awaiting-deposit' } },
      } as any)
      expect(waiting[0].status).toBe('inProgress.awaitingYourPesos')
      const paying = items({
        tucopramp: { offramp: { currentOrder: order, status: 'processing' } },
      } as any)
      expect(paying[0].status).toBe('inProgress.payingYou')
      const unknown = items({
        tucopramp: { offramp: { currentOrder: null, activeOrderId: 'off-2' } },
      } as any)
      expect(unknown[0].status).toBe('inProgress.pill')
    })

    it('opens the Rampa Externa withdrawal status after the PIN', async () => {
      const [row] = items({
        bridgeramp: {
          withdraw: { status: 'awaiting_payout', copmAmountIn: '1000000000000000000' },
        },
      } as any)
      expect(row.kind).toBe('directWithdraw')
      row.onPress()
      await Promise.resolve()
      await Promise.resolve()
      expect(jest.mocked(unlockWallet).mock.calls[0][1]).toBe('inProgress.pinReason')
      expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, { direction: 'offramp' })
    })
  })
})
