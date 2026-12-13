import { useAsync } from 'react-async-hook'
import { hooksApiUrlSelector } from 'src/positions/selectors'
import { triggerShortcutRequest } from 'src/positions/saga'
import { rawShortcutTransactionsToTransactionRequests } from 'src/positions/transactions'
import { useSelector } from 'src/redux/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { NetworkId } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { prepareTransactions } from 'src/viem/prepareTransactions'
import { walletAddressSelector } from 'src/web3/selectors'

const TAG = 'earn/neeru/useCloseFee'

// Prepares the withdraw of a position only to show its network fee and
// whether the wallet can pay it. Read-only: nothing is signed here; the saga
// prepares again after the PIN.
export function useNeeruCloseFee(positionId: string, amountOnly: boolean) {
  const walletAddress = useSelector(walletAddressSelector)
  const hooksApiUrl = useSelector(hooksApiUrlSelector)
  const feeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, NetworkId['celo-mainnet'])
  )
  return useAsync(
    async () => {
      if (!walletAddress) return null
      const response = await triggerShortcutRequest(hooksApiUrl, {
        address: walletAddress,
        appId: 'neeru-vaults',
        networkId: NetworkId['celo-mainnet'],
        shortcutId: amountOnly ? 'withdraw-amount-only' : 'withdraw',
        positionId,
      })
      // An empty answer means the withdraw would revert; the submit path
      // handles that case, the review just shows no fee.
      if (!response.transactions.length) return null
      return prepareTransactions({
        feeCurrencies,
        baseTransactions: rawShortcutTransactionsToTransactionRequests(response.transactions),
        isGasSubsidized: false,
        origin: 'earn-withdraw' as const,
      })
    },
    [positionId, amountOnly, walletAddress, hooksApiUrl],
    {
      onError: (error) => Logger.warn(TAG, 'Could not prepare the withdraw fee', error),
    }
  )
}
