import { expectSaga } from 'redux-saga-test-plan'
import { select } from 'redux-saga/effects'
import { neeruPositionsSelector } from 'src/earn/neeru/selectors'
import { closePositionCancel, closePositionStart, emergencyCloseStart } from 'src/earn/neeru/slice'
import {
  closePositionPinReason,
  depositPinReason,
  emergencyClosePinReason,
  undoClosePositionStart,
  undoDepositStart,
  undoWithdrawStart,
  withdrawPinReason,
} from 'src/earn/pinReasons'
import { depositCancel, depositStart, withdrawCancel, withdrawStart } from 'src/earn/slice'
import { COPM_TOKEN_ID_MAINNET } from 'src/web3/networkConfig'
import { mockEarnPositions } from 'test/values'

const pool = mockEarnPositions[0]

describe('earn PIN reasons', () => {
  it('names a Pesos investment in COP$', () => {
    const action = depositStart({
      amount: '100000',
      preparedTransactions: [],
      pool,
      mode: 'deposit',
      fromTokenId: COPM_TOKEN_ID_MAINNET,
      fromTokenAmount: '100000',
    })
    expect(depositPinReason(action)).toEqual('pinReason.invest, {"amount":"COP$100,000"}')
  })

  it('names a dollar investment in US$', () => {
    const action = depositStart({
      amount: '25',
      preparedTransactions: [],
      pool,
      mode: 'swap-deposit',
      fromTokenId: 'celo-alfajores:0xusdc',
      fromTokenAmount: '25',
    })
    expect(depositPinReason(action)).toEqual('pinReason.invest, {"amount":"US$25.00"}')
  })

  it('keeps the default PIN screen when the withdraw amount is unknown', () => {
    const action = withdrawStart({
      pool,
      preparedTransactions: [],
      rewardsTokens: [],
      mode: 'exit',
    })
    expect(withdrawPinReason(action)).toBeUndefined()
  })

  it('names the payout of a Pesos position from the backend total', async () => {
    const positions = [
      { positionId: '7', amount: '50000', currentPayoutIfClosed: { total: '50400' } },
    ]
    await expectSaga(closePositionPinReason, closePositionStart({ positionId: '7' }))
      .provide([[select(neeruPositionsSelector), positions]])
      .returns('pinReason.withdraw, {"amount":"COP$50,400"}')
      .run()
    await expectSaga(emergencyClosePinReason, emergencyCloseStart({ positionId: '7' }))
      .provide([[select(neeruPositionsSelector), positions]])
      .returns('pinReason.withdraw, {"amount":"COP$50,000"}')
      .run()
    await expectSaga(closePositionPinReason, closePositionStart({ positionId: 'missing' }))
      .provide([[select(neeruPositionsSelector), positions]])
      .returns(undefined)
      .run()
  })

  it('undoes the loading status the start action set', async () => {
    await expectSaga(undoDepositStart).put(depositCancel()).run()
    await expectSaga(undoWithdrawStart).put(withdrawCancel()).run()
    await expectSaga(undoClosePositionStart).put(closePositionCancel()).run()
  })
})
