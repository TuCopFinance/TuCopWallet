import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { dynamic } from 'redux-saga-test-plan/providers'
import { call } from 'redux-saga/effects'
import { Withdrawal } from 'src/bridgeramp/api'
import { USDC_ADDRESS_CELO } from 'src/bridgeramp/mentoRouter'
import { bridgeRampWithdrawSelector } from 'src/bridgeramp/selectors'
import { swapBroadcast, swapConfirmed, swapFailed, swapSubmitting } from 'src/bridgeramp/slice'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import { Network, TokenTransactionTypeV2 } from 'src/transactions/types'
import {
  sendUsdcToBridgeWithdrawal,
  sendUsdcToBridgeWithdrawalSaga,
  usdcSendFlowId,
  usdcToBaseUnits,
} from 'src/usdcramp/saga'
import { publicClient } from 'src/viem'
import { prepareERC20TransferTransaction } from 'src/viem/prepareTransactions'
import { sendPreparedTransactions } from 'src/viem/saga'
import { clearFlow, findRecordByIndexSelector } from 'src/viem/sentTransactionLog'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

jest.mock('src/utils/Logger')
jest.mock('src/sentry/captureBusinessError', () => ({ captureBusinessError: jest.fn() }))

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'
const DEPOSIT = '0xe2d21f9bd38d4555c340395d31af39ee3b11a995'
const NOW = 1_791_600_000

const withdrawal: Withdrawal = {
  id: 'wdr_1',
  product: 'withdraw',
  status: 'active',
  destination_id: 'dst_1',
  deposit: {
    address: DEPOSIT,
    chain: 'eip155:42220',
    asset: 'USDC',
    token_contract: USDC_ADDRESS_CELO,
    minimum_destination_amount: { amount: '4000.00', asset: 'COP' },
  },
  fee_bps: 150,
  return_address: null,
  created_at: '2026-12-01T00:00:00Z',
}

function reviewState(overrides: Partial<Withdrawal['deposit']> = {}) {
  return {
    status: 'review',
    withdrawal: { ...withdrawal, deposit: { ...withdrawal.deposit, ...overrides } },
    attemptId: 'att-1',
  }
}

const usdcToken = {
  tokenId: networkConfig.usdcTokenId,
  address: USDC_ADDRESS_CELO,
  decimals: 6,
}

const preparedPossible = {
  type: 'possible',
  transactions: [{ from: USER, to: USDC_ADDRESS_CELO, data: '0x', gas: BigInt(60000) }],
  feeCurrency: usdcToken,
}

const FLOW = usdcSendFlowId('wdr_1', 'att-1')

function baseProviders(withdraw: object) {
  return [
    [matchers.select(bridgeRampWithdrawSelector), withdraw],
    [matchers.select.selector(findRecordByIndexSelector), undefined],
    [matchers.select(walletAddressSelector), USER],
    [matchers.select.selector(tokensByIdSelector), { [networkConfig.usdcTokenId]: usdcToken }],
    [matchers.select.selector(feeCurrenciesSelector), [usdcToken]],
  ] as any[]
}

describe('usdcToBaseUnits', () => {
  it.each([
    ['10', '10000000'],
    ['0.5', '500000'],
    ['1,25', '1250000'],
    ['3.123456', '3123456'],
  ])('%s -> %s', (input, expected) => {
    expect(usdcToBaseUnits(input)).toBe(expected)
  })

  it.each(['', '0', '-1', 'abc', '1.1234567', '1.2.3'])('rejects %p', (input) => {
    expect(usdcToBaseUnits(input)).toBeNull()
  })
})

describe('sendUsdcToBridgeWithdrawalSaga', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000)
  })

  it('transfers USDC to the withdrawal address and confirms', async () => {
    const standby = jest.fn()
    await expectSaga(
      sendUsdcToBridgeWithdrawalSaga,
      sendUsdcToBridgeWithdrawal({ amount: '10000000' })
    )
      .provide([
        ...baseProviders(reviewState()),
        [matchers.call.fn(prepareERC20TransferTransaction), preparedPossible],
        [
          matchers.call.fn(sendPreparedTransactions),
          dynamic(({ args: [, , handlers, , flowId] }) => {
            expect(flowId).toBe(FLOW)
            standby(handlers[0]('0xabc', 'fee-token'))
            return ['0xabc']
          }),
        ],
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], { hash: '0xabc' }),
          { status: 'success' },
        ],
      ])
      .call.like({
        fn: prepareERC20TransferTransaction,
        args: [
          {
            fromWalletAddress: USER,
            toWalletAddress: DEPOSIT,
            sendToken: usdcToken,
            amount: BigInt(10_000_000),
            feeCurrencies: [usdcToken],
          },
        ],
      })
      .put(
        swapSubmitting({
          flowId: FLOW,
          direction: 'copmToUsdc',
          amountIn: '10000000',
          quotedAmountOut: '10000000',
          recipient: DEPOSIT,
        })
      )
      .put(swapBroadcast({ approveTxHash: null, swapTxHash: '0xabc' }))
      .put(clearFlow({ flowId: FLOW }))
      .put(swapConfirmed({ confirmedAt: NOW }))
      .run()

    expect(standby.mock.calls[0][0]).toMatchObject({
      type: TokenTransactionTypeV2.Sent,
      amount: { value: '-10', tokenId: networkConfig.usdcTokenId },
      address: DEPOSIT,
      transactionHash: '0xabc',
    })
  })

  it('refuses an address that does not take USDC on Celo, signing nothing', async () => {
    await expectSaga(sendUsdcToBridgeWithdrawalSaga, sendUsdcToBridgeWithdrawal({ amount: '1' }))
      .provide(baseProviders(reviewState({ chain: 'eip155:8453' })))
      .put(swapFailed({ code: 'invalid_recipient' }))
      .not.call.fn(sendPreparedTransactions)
      .run()
  })

  it('fails with insufficient_gas when the fee cannot be paid', async () => {
    await expectSaga(sendUsdcToBridgeWithdrawalSaga, sendUsdcToBridgeWithdrawal({ amount: '1' }))
      .provide([
        ...baseProviders(reviewState()),
        [
          matchers.call.fn(prepareERC20TransferTransaction),
          { type: 'not-enough-balance-for-gas', feeCurrencies: [] },
        ],
      ])
      .put(swapFailed({ code: 'insufficient_gas' }))
      .not.call.fn(sendPreparedTransactions)
      .run()
  })

  it('reports a mined revert', async () => {
    await expectSaga(sendUsdcToBridgeWithdrawalSaga, sendUsdcToBridgeWithdrawal({ amount: '1' }))
      .provide([
        ...baseProviders(reviewState()),
        [matchers.call.fn(prepareERC20TransferTransaction), preparedPossible],
        [matchers.call.fn(sendPreparedTransactions), ['0xdef']],
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], { hash: '0xdef' }),
          { status: 'reverted' },
        ],
      ])
      .put(swapFailed({ code: 'reverted' }))
      .not.put(swapConfirmed({ confirmedAt: NOW }))
      .run()
  })

  it('does nothing unless a withdrawal is under review', async () => {
    await expectSaga(sendUsdcToBridgeWithdrawalSaga, sendUsdcToBridgeWithdrawal({ amount: '1' }))
      .provide(baseProviders({ status: 'awaiting_payout', withdrawal, attemptId: 'att-1' }))
      .not.put.like({ action: { type: swapSubmitting.type } })
      .run()
  })
})
