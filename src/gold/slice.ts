import { createSlice, PayloadAction } from '@reduxjs/toolkit'
import { REHYDRATE, RehydrateAction } from 'redux-persist'
import { FALLBACK_GOLD_PRICE_USD } from 'src/gold/consts'
import { getRehydratePayload } from 'src/redux/persist-helper'
import {
  GoldBuyInfo,
  GoldIconVariant,
  GoldOperationStatus,
  GoldPriceData,
  GoldPriceProviderSource,
  GoldSellInfo,
  PriceAlert,
} from 'src/gold/types'

export interface State {
  // Price data
  goldPriceUsd: number | null
  goldPrice24hChange: number | null
  goldPriceFetchedAt: number | null
  // TuCop backend price proxy sets these when the response came from the
  // 24h stale cache (upstream unreachable). Both undefined on fresh
  // responses and on DIA / hardcoded fallback responses. UI surfaces a
  // "cotización desactualizada" badge when goldPriceIsStale is true and
  // goldPriceStaleAgeSeconds > 300 (5min).
  goldPriceIsStale: boolean
  goldPriceStaleAgeSeconds: number
  // Which upstream produced the price on the last successful fetch.
  // Populated from the backend response's x-provider-source header
  // (fallback body.source) — see gold/api.ts. Values documented by
  // backend as of 2026-08-16 (main sha ecc931d): dia | coingecko | cmc
  // | mento are healthy fresh; hardcoded | stale-cache are degraded
  // signals worth surfacing to the user. Optional (not `| undefined`)
  // so the persist schema treats missing values from older builds as
  // absent instead of required-with-undefined, which would fail the
  // schema check that validates rehydrated state.
  goldPriceProviderSource?: GoldPriceProviderSource

  // Operation status
  buyStatus: GoldOperationStatus
  sellStatus: GoldOperationStatus
  priceFetchStatus: GoldOperationStatus

  // Transaction tracking
  buyTxHash: string | null
  sellTxHash: string | null

  // Price alerts
  priceAlerts: PriceAlert[]

  // Error handling
  error: string | null

  // User has seen intro screen
  hasSeenGoldInfo: boolean

  // User preferred icon style
  preferredIconVariant: GoldIconVariant

  // What the user chose to receive on the last gold sell; offered first next time.
  lastSellReceive: GoldSellReceive | null
}

export type GoldSellReceive = 'pesos' | 'dolares'

const initialState: State = {
  goldPriceUsd: null,
  goldPrice24hChange: null,
  goldPriceFetchedAt: null,
  goldPriceIsStale: false,
  goldPriceStaleAgeSeconds: 0,
  goldPriceProviderSource: undefined,
  buyStatus: 'idle',
  sellStatus: 'idle',
  priceFetchStatus: 'idle',
  buyTxHash: null,
  sellTxHash: null,
  priceAlerts: [],
  error: null,
  hasSeenGoldInfo: false,
  preferredIconVariant: 'bar',
  lastSellReceive: null,
}

