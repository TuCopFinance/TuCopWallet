import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { throwError } from 'redux-saga-test-plan/providers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { swapCancel, swapSuccess } from 'src/swap/slice'
import {
  onSwapStopped,
  resumeTwoStep,
  settleStep1,
  settleStep2,
  twoStepSwapSaga,
} from 'src/swap/twoStep/saga'
import { receivedFromReceipt } from 'src/swap/twoStep/receipt'
import reducer, { State, TwoStepRecord } from 'src/swap/twoStep/slice'
import { publicClient } from 'src/viem'
import networkConfig, { networkIdToNetwork } from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'

jest.mock('src/navigator/NavigationService')
jest.mock('src/sentry/captureBusinessError')
jest.mock('src/swap/twoStep/receipt')

const network = networkIdToNetwork[networkConfig.defaultNetworkId]
const HASH = '0x1111111111111111111111111111111111111111111111111111111111111111'
const WALLET = '0x00000000000000000000000000000000000000aa'

const record = (extra: Partial<TwoStepRecord> = {}): TwoStepRecord => ({
  id: 'swap-1',
  sellTokenId: networkConfig.usdcTokenId,
  sellAmount: '10',
  intermediateTokenId: networkConfig.usdtTokenId,
  finalTokenId: networkConfig.copmTokenId,
  nextLeg: {
    token: 'signed',
    maxSellAmount: '10000000',
    expiresAt: '2026-12-27T15:30:00Z',
    expectedBuyAmount: '36000000000000000000000',
  },
  status: 'step1_pending',
  createdAt: 1,
  ...extra,
})

const stateWith = (records: TwoStepRecord[], inFlightHash?: string) =>
  createMockStore({
    web3: { account: WALLET },
    twoStepSwap: { byId: Object.fromEntries(records.map((r) => [r.id, r])) },
    transactionInFlight: {
      byFlow: inFlightHash
        ? { 'swap-swap-1': { flowId: 'swap-swap-1', pollContext: { hash: inFlightHash } } }
        : {},
    },
  } as any).getState()

const receiptCall = matchers.call.fn(publicClient[network].waitForTransactionReceipt)

