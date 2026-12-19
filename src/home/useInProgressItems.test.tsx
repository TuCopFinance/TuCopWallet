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
import networkConfig from 'src/web3/networkConfig'
import { RecursivePartial, createMockStore } from 'test/utils'

const mockPending: unknown[] = []
jest.mock('src/transactions/feed/useActivityFeed', () => ({
  useStoredActivityFeed: () => ({ confirmed: [], pending: mockPending }),
}))
jest.mock('src/fiatExchanges/rampEntry', () => ({ navigateToWithdraw: jest.fn() }))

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
})