export const slice = createSlice({
  name: 'gold',
  initialState,
  reducers: {
    // Price actions
    fetchGoldPrice: (state) => {
      // A refresh after a failure keeps the error while it runs, so the
      // old-price notice does not blink off and on.
      if (state.priceFetchStatus === 'error' && state.goldPriceUsd) return
      state.priceFetchStatus = 'loading'
    },
    setGoldPrice: (state, action: PayloadAction<GoldPriceData>) => {
      // The app's fixed fallback is not a market price: keep the last real price
      // (or none) and only record that the feed is degraded.
      if (action.payload.providerSource === 'hardcoded') {
        state.goldPriceProviderSource = 'hardcoded'
        state.priceFetchStatus = 'success'
        return
      }
      state.goldPriceUsd = action.payload.priceUsd
      state.goldPrice24hChange = action.payload.price24hChange
      state.goldPriceFetchedAt = action.payload.timestamp
      state.goldPriceIsStale = action.payload.isStale ?? false
      state.goldPriceStaleAgeSeconds = action.payload.staleAgeSeconds ?? 0
      state.goldPriceProviderSource = action.payload.providerSource
      state.priceFetchStatus = 'success'
    },
    fetchGoldPriceError: (state, action: PayloadAction<string>) => {
      state.priceFetchStatus = 'error'
      state.error = action.payload
    },

    // Buy actions
    buyGoldStart: (state, _action: PayloadAction<GoldBuyInfo>) => {
      state.buyStatus = 'loading'
      state.buyTxHash = null
      state.error = null
    },
    buyGoldSuccess: (state, action: PayloadAction<{ txHash: string }>) => {
      state.buyStatus = 'success'
      state.buyTxHash = action.payload.txHash
    },
    buyGoldError: (state, action: PayloadAction<string>) => {
      state.buyStatus = 'error'
      state.error = action.payload
    },
    buyGoldPending: (state, action: PayloadAction<{ txHash: string }>) => {
      state.buyStatus = 'pending'
      state.buyTxHash = action.payload.txHash
    },

    // Sell actions
    sellGoldStart: (state, _action: PayloadAction<GoldSellInfo>) => {
      state.sellStatus = 'loading'
      state.sellTxHash = null
      state.error = null
    },
    sellGoldSuccess: (state, action: PayloadAction<{ txHash: string }>) => {
      state.sellStatus = 'success'
      state.sellTxHash = action.payload.txHash
    },
    sellGoldError: (state, action: PayloadAction<string>) => {
      state.sellStatus = 'error'
      state.error = action.payload
    },
    sellGoldPending: (state, action: PayloadAction<{ txHash: string }>) => {
      state.sellStatus = 'pending'
      state.sellTxHash = action.payload.txHash
    },

    // Price alerts
    addPriceAlert: (state, action: PayloadAction<Omit<PriceAlert, 'id' | 'createdAt'>>) => {
      const newAlert: PriceAlert = {
        ...action.payload,
        id: `alert_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        createdAt: Date.now(),
      }
      state.priceAlerts.push(newAlert)
    },
    removePriceAlert: (state, action: PayloadAction<string>) => {
      state.priceAlerts = state.priceAlerts.filter((alert) => alert.id !== action.payload)
    },
    updatePriceAlert: (
      state,
      action: PayloadAction<{ id: string; updates: Partial<PriceAlert> }>
    ) => {
      const index = state.priceAlerts.findIndex((alert) => alert.id === action.payload.id)
      if (index !== -1) {
        state.priceAlerts[index] = { ...state.priceAlerts[index], ...action.payload.updates }
      }
    },
    markAlertTriggered: (state, action: PayloadAction<string>) => {
      const index = state.priceAlerts.findIndex((alert) => alert.id === action.payload)
      if (index !== -1) {
        state.priceAlerts[index].triggeredAt = Date.now()
        state.priceAlerts[index].enabled = false
      }
    },

    // Reset
    resetGoldFlow: (state) => {
      state.buyStatus = 'idle'
      state.sellStatus = 'idle'
      state.buyTxHash = null
      state.sellTxHash = null
      state.error = null
    },

    // Mark intro screen as seen
    setHasSeenGoldInfo: (state) => {
      state.hasSeenGoldInfo = true
    },

    // Toggle icon variant
    toggleGoldIconVariant: (state) => {
      state.preferredIconVariant = state.preferredIconVariant === 'bar' ? 'vault' : 'bar'
    },
    setGoldIconVariant: (state, action: PayloadAction<GoldIconVariant>) => {
      state.preferredIconVariant = action.payload
    },
    setLastSellReceive: (state, action: PayloadAction<GoldSellReceive>) => {
      state.lastSellReceive = action.payload
    },
  },
  extraReducers: (builder) => {
    builder.addCase(REHYDRATE, (state, action: RehydrateAction) => {
      const persisted = getRehydratePayload(action, 'gold')
      const savedFallback = persisted.goldPriceUsd === FALLBACK_GOLD_PRICE_USD

      return {
        ...state,
        ...persisted,
        // Reset operation status on rehydrate
        buyStatus: 'idle' as const,
        sellStatus: 'idle' as const,
        priceFetchStatus: 'idle' as const,
        // Keep price data, alerts, and hasSeenGoldInfo
        goldPriceUsd: savedFallback ? null : (persisted.goldPriceUsd ?? null),
        // Older builds saved 0 for a day change nobody knew.
        goldPrice24hChange:
          savedFallback || !persisted.goldPrice24hChange ? null : persisted.goldPrice24hChange,
        goldPriceFetchedAt: savedFallback ? null : (persisted.goldPriceFetchedAt ?? null),
        // Not persisted intentionally: providerSource reflects the last
        // fetch outcome, which is stale by definition after a restart.
        // Next fetchGoldPriceSaga run resets it.
        goldPriceProviderSource: undefined,
        priceAlerts: persisted.priceAlerts ?? [],
        hasSeenGoldInfo: persisted.hasSeenGoldInfo ?? false,
        preferredIconVariant: persisted.preferredIconVariant ?? 'bar',
        lastSellReceive: persisted.lastSellReceive ?? null,
        // Clear transient state
        buyTxHash: null,
        sellTxHash: null,
        error: null,
      }
    })
  },
})

export const {
  fetchGoldPrice,
  setGoldPrice,
  fetchGoldPriceError,
  buyGoldStart,
  buyGoldSuccess,
  buyGoldError,
  buyGoldPending,
  sellGoldStart,
  sellGoldSuccess,
  sellGoldError,
  sellGoldPending,
  addPriceAlert,
  removePriceAlert,
  updatePriceAlert,
  markAlertTriggered,
  resetGoldFlow,
  setHasSeenGoldInfo,
  toggleGoldIconVariant,
  setGoldIconVariant,
  setLastSellReceive,
} = slice.actions

export default slice.reducer
