import { TokenTransaction, TokenTransactionTypeV2 } from 'src/transactions/types'
import { transactionTokenIds } from 'src/transactions/feed/useActivityFeed'
import networkConfig from 'src/web3/networkConfig'

export type ActivityFilterId = 'all' | 'sent' | 'received' | 'swaps' | 'ramps' | 'investments'

export const ACTIVITY_FILTERS: ActivityFilterId[] = [
  'all',
  'sent',
  'received',
  'swaps',
  'ramps',
  'investments',
]

const SWAP_TYPES = new Set([
  TokenTransactionTypeV2.SwapTransaction,
  TokenTransactionTypeV2.Exchange,
  TokenTransactionTypeV2.CrossChainSwapTransaction,
])

const INVESTMENT_TYPES = new Set([
  TokenTransactionTypeV2.Deposit,
  TokenTransactionTypeV2.Withdraw,
  TokenTransactionTypeV2.EarnDeposit,
  TokenTransactionTypeV2.EarnSwapDeposit,
  TokenTransactionTypeV2.EarnWithdraw,
  TokenTransactionTypeV2.EarnClaimReward,
])

const isGoldSwap = (tx: TokenTransaction) =>
  SWAP_TYPES.has(tx.type) && transactionTokenIds(tx).includes(networkConfig.xaut0TokenId)

/**
 * Whether a feed row belongs to a Movimientos filter. A recharge or a withdrawal lands as a
 * plain transfer that cannot be told apart from any other, so "Recargas y retiros" matches
 * no feed row: its screen points to the orders list instead.
 */
export function matchesActivityFilter(tx: TokenTransaction, filter: ActivityFilterId): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'sent':
      return tx.type === TokenTransactionTypeV2.Sent
    case 'received':
      return tx.type === TokenTransactionTypeV2.Received
    case 'swaps':
      return SWAP_TYPES.has(tx.type) && !isGoldSwap(tx)
    case 'investments':
      return INVESTMENT_TYPES.has(tx.type) || isGoldSwap(tx)
    case 'ramps':
      return false
  }
}
