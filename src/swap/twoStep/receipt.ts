import { Address, TransactionReceipt, erc20Abi, parseEventLogs } from 'viem'

// What step 1 delivered: the sum of the intermediate token's Transfer logs
// to the wallet in that one receipt. Anything unreadable counts as nothing.
export function receivedFromReceipt(
  receipt: Pick<TransactionReceipt, 'logs' | 'status'>,
  token: Address,
  wallet: Address
): bigint {
  if (receipt.status !== 'success') return BigInt(0)
  const tokenLower = token.toLowerCase()
  const walletLower = wallet.toLowerCase()
  try {
    const transfers = parseEventLogs({
      abi: erc20Abi,
      eventName: 'Transfer',
      logs: receipt.logs.filter((log) => log.address?.toLowerCase() === tokenLower),
      strict: true,
    })
    return transfers.reduce(
      (sum, log) => (log.args.to.toLowerCase() === walletLower ? sum + log.args.value : sum),
      BigInt(0)
    )
  } catch {
    return BigInt(0)
  }
}
