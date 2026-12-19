import { useMemo } from 'react'
import { useSelector } from 'src/redux/hooks'
import { ALLOWED_TOKEN_IDS } from 'src/tokens/constants'
import {
  deduplicateTransactions,
  useAllowedNetworkIdsForTransfers,
} from 'src/transactions/feed/queryHelper'
import {
  confirmedStandbyTransactionsSelector,
  pendingStandbyTransactionsSelector,
  transactionsSelector,
} from 'src/transactions/selectors'
import { TokenTransaction, TokenTransactionTypeV2, TransactionStatus } from 'src/transactions/types'

/**
 * Filters transactions to only show those involving allowed tokens (COPm, USDT, XAUt0).
 * This prevents transactions from unwanted tokens (like CELO, cUSD, etc.) from appearing in the feed.
 */
function isTransactionAllowed(tx: TokenTransaction): boolean {
  switch (tx.type) {
    case TokenTransactionTypeV2.Sent:
    case TokenTransactionTypeV2.Received:
      return ALLOWED_TOKEN_IDS.has(tx.amount.tokenId)
    case TokenTransactionTypeV2.SwapTransaction:
    case TokenTransactionTypeV2.Exchange:
    case TokenTransactionTypeV2.CrossChainSwapTransaction:
      // For swaps, both tokens must be in our allowed list
      return (
        ALLOWED_TOKEN_IDS.has(tx.inAmount.tokenId) && ALLOWED_TOKEN_IDS.has(tx.outAmount.tokenId)
      )
    case TokenTransactionTypeV2.Approval:
      // We don't show approval transactions in the feed
      return false
    case TokenTransactionTypeV2.EarnDeposit:
    case TokenTransactionTypeV2.EarnWithdraw:
      return ALLOWED_TOKEN_IDS.has(tx.inAmount.tokenId)
    case TokenTransactionTypeV2.EarnSwapDeposit:
      // For swap deposits, check both swap tokens and deposit tokens
      return (
        ALLOWED_TOKEN_IDS.has(tx.swap.inAmount.tokenId) &&
        ALLOWED_TOKEN_IDS.has(tx.swap.outAmount.tokenId) &&
        ALLOWED_TOKEN_IDS.has(tx.deposit.inAmount.tokenId)
      )
    case TokenTransactionTypeV2.EarnClaimReward:
      return ALLOWED_TOKEN_IDS.has(tx.amount.tokenId)
    case TokenTransactionTypeV2.NftSent:
    case TokenTransactionTypeV2.NftReceived:
      // NFTs are always filtered out
      return false
    case TokenTransactionTypeV2.Deposit:
      return ALLOWED_TOKEN_IDS.has(tx.outAmount.tokenId)
    case TokenTransactionTypeV2.Withdraw:
      return ALLOWED_TOKEN_IDS.has(tx.inAmount.tokenId)
    case TokenTransactionTypeV2.ClaimReward:
      // Still deferred: no UI equivalent shipped yet in TuCop's V1 feed.
      return false
    default:
      return false
  }
}

export interface ActivityFeedItems {
  confirmed: TokenTransaction[]
  // Sent from this phone and not confirmed yet, without the ones already confirmed.
  pending: TokenTransaction[]
}

/**
 * The feed rows shown to the user: allowed tokens and networks only, standby
 * transactions merged in, newest first. `transactions` is what the feed query returned.
 */
export function useActivityFeedItems(transactions: TokenTransaction[]): ActivityFeedItems {
  const allPendingStandbyTransactions = useSelector(pendingStandbyTransactionsSelector)
  const allConfirmedStandbyTransactions = useSelector(confirmedStandbyTransactionsSelector)
  const allowedNetworks = useAllowedNetworkIdsForTransfers()

  const confirmed = useMemo(() => {
    // Filter out received pending transactions that are also in the pending
    // standby array because those will be displayed with the pending
    // transactions
    const completedOrNotPendingStandbyTransactions = transactions.filter(
      (tx) =>
        tx.status === TransactionStatus.Complete ||
        !allPendingStandbyTransactions.find(
          (pendingStandbyTx) =>
            pendingStandbyTx.transactionHash === tx.transactionHash &&
            pendingStandbyTx.networkId === tx.networkId
        )
    )

    const allConfirmedTransactions = deduplicateTransactions(
      allConfirmedStandbyTransactions,
      completedOrNotPendingStandbyTransactions
    ).sort((a, b) => {
      const diff = b.timestamp - a.timestamp
      if (diff === 0) {
        // if the timestamps are the same, most likely one of the transactions
        // is an approval. on the feed we want to show the approval first.
        return a.type === TokenTransactionTypeV2.Approval
          ? 1
          : b.type === TokenTransactionTypeV2.Approval
            ? -1
            : 0
      }
      return diff
    })

    return allConfirmedTransactions.filter((tx) => {
      return allowedNetworks.includes(tx.networkId) && isTransactionAllowed(tx)
    })
  }, [
    transactions,
    allowedNetworks,
    allConfirmedStandbyTransactions,
    allPendingStandbyTransactions,
  ])

  const pending = useMemo(() => {
    const confirmedHashes = new Set(confirmed.map((tx) => tx.transactionHash))
    return allPendingStandbyTransactions.filter((tx) => {
      return (
        allowedNetworks.includes(tx.networkId) &&
        isTransactionAllowed(tx) &&
        !confirmedHashes.has(tx.transactionHash)
      )
    })
  }, [allPendingStandbyTransactions, allowedNetworks, confirmed])

  return { confirmed, pending }
}

/**
 * Feed rows from the stored feed, without fetching. Only Movimientos polls the feed
 * query; Inicio reads what it stored.
 */
export function useStoredActivityFeed(): ActivityFeedItems {
  const transactions = useSelector(transactionsSelector)
  return useActivityFeedItems(transactions)
}

/** Every token id a feed row moves, so a token detail can list only its own movements. */
export function transactionTokenIds(tx: TokenTransaction): string[] {
  const ids: string[] = []
  const add = (part: unknown) => {
    const tokenId = (part as { tokenId?: unknown } | undefined)?.tokenId
    if (typeof tokenId === 'string') ids.push(tokenId)
  }
  const fields = tx as unknown as Record<string, unknown>
  add(fields.amount)
  add(fields.inAmount)
  add(fields.outAmount)
  const swap = fields.swap as Record<string, unknown> | undefined
  add(swap?.inAmount)
  add(swap?.outAmount)
  add((fields.deposit as Record<string, unknown> | undefined)?.inAmount)
  return ids
}