describe('two-step saga', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // silentRun ends on a timer; the global setup fakes timers.
    jest.useRealTimers()
  })

  it('reads what step 1 delivered from its receipt and opens "Falta un paso"', async () => {
    jest.mocked(receivedFromReceipt).mockReturnValue(BigInt(9_900_000))
    const result = await expectSaga(settleStep1, 'swap-1', HASH)
      .withReducer((state: any = {}, action) => ({
        ...state,
        twoStepSwap: reducer(state.twoStepSwap, action),
      }))
      .withState(stateWith([record()]))
      .provide([[receiptCall, { status: 'success', logs: [] }]])
      .run()
    const saved = (result.storeState as any).twoStepSwap as State
    expect(saved.byId['swap-1']).toMatchObject({
      status: 'awaiting_step2',
      step1TxHash: HASH,
      receivedAmount: '9900000',
    })
    expect(navigate).toHaveBeenCalledWith(Screens.SwapFinish, { id: 'swap-1' })
  })

  it('marks step 1 failed with nothing received, and offers no step 2', async () => {
    jest.mocked(receivedFromReceipt).mockReturnValue(BigInt(0))
    const result = await expectSaga(settleStep1, 'swap-1', HASH)
      .withReducer((state: any = {}, action) => ({
        ...state,
        twoStepSwap: reducer(state.twoStepSwap, action),
      }))
      .withState(stateWith([record()]))
      .provide([[receiptCall, { status: 'success', logs: [] }]])
      .run()
    expect((result.storeState as any).twoStepSwap.byId['swap-1'].status).toBe('failed')
    expect(navigate).not.toHaveBeenCalled()
  })

  it('stays pending when the receipt cannot be read yet', async () => {
    const result = await expectSaga(settleStep1, 'swap-1', HASH)
      .withReducer((state: any = {}, action) => ({
        ...state,
        twoStepSwap: reducer(state.twoStepSwap, action),
      }))
      .withState(stateWith([record()]))
      .provide([[receiptCall, throwError(new Error('timeout'))]])
      .run()
    expect((result.storeState as any).twoStepSwap.byId['swap-1']).toMatchObject({
      status: 'step1_pending',
      step1TxHash: HASH,
    })
  })

  it('forgets a step 1 cancelled before anything was sent', async () => {
    const result = await expectSaga(onSwapStopped, swapCancel('swap-1'))
      .withReducer((state: any = {}, action) => ({
        ...state,
        twoStepSwap: reducer(state.twoStepSwap, action),
      }))
      .withState(stateWith([record()]))
      .run()
    expect((result.storeState as any).twoStepSwap.byId).toEqual({})
  })

  it('settles a cancelled step 1 by its receipt when it was already broadcast', async () => {
    jest.mocked(receivedFromReceipt).mockReturnValue(BigInt(9_900_000))
    const result = await expectSaga(onSwapStopped, swapCancel('swap-1'))
      .withReducer((state: any = {}, action) => ({
        ...state,
        twoStepSwap: reducer(state.twoStepSwap, action),
      }))
      .withState(stateWith([record()], HASH))
      .provide([[receiptCall, { status: 'success', logs: [] }]])
      .run()
    expect((result.storeState as any).twoStepSwap.byId['swap-1']).toMatchObject({
      status: 'awaiting_step2',
      receivedAmount: '9900000',
    })
  })

  describe('step 2 sent', () => {
    const sent = (extra: Partial<TwoStepRecord> = {}) =>
      record({
        status: 'awaiting_step2',
        receivedAmount: '9900000',
        step2SwapId: 'swap-2',
        ...extra,
      })
    const withReducer = (state: any = {}, action: any) => ({
      ...state,
      twoStepSwap: reducer(state.twoStepSwap, action),
    })

    it('can be confirmed again when it never left the phone', async () => {
      const result = await expectSaga(onSwapStopped, swapCancel('swap-2'))
        .withReducer(withReducer)
        .withState(stateWith([sent()]))
        .run()
      const saved = (result.storeState as any).twoStepSwap.byId['swap-1']
      expect(saved.status).toBe('awaiting_step2')
      expect(saved.step2SwapId).toBeUndefined()
    })

    it('stays blocked while its receipt is unknown', async () => {
      const result = await expectSaga(onSwapStopped, swapCancel('swap-2'))
        .withReducer(withReducer)
        .withState(stateWith([sent({ step2TxHash: HASH })]))
        .provide([[receiptCall, throwError(new Error('timeout'))]])
        .run()
      expect((result.storeState as any).twoStepSwap.byId['swap-1'].step2SwapId).toBe('swap-2')
    })

    it('is removed when its receipt confirms, and offered again when it reverted', async () => {
      const ok = await expectSaga(settleStep2, 'swap-1', HASH)
        .withReducer(withReducer)
        .withState(stateWith([sent({ step2TxHash: HASH })]))
        .provide([[receiptCall, { status: 'success', logs: [] }]])
        .run()
      expect((ok.storeState as any).twoStepSwap.byId).toEqual({})
      const reverted = await expectSaga(settleStep2, 'swap-1', HASH)
        .withReducer(withReducer)
        .withState(stateWith([sent({ step2TxHash: HASH })]))
        .provide([[receiptCall, { status: 'reverted', logs: [] }]])
        .run()
      expect((reverted.storeState as any).twoStepSwap.byId['swap-1'].step2SwapId).toBeUndefined()
    })

    it('after a restart, keeps the in-flight hash on the record before settling', async () => {
      const result = await expectSaga(resumeTwoStep)
        .withReducer(withReducer)
        .withState({
          ...stateWith([sent()]),
          transactionInFlight: {
            byFlow: { 'swap-swap-2': { flowId: 'swap-swap-2', pollContext: { hash: HASH } } },
          },
        } as any)
        .provide([[receiptCall, new Promise(() => undefined)]])
        .silentRun(50)
      expect((result.storeState as any).twoStepSwap.byId['swap-1'].step2TxHash).toBe(HASH)
    })

    it('after a restart, with no hash anywhere, is never offered again', async () => {
      const result = await expectSaga(resumeTwoStep)
        .withReducer(withReducer)
        .withState(stateWith([sent()]))
        .run()
      expect((result.storeState as any).twoStepSwap.byId['swap-1'].step2SwapId).toBe('swap-2')
    })
  })

  it('removes the record once step 2 confirms', async () => {
    const result = await expectSaga(twoStepSwapSaga)
      .withReducer((state: any = {}, action) => ({
        ...state,
        twoStepSwap: reducer(state.twoStepSwap, action),
      }))
      .withState(
        stateWith([
          record({ status: 'awaiting_step2', receivedAmount: '9900000', step2SwapId: 'swap-2' }),
        ])
      )
      .dispatch(
        swapSuccess({
          swapId: 'swap-2',
          fromTokenId: networkConfig.usdtTokenId,
          toTokenId: networkConfig.copmTokenId,
          transactionHash: HASH,
          networkId: networkConfig.defaultNetworkId,
        })
      )
      .silentRun(50)
    expect((result.storeState as any).twoStepSwap.byId).toEqual({})
  })

  it('after a restart, settles a step 1 by the broadcast hash and never signs it again', async () => {
    jest.mocked(receivedFromReceipt).mockReturnValue(BigInt(9_900_000))
    const result = await expectSaga(resumeTwoStep)
      .withReducer((state: any = {}, action) => ({
        ...state,
        twoStepSwap: reducer(state.twoStepSwap, action),
      }))
      .withState(stateWith([record()], HASH))
      .provide([[receiptCall, { status: 'success', logs: [] }]])
      .silentRun(50)
    expect((result.storeState as any).twoStepSwap.byId['swap-1'].status).toBe('awaiting_step2')
  })

  it('after a restart, a step 1 with no hash anywhere gets no step 2', async () => {
    const result = await expectSaga(resumeTwoStep)
      .withReducer((state: any = {}, action) => ({
        ...state,
        twoStepSwap: reducer(state.twoStepSwap, action),
      }))
      .withState(stateWith([record(), record({ id: 'swap-9', status: 'failed' })]))
      .silentRun(50)
    const byId = (result.storeState as any).twoStepSwap.byId
    expect(byId['swap-1'].status).toBe('failed')
    expect(byId['swap-9']).toBeUndefined()
  })
})
