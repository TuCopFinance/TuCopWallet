import BigNumber from 'bignumber.js'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PESOS_TERM_ORDER,
  isPesosTermPool,
  sumPositions,
  termLabel,
  termRateEa,
  usdToCop,
} from 'src/earn/investments'
import MarranitosContract, { Stake } from 'src/earn/marranitos/MarranitosContract'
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
import Logger from 'src/utils/Logger'
import { walletAddressSelector } from 'src/web3/selectors'
import { Address, formatEther } from 'viem'

// The user's investments as Invertir shows them. One source for every total
// of investments in the app (Invertir and the Inicio card), so both always match.

const TAG = 'earn/useInvestments'

export interface PesosTerm {
  categoryId: NeeruCategoryId
  pool: EarnPosition
  label: string
  rate: number | null
  positions: NeeruIndividualPosition[]
  total: BigNumber
  earned: BigNumber
}

export interface DollarFund {
  pool: EarnPosition
  label: string
  rate: number
  balanceUsd: BigNumber
  earnedUsd: BigNumber | null
}

export type MarranitoStake = Stake & { index: number }

export function useEarnPools(): EarnPosition[] {
  const allPools = useSelector(earnPositionsSelector)
  const neeruEnabled = getFeatureGate(StatsigFeatureGates.SHOW_NEERU_VAULTS)
  return useMemo(
    () => (neeruEnabled ? allPools : allPools.filter((p) => !isPesosTermPool(p))),
    [allPools, neeruEnabled]
  )
}

// Settled positions exclude pending deposits and a position being closed, so the
// totals never count money that is still moving.
export function useNeeruHoldings() {
  const neeruEnabled = getFeatureGate(StatsigFeatureGates.SHOW_NEERU_VAULTS)
  const allNeeruPositions = useSelector(neeruPositionsSelector)
  const closeStatus = useSelector(neeruCloseStatusSelector)
  const closingPositionId = useSelector(neeruClosingPositionIdSelector)
  const closingPosition =
    closeStatus === 'loading' && closingPositionId
      ? allNeeruPositions.find((p) => p.positionId === closingPositionId)
      : undefined
  const pendingDeposits = useMemo(
    () => (neeruEnabled ? allNeeruPositions.filter((p) => p.optimistic) : []),
    [allNeeruPositions, neeruEnabled]
  )
  const settledPositions = useMemo(
    () =>
      neeruEnabled
        ? allNeeruPositions.filter(
            (p) => !p.optimistic && p.positionId !== closingPosition?.positionId
          )
        : [],
    [allNeeruPositions, closingPosition, neeruEnabled]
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
    const order = [
      ...PESOS_TERM_ORDER,
      ...[...byCategory.keys()].filter((id) => !PESOS_TERM_ORDER.includes(id)).sort(),
    ]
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
          label: termLabel(t, categoryId, pool),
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

// Shared by every screen that shows Marranito stakes, so Inicio and Invertir
// make one contract read between them instead of one per mount.
const STAKES_TTL_MS = 60 * 1000
const stakesCache = new Map<string, { at: number; stakes: MarranitoStake[] }>()
const stakesInflight = new Map<string, Promise<MarranitoStake[]>>()

function freshCachedStakes(address: string | null): MarranitoStake[] | null {
  if (!address) return null
  const cached = stakesCache.get(address.toLowerCase())
  return cached && Date.now() - cached.at < STAKES_TTL_MS ? cached.stakes : null
}

function fetchStakes(address: string, force: boolean): Promise<MarranitoStake[]> {
  const key = address.toLowerCase()
  const cached = freshCachedStakes(address)
  if (!force && cached) return Promise.resolve(cached)
  const inflight = stakesInflight.get(key)
  if (inflight) return inflight
  const request = MarranitosContract.getUserStakes(address as Address)
    .then((userStakes) => {
      const open = userStakes
        .map((stake, index) => ({ ...stake, index }))
        .filter((stake) => !stake.claimed)
      stakesCache.set(key, { at: Date.now(), stakes: open })
      return open
    })
    .finally(() => stakesInflight.delete(key))
  stakesInflight.set(key, request)
  return request
}

export function clearMarranitoStakesCache() {
  stakesCache.clear()
  stakesInflight.clear()
}

export function useMarranitoStakes() {
  const walletAddress = useSelector(walletAddressSelector)
  const [stakes, setStakes] = useState<MarranitoStake[]>(
    () => freshCachedStakes(walletAddress) ?? []
  )
  const [stakesLoaded, setStakesLoaded] = useState(
    () => !walletAddress || freshCachedStakes(walletAddress) !== null
  )
  const [stakesError, setStakesError] = useState(false)

  // Explicit reloads (pull to refresh, after a withdraw) skip the cache.
  const loadStakes = useCallback(
    (force: boolean = true) => {
      if (!walletAddress) return
      fetchStakes(walletAddress, force)
        .then((open) => {
          setStakesError(false)
          setStakes(open)
          setStakesLoaded(true)
        })
        .catch((error) => {
          Logger.warn(TAG, 'Could not load Marranito stakes', error)
          setStakesError(true)
        })
    },
    [walletAddress]
  )

  useEffect(() => {
    loadStakes(false)
  }, [loadStakes])

  return { stakes, stakesError, stakesKnown: stakesLoaded && !stakesError, loadStakes }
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
  const pesosTotal = heldTerms.reduce((acc, term) => acc.plus(term.total), new BigNumber(0))
  const pesosEarned = heldTerms.reduce((acc, term) => acc.plus(term.earned), new BigNumber(0))
  const stakesTotal = stakes.reduce(
    (acc, stake) => acc.plus(formatEther(stake.amount)),
    new BigNumber(0)
  )
  return {
    total: dollars && stakesKnown ? pesosTotal.plus(dollars.balance).plus(stakesTotal) : null,
    earned: dollars ? pesosEarned.plus(dollars.earned) : null,
  }
}

// For screens outside Invertir (Inicio): same numbers as the Invertir total.
export function useInvestmentsTotal() {
  const pools = useEarnPools()
  const { settledPositions } = useNeeruHoldings()
  const pesosTerms = usePesosTerms(pools, settledPositions)
  const dollarFunds = useDollarFunds(pools)
  const { stakes, stakesKnown } = useMarranitoStakes()
  const copm = useCOPm()
  return investmentTotals({ pesosTerms, dollarFunds, stakes, stakesKnown, copm })
}
