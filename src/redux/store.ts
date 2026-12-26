import AsyncStorage from '@react-native-async-storage/async-storage'
import { configureStore, Middleware } from '@reduxjs/toolkit'
import { setupListeners } from '@reduxjs/toolkit/query'
import {
  createTransform,
  getStoredState,
  PersistConfig,
  persistReducer,
  persistStore,
} from 'redux-persist'
import FSStorage from 'redux-persist-fs-storage'
import autoMergeLevel2 from 'redux-persist/lib/stateReconciler/autoMergeLevel2'
import createSagaMiddleware from 'redux-saga'
import type { State as TransactionInFlightState } from 'src/lib/useTransactionInFlight/slice'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { PerformanceEvents } from 'src/analytics/Events'
import { apiMiddlewares } from 'src/redux/apiReducersList'
import { createMigrate } from 'src/redux/createMigrate'
import { migrations } from 'src/redux/migrations'
import rootReducer, { RootState as ReducersRootState } from 'src/redux/reducers'
import { rootSaga } from 'src/redux/sagas'
import { reportErrorToSentry } from 'src/sentry/reportError'
import { transactionFeedV2Api } from 'src/transactions/api'
import { resetStateOnInvalidStoredAccount } from 'src/utils/accountChecker'
import { tucoprampPrivateDataTransform } from 'src/tucopramp/privateDataTransform'
import Logger from 'src/utils/Logger'
import { ONE_MINUTE_IN_MILLIS } from 'src/utils/time'

export const timeBetweenStoreSizeEvents = ONE_MINUTE_IN_MILLIS
// Set this to the epoch so that a redix_store_size event will always be emitted the first time
// the entire state is serialized in a session
let lastEventTime = 0

// On rehydrate, the `transactionInFlight` slice needs two fixups:
//   1. Descriptors may hold a non-serializable Error in `lastErrorClass.raw`
//      (captured at runtime); strip it so consumers never see an undecodable
//      blob.
//   2. Any descriptor with a still-unresolved status was stranded by the
//      previous session (app killed mid-flow, saga threw before dispatching
//      inFlightAdvance/-Fail, crash). Rehydrate runs on cold boot only, so
//      by definition the sagas that owned those descriptors are DEAD; there
//      is no resume path today (the recovery UI referenced by
//      DeepLinkRecovery.onPress is a follow-up). Marking them `failed` at
//      boot clears the false-positive "Tu transferencia se quedó a medias"
//      banner that DeepLinkRecovery would otherwise surface every launch for
//      txs that actually succeeded on-chain (Neeru deposit landed but the
//      polling loop was killed, gold tx confirmed after app close, etc.).
//      Descriptors are preserved (audit trail); only `status` is flipped.
//      When a proper recovery UI ships, remove the sweep and reconcile
//      against on-chain state instead.
const UNRESOLVED_INFLIGHT_STATUSES = new Set([
  'idle',
  'preparing',
  'awaiting-pin',
  'submitting',
  'pending-confirmation',
  'progress',
  'partial-failure',
])
const transactionInFlightTransform = createTransform<
  TransactionInFlightState,
  TransactionInFlightState
>(
  // inbound: state -> persisted
  (inboundState) => inboundState,
  // outbound: persisted -> state
  (outboundState) => {
    if (!outboundState?.byFlow) return outboundState
    const scrubbedByFlow: TransactionInFlightState['byFlow'] = {}
    for (const [flowId, descriptor] of Object.entries(outboundState.byFlow)) {
      let next = descriptor
      if (descriptor?.lastErrorClass) {
        const { raw: _raw, ...restErrorClass } = descriptor.lastErrorClass
        next = {
          ...descriptor,
          lastErrorClass: restErrorClass,
        }
      }
      if (next?.status && UNRESOLVED_INFLIGHT_STATUSES.has(next.status)) {
        next = { ...next, status: 'failed' }
      }
      scrubbedByFlow[flowId] = next
    }
    return { ...outboundState, byFlow: scrubbedByFlow }
  },
  { whitelist: ['transactionInFlight'] }
)

