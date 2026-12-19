import { expectSaga } from 'redux-saga-test-plan'
import { select } from 'redux-saga/effects'
import { showMessage } from 'src/alert/actions'
import { swapWithPin } from 'src/swap/pinGate'
import { swapCancel } from 'src/swap/slice'
import { unlockWallet } from 'src/tucopramp/unlock'
import { walletAddressSelector } from 'src/web3/selectors'
import { put } from 'typed-redux-saga'

jest.mock('src/tucopramp/unlock')

const WALLET = '0x0000000000000000000000000000000000007e57'

function swapAction(leg = false) {
  return {
    type: 'swap/swapStart',
    payload: {
      swapId: 'swap-1',
      ...(leg && { suppressSuccessNavigation: true, suppressStandbyDispatch: true }),
    },
  } as any
}

function* worker(action: any) {
  yield* put({ type: 'test/ran', payload: action.payload.swapId })
}

describe('swapWithPin', () => {
  beforeEach(() => jest.clearAllMocks())

  it('runs the swap once the PIN unlocks the wallet', async () => {
    jest.mocked(unlockWallet).mockResolvedValue(true)
    await expectSaga(swapWithPin(worker), swapAction())
      .provide([[select(walletAddressSelector), WALLET]])
      .put({ type: 'test/ran', payload: 'swap-1' })
      .run()
    expect(unlockWallet).toHaveBeenCalledTimes(1)
  })

  it('puts the swap back to idle and never runs it when the PIN is cancelled', async () => {
    jest.mocked(unlockWallet).mockResolvedValue(false)
    await expectSaga(swapWithPin(worker), swapAction())
      .provide([[select(walletAddressSelector), WALLET]])
      .put(swapCancel('swap-1'))
      .put(showMessage('rampPin.needed'))
      .not.put.like({ action: { type: 'test/ran' } })
      .run()
  })

  it('does not ask again for a leg of a Dolares multi-swap', async () => {
    await expectSaga(swapWithPin(worker), swapAction(true))
      .put({ type: 'test/ran', payload: 'swap-1' })
      .run()
    expect(unlockWallet).not.toHaveBeenCalled()
  })
})
