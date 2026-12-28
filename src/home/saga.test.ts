import { expectSaga } from 'redux-saga-test-plan'
import { call, put } from 'redux-saga/effects'
import { refreshAllBalances, setLoading } from 'src/home/actions'
import { refreshBalancesOnReconnect, withLoading } from 'src/home/saga'
import { setNetworkConnectivity } from 'src/networkInfo/actions'

beforeAll(() => {
  jest.useRealTimers()
})

describe('withLoading Saga', () => {
  test('sets Loading on/off while calling fn', async () => {
    const fn = () => true
    const res = await expectSaga(withLoading(fn)).run()

    expect(res.allEffects).toEqual([put(setLoading(true)), call(fn), put(setLoading(false))])
  })

  test('returns the fn results', () =>
    expectSaga(withLoading(async () => ({ hello: 'world' })))
      .returns({ hello: 'world' })
      .run())

  test('sets Loading off on fn Error', async () => {
    await expect(
      expectSaga(
        withLoading(() => {
          throw new Error()
        })
      )
        .put(setLoading(false))
        .run()
    ).rejects.toEqual(expect.any(Error))
  })
})

describe('refreshBalancesOnReconnect', () => {
  const withConnected = (connected: boolean, error = false) =>
    ({ networkInfo: { connected }, tokens: { error } }) as any

  it('refreshes balances when the connection comes back', async () => {
    const { effects } = await expectSaga(refreshBalancesOnReconnect)
      .withState(withConnected(false))
      .dispatch(setNetworkConnectivity(true))
      .silentRun(50)
    expect(effects.put).toEqual([put(refreshAllBalances())])
  })

  it('does not refresh while the connection stays up or when it drops', async () => {
    const { effects } = await expectSaga(refreshBalancesOnReconnect)
      .withState(withConnected(true))
      .dispatch(setNetworkConnectivity(true))
      .dispatch(setNetworkConnectivity(false))
      .silentRun(50)
    expect(effects.put).toBeUndefined()
  })

  it('refreshes again after the next drop and return', async () => {
    const { effects } = await expectSaga(refreshBalancesOnReconnect)
      .withState(withConnected(true))
      .dispatch(setNetworkConnectivity(false))
      .dispatch(setNetworkConnectivity(true))
      .dispatch(setNetworkConnectivity(false))
      .dispatch(setNetworkConnectivity(true))
      .silentRun(50)
    expect(effects.put).toEqual([put(refreshAllBalances()), put(refreshAllBalances())])
  })

  it('tries again on a later online event while the balances still failed', async () => {
    const { effects } = await expectSaga(refreshBalancesOnReconnect)
      .withState(withConnected(true, true))
      .dispatch(setNetworkConnectivity(true))
      .silentRun(50)
    expect(effects.put).toEqual([put(refreshAllBalances())])
  })
})