const persistConfig: PersistConfig<ReducersRootState> = {
  key: 'root',
  // default is -1, increment as we make migrations
  // See https://github.com/valora-inc/wallet/tree/main/WALLET.md#redux-state-migration
  version: 264,
  keyPrefix: `reduxStore-`, // the redux-persist default is `persist:` which doesn't work with some file systems.
  storage: FSStorage(),
  blacklist: ['networkInfo', 'alert', 'imports', 'keylessBackup', transactionFeedV2Api.reducerPath],
  transforms: [transactionInFlightTransform, tucoprampPrivateDataTransform],
  stateReconciler: autoMergeLevel2,
  migrate: async (...args) => {
    const migrate = createMigrate(migrations)
    const state: any = await migrate(...args)

    // Do this check here once migrations have occurred, to ensure we have a RootState
    return resetStateOnInvalidStoredAccount(state) as any
  },
  // @ts-ignore the types are currently wrong
  serialize: (data: any) => {
    // We're using this to send the size of the store to analytics while using the default implementation of JSON.stringify.
    const stringifiedData = JSON.stringify(data)
    // if data._persist or any other key is present the whole state is present (the content of the keys are
    // sometimes serialized independently).
    if (data._persist && Date.now() > lastEventTime + timeBetweenStoreSizeEvents) {
      lastEventTime = Date.now()
      AppAnalytics.track(PerformanceEvents.redux_store_size, {
        size: stringifiedData.length,
      })
    }
    return stringifiedData
  },
  deserialize: (data: string) => {
    // This is the default implementation, but overriding to maintain compatibility with the serialize function
    // in case the library changes.
    return JSON.parse(data)
  },
  // @ts-ignore
  timeout: null,
}

// We used to use AsyncStorage to save the state, but moved to file system storage because of problems with Android
// maximum size limits. To keep backwards compatibility, we first try to read from the file system but if nothing is found
// it means it's an old version so we read the state from AsyncStorage.
// @ts-ignore
persistConfig.getStoredState = async (config: any) => {
  Logger.info('redux/store', 'persistConfig.getStoredState')
  try {
    // throw new Error("testing exception in getStoredState")
    const state = await getStoredState(config)
    if (state) {
      return state
    }

    const oldState = await getStoredState({
      ...config,
      storage: AsyncStorage,
      keyPrefix: 'persist:',
    })
    if (oldState) {
      return oldState
    }

    return null
  } catch (error) {
    Logger.error('redux/store', 'Failed to retrieve redux state.', error)
  }
}

// For testing only!
export const _persistConfig = persistConfig

// eslint-disable-next-line no-var
declare var window: any

export const setupStore = (initialState?: ReducersRootState, config = persistConfig) => {
  const sagaMiddleware = createSagaMiddleware({
    onError: (error, errorInfo) => {
      // The saga stack goes in as structured context, not in the message,
      // which would split the Sentry grouping per stack.
      reportErrorToSentry(error, {
        source: 'saga_middleware',
        tag: 'redux/store',
        feature: 'saga',
        action: 'saga_uncaught',
        message: 'Uncaught error in saga',
        contexts: { saga: { sagaStack: errorInfo?.sagaStack } },
      })
      Logger.error(
        'redux/store',
        `Uncaught error in saga with stack: ${errorInfo?.sagaStack}`,
        error
      )
    },
  })

  const middlewares: Middleware[] = [sagaMiddleware, ...apiMiddlewares]

  // Flipper debugger removed - use Redux DevTools instead if needed

  const persistedReducer = persistReducer(config, rootReducer)

  const createdStore = configureStore({
    reducer: persistedReducer,
    preloadedState: initialState,
    middleware: (getDefaultMiddleware: any) =>
      getDefaultMiddleware({
        immutableCheck: false,
        serializableCheck: false,
      }).concat(...middlewares),
  })
  const createdPersistor = persistStore(createdStore)
  sagaMiddleware.run(rootSaga)

  return { store: createdStore, persistor: createdPersistor }
}

const { store, persistor } = setupStore()

export { persistor, store }

export type RootState = ReturnType<typeof store.getState>
export type AppDispatch = typeof store.dispatch

setupListeners(store.dispatch)
