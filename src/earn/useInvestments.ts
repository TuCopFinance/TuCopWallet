import BigNumber from 'bignumber.js'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import {
  isPesosTermPool,
  pesosTermOrder,
  sumPositions,
  termLabel,
  termRateEa,
  usdToCop,
} from 'src/earn/investments'
import MarranitosContract from 'src/earn/marranitos/MarranitosContract'
import {
  MarranitoStake,
  ReadStakes,
  clearMarranitoStakesCache,
  getStakesEntry,
  loadMarranitoStakes,
  subscribeStakes,
} from 'src/earn/marranitos/stakesCache'
import { neeruCatalogueSelector } from 'src/earn/neeru/configSelectors'
import { NeeruCategoryId, categoryIdFromPositionId } from 'src/earn/neeru/constants'
import {
  neeruCloseStatusSelector,
  neeruClosingPositionIdSelector,
  neeruPositionsSelector,
} from 'src/earn/neeru/selectors'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { getEarnPositionBalanceValues, getTotalYieldRate } from 'src/earn/utils'
import { earnPositionsSelector } from 'src/positions/selectors'
import { EarnPosition } from 'src/positions/types'
import { useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { useCOPm } from 'src/tokens/hooks'
import { tokensByIdSelector } from 'src/tokens/selectors'
import { getSupportedNetworkIdsForTokenBalances, getTokenDisplayName } from 'src/tokens/utils'
import { walletAddressSelector } from 'src/web3/selectors'
import { formatEther } from 'viem'

const readMarranitoStakes: ReadStakes = (address) => MarranitosContract.getUserStakes(address)

// The user's investments as Invertir shows them. One source for every total
// of investments in the app (Invertir and the Inicio card), so both always match.

export interface PesosTerm {
  categoryId: NeeruCategoryId
  pool: EarnPosition
  label: string
  rate: number | null
  positions: NeeruIndividualPosition[]
  total: BigNumber | null
  earned: BigNumber | null
}

export interface DollarFund {
  pool: EarnPosition
  label: string
  rate: number
  balanceUsd: BigNumber
  earnedUsd: BigNumber | null
}

// Whether the user can put new money in this pool.
export function isPoolOffered(pool: EarnPosition): boolean {
  return getFeatureGate(
    isPesosTermPool(pool)
      ? StatsigFeatureGates.SHOW_NEERU_VAULTS
      : StatsigFeatureGates.SHOW_DOLLAR_FUNDS
  )
}

// Every pool, whatever its gate says: the gates stop new deposits (isPoolOffered), and
// what the user already invested must stay visible and withdrawable.
export function useEarnPools(): EarnPosition[] {
  return useSelector(earnPositionsSelector)
}

// Settled positions exclude pending deposits and a position being closed, so the
// totals never count money that is still moving.
export function useNeeruHoldings() {
  const allNeeruPositions = useSelector(neeruPositionsSelector)
  const closeStatus = useSelector(neeruCloseStatusSelector)
  const closingPositionId = useSelector(neeruClosingPositionIdSelector)
  const closingPosition =
    closeStatus === 'loading' && closingPositionId
      ? allNeeruPositions.find((p) => p.positionId === closingPositionId)
      : undefined
  const pendingDeposits = useMemo(
    () => allNeeruPositions.filter((p) => p.optimistic),
    [allNeeruPositions]
  )
  const settledPositions = useMemo(
    () =>
      allNeeruPositions.filter(
        (p) => !p.optimistic && p.positionId !== closingPosition?.positionId
      ),
    [allNeeruPositions, closingPosition]
  )
  return { pendingDeposits, settledPositions, closingPosition }
}

export function usePesosTerms(
  pools: EarnPosition[],
  positions: NeeruIndividualPosition[]
): PesosTerm[] {
  const { t } = useTranslation()
  const { catalogue } = useSelector(neeruCatalogueSelector)
  return useMemo(() => {
    const byCategory = new Map<NeeruCategoryId, EarnPosition>()
    for (const pool of pools) {
      if (!isPesosTermPool(pool)) continue
      const id = categoryIdFromPositionId(pool.positionId)
      if (id !== null) byCategory.set(id, pool)
    }
    const order = pesosTermOrder(
      [...byCategory.keys()],
      (id) => catalogue?.categories.find((c) => c.id === id)?.secs
    )
    return order.flatMap((categoryId) => {
      const pool = byCategory.get(categoryId)
      if (!pool) return []
      const catalogueCategory = catalogue?.categories.find((c) => c.id === categoryId) ?? null
      const termPositions = positions
        .filter((p) => p.category === categoryId)
        .sort((a, b) => a.endTs - b.endTs)
      const { total, earned } = sumPositions(termPositions)
      return [
        {
          categoryId,
          pool,
          label: termLabel(t, categoryId, pool, catalogueCategory?.secs),
          rate: termRateEa(catalogueCategory, pool),
          positions: termPositions,
          total,
          earned,
        },
      ]
    })
  }, [pools, positions, catalogue, t])
}

export function useDollarFunds(pools: EarnPosition[]): DollarFund[] {
  const { t } = useTranslation()
  const tokens = useSelector((state) =>
    tokensByIdSelector(state, getSupportedNetworkIdsForTokenBalances())
  )
  return useMemo(() => {
    const funds = pools.filter((p) => !isPesosTermPool(p))
    return funds.map((pool) => {
      const { poolBalanceInUsd } = getEarnPositionBalanceValues({ pool })
      const itemUsd = (item: EarnPosition['dataProps']['earningItems'][number]) =>
        new BigNumber(item.amount).times(tokens[item.tokenId]?.priceUsd ?? 0)
      // Same split as the pool info cards: items not in the pool balance are
      // still the user's money, so they count toward what the user has.
      const unclaimedUsd = pool.dataProps.earningItems
        .filter((item) => !item.includedInPoolBalance)
        .reduce((acc, item) => acc.plus(itemUsd(item)), new BigNumber(0))
      const earnedUsd = pool.dataProps.cantSeparateCompoundedInterest
        ? null
        : pool.dataProps.earningItems.reduce(
            (acc, item) => acc.plus(itemUsd(item)),
            new BigNumber(0)
          )
      const depositToken = tokens[pool.dataProps.depositTokenId]
      const flexible = t('neeruVaults.categories.flexible')
      const label =
        funds.length > 1 && depositToken
          ? `${flexible} ${getTokenDisplayName(depositToken.symbol)}`
          : flexible
      return {
        pool,
        label,
        rate: getTotalYieldRate(pool).toNumber(),
        balanceUsd: poolBalanceInUsd.plus(unclaimedUsd),
        earnedUsd,
      }
    })
  }, [pools, tokens, t])
}

export { clearMarranitoStakesCache }
export type { MarranitoStake }

export function useMarranitoStakes() {
  const walletAddress = useSelector(walletAddressSelector)
  const entry = useSyncExternalStore(subscribeStakes, () => getStakesEntry(walletAddress))

  // Explicit reloads (pull to refresh, after a withdraw) skip the cache.
  const loadStakes = useCallback(
    (force: boolean = true) => {
      if (!walletAddress) return
      void loadMarranitoStakes(walletAddress, force, readMarranitoStakes)
    },
    [walletAddress]
  )

  useEffect(() => {
    loadStakes(false)
  }, [loadStakes])

  return {
    stakes: entry.stakes,
    stakesError: entry.status === 'error',
    stakesKnown: entry.status === 'loaded',
    // First read still in flight: show a placeholder, not "--".
    stakesLoading: entry.status === 'idle' || entry.status === 'loading',
    loadStakes,
  }
}

function dollarsInPesos(funds: DollarFund[], copm: ReturnType<typeof useCOPm>) {
  const balance = funds.reduce((acc, f) => acc.plus(f.balanceUsd), new BigNumber(0))
  const earned = funds.reduce((acc, f) => acc.plus(f.earnedUsd ?? 0), new BigNumber(0))
  // Null when there are dollars but no Pesos price: the totals then show
  // "--" rather than a sum that silently leaves the dollars out.
  if (funds.length === 0) return { balance: new BigNumber(0), earned: new BigNumber(0) }
  const balanceCop = usdToCop(balance, copm)
  const earnedCop = usdToCop(earned, copm)
  if (!balanceCop || !earnedCop) return null
  return { balance: balanceCop, earned: earnedCop }
}

// Total invested (Pesos terms + dollar funds in Pesos + Marranito) and total
// earned, in COP. The total is null when dollars are held but the Pesos price
// is unknown, or when the Marranito stakes could not be read: "--" rather than
// a number that silently leaves money out.
export function investmentTotals({
  pesosTerms,
  dollarFunds,
  stakes,
  stakesKnown,
  copm,
}: {
  pesosTerms: PesosTerm[]
  dollarFunds: DollarFund[]
  stakes: MarranitoStake[]
  stakesKnown: boolean
  copm: ReturnType<typeof useCOPm>
}): { total: BigNumber | null; earned: BigNumber | null } {
  const heldTerms = pesosTerms.filter((term) => term.positions.length > 0)
  const heldFunds = dollarFunds.filter((fund) => fund.balanceUsd.gt(0))
  const dollars = dollarsInPesos(heldFunds, copm)
  const pesosKnown = heldTerms.every((term) => term.total !== null && term.earned !== null)
  const pesosTotal = heldTerms.reduce((acc, term) => acc.plus(term.total ?? 0), new BigNumber(0))
  const pesosEarned = heldTerms.reduce((acc, term) => acc.plus(term.earned ?? 0), new BigNumber(0))
  const stakesTotal = stakes.reduce(
    (acc, stake) => acc.plus(formatEther(stake.amount)),
    new BigNumber(0)
  )
  return {
    total:
      dollars && stakesKnown && pesosKnown
        ? pesosTotal.plus(dollars.balance).plus(stakesTotal)
        : null,
    earned: dollars && pesosKnown ? pesosEarned.plus(dollars.earned) : null,
  }
}

// For screens outside Invertir (Inicio): same numbers as the Invertir total.
export function useInvestmentsTotal() {
  const pools = useEarnPools()
  const { settledPositions } = useNeeruHoldings()
  const pesosTerms = usePesosTerms(pools, settledPositions)
  const dollarFunds = useDollarFunds(pools)
  const { stakes, stakesKnown, stakesLoading } = useMarranitoStakes()
  const copm = useCOPm()
  return {
    ...investmentTotals({ pesosTerms, dollarFunds, stakes, stakesKnown, copm }),
    loading: stakesLoading,
  }
}
