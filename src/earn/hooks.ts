import { useAsync, useAsyncCallback } from 'react-async-hook'
import {
  prepareClaimTransactions,
  prepareDepositTransactions,
  prepareWithdrawAndClaimTransactions,
  prepareWithdrawTransactions,
  prepareWithdrawTransactionsWithSwap,
} from 'src/earn/prepareTransactions'
import { EarnActiveMode } from 'src/earn/types'
import { earnPositionsSelector } from 'src/positions/selectors'
import { EarnPosition, Position } from 'src/positions/types'
import { useSelector } from 'src/redux/hooks'
import { TokenBalance } from 'src/tokens/slice'
import Logger from 'src/utils/Logger'
import { ensureError } from 'src/utils/ensureError'
import { Address } from 'viem'

const TAG = 'earn/hooks'

// Fallback display names for providers when the backend positions registry
// has not loaded yet (or the tx's providerId does not appear there because
// the pool was hidden/rotated). Feed items would otherwise render as
// "Fondos depositados en la pool" with an empty provider name. Keep in
// sync with the appId values dispatched by the earn sagas (src/earn/saga.ts
// via pool.appId and src/earn/neeru/saga.ts with the hardcoded literals).
const PROVIDER_FALLBACK_NAMES: Record<string, string> = {
  'neeru-vaults': 'Inversión',
  neeru: 'Inversión',
  beefy: 'Beefy',
  aave: 'Aave',
  allbridge: 'Allbridge',
}

export function useEarnPositionProviderName(providerId: string) {
  const pools = useSelector(earnPositionsSelector)
  const providerName = pools.find((pool) => pool.appId === providerId)?.appName
  if (providerName) return providerName
  const fallback = PROVIDER_FALLBACK_NAMES[providerId]
  if (!fallback) {
    Logger.warn(TAG, 'providerName not found', providerId)
  }
  return fallback
}

// Used on EarnEnterAmount.tsx with on user input with a debounced callback
export function usePrepareEnterAmountTransactionsCallback(
  mode: Extract<EarnActiveMode, 'deposit' | 'withdraw' | 'swap-deposit'>
) {
  const prepareTransactions = useAsyncCallback(
    async (args) => {
      return mode === 'withdraw'
        ? prepareWithdrawTransactionsWithSwap(args)
        : prepareDepositTransactions(args)
    },
    {
      onError: (err) => {
        const error = ensureError(err)
        Logger.error(TAG, 'usePrepareEnterAmountTransactions - Error:', error)
      },
    }
  )

  return {
    prepareTransactionsResult: prepareTransactions.result,
    refreshPreparedTransactions: prepareTransactions.execute,
    clearPreparedTransactions: prepareTransactions.reset,
    prepareTransactionError: prepareTransactions.error,
    isPreparingTransactions: prepareTransactions.loading,
  }
}

// Used on the EarnConfirmationScreen.tsx called once on load
export function usePrepareEarnConfirmationScreenTransactions(
  mode: Extract<EarnActiveMode, 'claim-rewards' | 'exit' | 'withdraw'>,
  params: {
    pool: EarnPosition
    walletAddress: Address
    feeCurrencies: TokenBalance[]
    hooksApiUrl: string
    amount: string
    useMax: boolean
    rewardsPositions: Position[]
  }
) {
  return useAsync(
    async () =>
      mode === 'claim-rewards'
        ? await prepareClaimTransactions(params)
        : mode === 'exit'
          ? await prepareWithdrawAndClaimTransactions(params)
          : await prepareWithdrawTransactions(params),
    [],
    {
      onError: (err) => {
        const error = ensureError(err)
        Logger.error(TAG, 'usePrepareEarnConfirmationScreenTransactions', error)
      },
    }
  )
}
