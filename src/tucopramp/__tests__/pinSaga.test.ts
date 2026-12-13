import { expectSaga } from 'redux-saga-test-plan'
import { showMessage } from 'src/alert/actions'
import { isCancelledPin } from 'src/sentry/captureBusinessError'
import { withPin } from 'src/tucopramp/pinSaga'
import { unlockWallet } from 'src/tucopramp/unlock'
import { walletAddressSelector } from 'src/web3/selectors'
import { put } from 'typed-redux-saga'
import { select } from 'redux-saga/effects'
import * as matchers from 'redux-saga-test-plan/matchers'

jest.mock('src/tucopramp/unlock')

const WALLET = '0x0000000000000000000000000000000000007e57'
const action = { type: 'test/submit', payload: { amount: '150000' } }

function* worker(a: typeof action) {
  yield* put({ type: 'test/ran', payload: a.payload })
}

describe('withPin', () => {
  beforeEach(() => jest.clearAllMocks())

  it('runs the saga once the wallet is unlocked', async () => {
    jest.mocked(unlockWallet).mockResolvedValue(true)

    await expectSaga(withPin(worker), action)
      .provide([[select(walletAddressSelector), WALLET]])
      .put({ type: 'test/ran', payload: action.payload })
      .not.put(showMessage('rampPin.needed'))
      .run()
    expect(unlockWallet).toHaveBeenCalledWith(WALLET, undefined)
  })

  it('passes the reason to the PIN screen and undoes the start when cancelled', async () => {
    jest.mocked(unlockWallet).mockResolvedValue(false)
    const reason = (a: typeof action) => `invest ${a.payload.amount}`
    function* onCancel() {
      yield* put({ type: 'test/undo' })
    }

    await expectSaga(withPin(worker, { reason, onCancel }), action)
      .provide([[select(walletAddressSelector), WALLET]])
      .put({ type: 'test/undo' })
      .put(showMessage('rampPin.needed'))
      .not.put.like({ action: { type: 'test/ran' } })
      .run()
    expect(unlockWallet).toHaveBeenCalledWith(WALLET, 'invest 150000')
  })

  it('does not undo anything when the wallet unlocks', async () => {
    jest.mocked(unlockWallet).mockResolvedValue(true)
    function* onCancel() {
      yield* put({ type: 'test/undo' })
    }

    await expectSaga(withPin(worker, { onCancel }), action)
      .provide([[select(walletAddressSelector), WALLET]])
      .put({ type: 'test/ran', payload: action.payload })
      .not.put({ type: 'test/undo' })
      .run()
  })

  it('does not run the saga and shows a notice when the PIN is cancelled', async () => {
    jest.mocked(unlockWallet).mockResolvedValue(false)

    await expectSaga(withPin(worker), action)
      .provide([[select(walletAddressSelector), WALLET]])
      .put(showMessage('rampPin.needed'))
      .not.put.like({ action: { type: 'test/ran' } })
      .run()
  })

  it('lets the saga report a missing wallet itself', async () => {
    await expectSaga(withPin(worker), action)
      .provide([[matchers.select(walletAddressSelector), null]])
      .put({ type: 'test/ran', payload: action.payload })
      .run()
    expect(unlockWallet).not.toHaveBeenCalled()
  })
})

describe('isCancelledPin', () => {
  it('tells a cancelled PIN apart from real failures, also when wrapped in an Error', () => {
    expect(isCancelledPin('CANCELLED_PIN_INPUT')).toBe(true)
    expect(isCancelledPin(new Error('CANCELLED_PIN_INPUT'))).toBe(true)
    expect(isCancelledPin(new Error('network down'))).toBe(false)
    expect(isCancelledPin(undefined)).toBe(false)
  })
})
