import { NeeruCategoryId } from 'src/earn/neeru/constants'

// The backend sends null when it could not read the figure from the contract.
// Nothing here is filled in on the device.
export interface NeeruPositionPayout {
  amount: string
  interest: string | null
  penaltyBps: number | null
  interestAfterPenalty: string | null
  total: string | null
  isEarly: boolean
}

export type NeeruPositionStatus = 'active' | 'claimable' | 'pending'

export interface NeeruIndividualPosition {
  positionId: string
  category: NeeruCategoryId
  categoryLabel: string
  amount: string
  // null when the backend could not read the interest earned.
  accruedInterest: string | null
  // Whole renewal chain; null together when the backend cannot resolve it.
  originalAmount?: string | null
  capitalizedInterestTotal?: string | null
  renewalCount?: number | null
  rateValue: string
  monthlyRatePercentage: number
  startTs: number
  endTs: number
  depositBlock: number
  depositTxHash: string
  renewedFromPositionId: string | null
  currentPayoutIfClosed: NeeruPositionPayout
  freeUntilTs?: number
  status?: NeeruPositionStatus
  previousAmount?: string | null
  renewalInterestAdded?: string | null
  optimistic?: boolean
  staleOptimistic?: boolean
}

export interface NeeruPositionsResponse {
  address: string
  positions: NeeruIndividualPosition[]
  lastSyncedBlock: number
  lastSyncedAt: string
  // Server clock (Date header) when the list was answered, in ms.
  serverDateMs?: number | null
}

export type NeeruFetchStatus = 'idle' | 'loading' | 'success' | 'error'
export type NeeruCloseStatus = 'idle' | 'loading' | 'success' | 'error'

// Internal opaque shape for the earn-vault runtime config. The backend
// payload uses semantic names (event names, error names) that this shape
// deliberately hides: event names become positional (primary/secondary),
// error selectors become numbered (e1/e2/e3). The adapter in api.ts is the
// single boundary where semantic names appear; every other tracked file
// consumes only the opaque projection. Enforces the zero-exposure policy
// (contract surface is not reconstructible from a repo grep).
export interface NeeruMetaDataSchemaSlot {
  type: string
}

export interface NeeruMeta {
  proxyAddress: `0x${string}`
  events: {
    primary: {
      topic0: `0x${string}`
      dataSchema: NeeruMetaDataSchemaSlot[]
    }
  }
  errorSelectors: {
    e1: `0x${string}`
    e2: `0x${string}`
    e3: `0x${string}`
  }
  depositToken: {
    address: `0x${string}`
    chainId: number
    networkId: string
  }
  version: string
}

// Backend catalogue endpoint payload shape. Rates fluctuate operationally
// so wallet never persists them (see NeeruConfigState); only meta is cached.
export interface NeeruCatalogueCategory {
  id: number
  secs: string
  rateRay: string
  monthlyRatePercentage: number
  annualEffectivePercentage: number
  // Smallest deposit, in base units of the catalogue token. Missing when the
  // backend could not read it: the deposit is still checked on trigger.
  minAmount?: string
  // Early-exit charge on earnings, in basis points, and the free window after
  // a term ends. Both missing when the backend could not read them (and on
  // the older backend).
  penaltyBps?: number
  freeWindowSecs?: number
}

export interface NeeruCatalogueToken {
  address: `0x${string}`
  decimals: number
  symbol: string
}

export interface NeeruCatalogue {
  categories: NeeruCatalogueCategory[]
  token: NeeruCatalogueToken
  fetchedAt: string
}
