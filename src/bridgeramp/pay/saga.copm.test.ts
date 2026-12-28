import BigNumber from 'bignumber.js'
import { expectSaga } from 'redux-saga-test-plan'
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, erc20Abi } from 'viem'
import { USDC_ADDRESS_CELO } from 'src/bridgeramp/mentoRouter'
import * as payApi from 'src/bridgeramp/pay/api'
import { Payment, PayQuote } from 'src/bridgeramp/pay/api'
import {
  payRequestQuote,
  paySend,
  requestQuoteSaga,
  resumePaymentSaga,
  sendSaga,
} from 'src/bridgeramp/pay/saga'
import { getPayState, resetPayState, updatePayState } from 'src/bridgeramp/pay/store'
import { ensurePartySession } from 'src/bridgeramp/saga'
import { bridgeRampPendingPaymentSelector } from 'src/bridgeramp/selectors'
import { payPendingCleared, payPendingSaved, payRecordDropped } from 'src/bridgeramp/slice'
import { CopmSwapError, copmInOfRefusal, quoteCopmForExactUsdc } from 'src/swap/copmToExactUsdc'
import { LossOffer, SwapLossNeedsAcceptanceError } from 'src/swap/quoteGuards'
import { PERMIT2, UNISWAP_UNIVERSAL_ROUTER } from 'src/swap/swapContracts'
import { signAndBuildUniswapV4SwapTx } from 'src/swap/uniswapV4Saga'
import { Network } from 'src/transactions/types'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import { withLiveSpendBalances } from 'src/viem/feeCurrencyAtSend'
import { prepareERC20TransferTransaction } from 'src/viem/prepareTransactions'
import { sendPreparedTransactions, UnresolvedTransactionError } from 'src/viem/saga'
import {
  clearFlow,
  findRecordByIndexSelector,
  sentLogByFlowSelector,
} from 'src/viem/sentTransactionLog'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

jest.mock('src/swap/referencePrices', () => ({
  swapReferencePricesSelector: () => ({ goldPriceUsd: null, goldPriceFetchedAt: null }),
}))
jest.mock('src/utils/Logger')
jest.mock('src/sentry/captureBusinessError', () => ({ captureBusinessError: jest.fn() }))
jest.mock('src/swap/copmToExactUsdc', () => ({
  ...jest.requireActual('src/swap/copmToExactUsdc'),
  quoteCopmForExactUsdc: jest.fn(),
  copmInOfRefusal: jest.fn(() => null),
}))
jest.mock('src/swap/swapQuoteRequest', () => ({
  ...jest.requireActual('src/swap/swapQuoteRequest'),
  canSendAcceptedLoss: () => true,
}))
jest.mock('src/bridgeramp/pay/api', () => ({
  paymentOutcome: (...args: any[]) =>
    jest.requireActual('src/bridgeramp/pay/api').paymentOutcome(...args),
  quoteUsdcToSend: (...args: any[]) =>
    jest.requireActual('src/bridgeramp/pay/api').quoteUsdcToSend(...args),
  createThirdPartyDestination: jest.fn(),
  getPayDestination: jest.fn(),
  confirmPayDestination: jest.fn(),
  createPayQuote: jest.fn(),
  createPayment: jest.fn(),
  getPayment: jest.fn(),
  cancelPayment: jest.fn(),
}))

const api = jest.mocked(payApi)
const quoteCopm = jest.mocked(quoteCopmForExactUsdc)
const refusedIn = jest.mocked(copmInOfRefusal)
const OFFER: LossOffer = {
  totalBps: 720,
  percent: '7.2',
  side: 'sell',
  amount: '14400',
  receive: '49.5',
}

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'
const DEPOSIT = '0xe2d21f9bd38d4555c340395d31af39ee3b11a995'
const ROUTER = '0xce16f69375520ab01377ce7b88f5ba8c48f8d666'
const SWAP_FLOW = 'bridgeramppay-copm-pay_1'
const PAY_FLOW = 'bridgeramppay-pay_1'

const usdcToken = {
  tokenId: networkConfig.usdcTokenId,
  address: USDC_ADDRESS_CELO,
  decimals: 6,
  balance: new BigNumber(0),
}
const copmToken = {
  tokenId: networkConfig.copmTokenId,
  address: networkConfig.copmTokenId.split(':')[1],
  decimals: 18,
  balance: new BigNumber(1_000_000),
  priceUsd: new BigNumber('0.00025'),
}

function reviewQuote(): PayQuote {
  return {
    id: 'qt_1',
    product: 'pay',
    destination_id: 'dst_1',
    destination_amount: { amount: '200000.00', asset: 'COP' },
    source_amount: { amount: '50.00', asset: 'USDC' },
    fees: {},
    total_amount: { amount: '50.00', asset: 'USDC' },
    rate: { value: '4000', base: 'USDC', quote: 'COP' },
    expires_at: new Date(Date.now() + 120_000).toISOString(),
    created_at: new Date().toISOString(),
  }
}

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'pay_1',
    product: 'pay',
    status: 'awaiting_funds',
    quote_id: 'qt_1',
    destination_id: 'dst_1',
    destination_amount: { amount: '200000.00', asset: 'COP' },
    source_amount: { amount: '50.00', asset: 'USDC' },
    total_amount: { amount: '50.00', asset: 'USDC' },
    deposit: {
      address: DEPOSIT,
      chain: 'eip155:42220',
      asset: 'USDC',
      token_contract: USDC_ADDRESS_CELO,
      amount: { amount: '50.00', asset: 'USDC' },
    },
    return_address: USER,
    error_code: null,
    created_at: '2026-12-10T00:00:00Z',
    updated_at: '2026-12-10T00:00:00Z',
    ...overrides,
  }
}

function usdcTransferLog(value: bigint) {
  return {
    address: USDC_ADDRESS_CELO,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: 'Transfer',
      args: { from: ROUTER, to: USER },
    }),
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  }
}

const plan = {
  copmIn: BigInt('206000000000000000000000'),
  minUsdcOut: BigInt(51_000_000),
  allowanceTarget: ROUTER,
  transactions: [
    { from: USER, to: copmToken.address },
    { from: USER, to: ROUTER },
  ],
  feeCurrency: copmToken,
}

interface Options {
  // Live USDC before the swap and after it.
  usdcBefore: number
  usdcAfter?: number
  swapReceipt?: 'success' | 'reverted' | 'timeout'
  transferPossible?: boolean
  // approveOnly: the app died after the approve left and before the swap did.
  swapLog?: { flowId: string; records: any[]; approveOnly?: boolean } | null
}

// What the sagas signed and prepared, in order.
let sent: string[] = []
let sentSwapTxs: any[] = []
const BUILT_SWAP_DATA = '0x3593564c00'
let transfers: any[] = []

function providers({
  usdcBefore,
  usdcAfter = usdcBefore,
  swapReceipt = 'success',
  swapLog,
  transferPossible = true,
}: Options) {
  let swapped = false
  return {
    call(effect: any, next: () => any) {
      if (effect.fn && effect.fn.name === 'delayP') return undefined
      if (effect.fn === ensurePartySession) return 'tps_1'
      if (effect.fn === signAndBuildUniswapV4SwapTx) {
        return { from: USER, to: UNISWAP_UNIVERSAL_ROUTER, data: BUILT_SWAP_DATA, value: BigInt(0) }
      }
      if (effect.fn === withLiveSpendBalances) {
        const spend = effect.args[0].spendToken
        const balance =
          spend.tokenId === networkConfig.usdcTokenId
            ? new BigNumber(swapped || (swapLog && !swapLog.approveOnly) ? usdcAfter : usdcBefore)
            : spend.balance
        return { spendToken: { ...spend, balance }, feeCurrencies: effect.args[0].feeCurrencies }
      }
      if (effect.fn === prepareERC20TransferTransaction) {
        transfers.push(effect.args[0])
        if (!transferPossible) return { type: 'not-enough-balance-for-gas', feeCurrencies: [] }
        return { type: 'possible', transactions: [{ from: USER, to: USDC_ADDRESS_CELO }] }
      }
      if (effect.fn === sendPreparedTransactions) {
        sent.push(effect.args[4])
        if (effect.args[4] === SWAP_FLOW) {
          sentSwapTxs = effect.args[0]
          swapped = true
          return ['0xapprove', '0xswap']
        }
        return ['0xabc']
      }
      if (effect.args?.[0]?.hash === '0xswap') {
        if (swapReceipt === 'timeout') throw new Error('timed out')
        return {
          status: swapReceipt,
          to: ROUTER,
          logs: [usdcTransferLog(BigInt((usdcAfter - usdcBefore) * 1_000_000))],
        }
      }
      if (effect.args?.[0]?.hash === '0xapprove') {
        return { status: 'success', to: copmToken.address, logs: [] }
      }
      if (effect.args?.[0]?.hash === '0xabc') return { status: 'success' }
      return next()
    },
    select(effect: any, next: () => any) {
      if (effect.selector === walletAddressSelector) return USER
      if (effect.selector === findRecordByIndexSelector) return undefined
      if (effect.selector === sentLogByFlowSelector) {
        return swapLog && effect.args[0] === swapLog.flowId ? swapLog.records : undefined
      }
      if (effect.selector === tokensByIdSelector) {
        return {
          [networkConfig.usdcTokenId]: usdcToken,
          [networkConfig.copmTokenId]: copmToken,
        }
      }
      if (effect.selector === feeCurrenciesSelector) return [usdcToken]
      return next()
    },
  }
}

function review(funding: 'usdc' | 'copm') {
  updatePayState({ step: 'review', quote: reviewQuote(), usdc: '50', funding })
}

function sentFlows() {
  return sent
}

beforeEach(() => {
  jest.clearAllMocks()
  sent = []
  sentSwapTxs = []
  transfers = []
  resetPayState()
  quoteCopm.mockResolvedValue(plan as any)
  refusedIn.mockReturnValue(null)
})

describe('paying with pesos', () => {
  it('pays with USDC only when USDC is chosen, as today', async () => {
    review('usdc')
    api.createPayment.mockResolvedValue(payment())
    api.getPayment
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(payment({ status: 'completed' }))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 100 }))
      .run()
    expect(quoteCopm).not.toHaveBeenCalled()
    expect(sentFlows()).toEqual([PAY_FLOW])
    expect(getPayState().step).toBe('done')
  })

  it('swaps COPm for the whole deposit when there are no dollars, then sends it', async () => {
    review('copm')
    api.createPayment.mockResolvedValue(payment())
    api.getPayment
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(payment({ status: 'completed' }))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0, usdcAfter: 51 }))
      .put.like({ action: { type: payPendingSaved.type, payload: { paymentId: 'pay_1' } } })
      .put(clearFlow({ flowId: SWAP_FLOW }))
      .run()
    expect(quoteCopm).toHaveBeenCalledWith(
      expect.objectContaining({ walletAddress: USER, usdcOut: BigInt(50_050_000) })
    )
    // Swap first, then the exact deposit from the wallet.
    expect(sentFlows()).toEqual([SWAP_FLOW, PAY_FLOW])
    expect(transfers[0]).toMatchObject({
      toWalletAddress: DEPOSIT,
      amount: BigInt(50_000_000),
    })
    expect(getPayState().step).toBe('done')
    expect(api.cancelPayment).not.toHaveBeenCalled()
  })

  it('pays with pesos from a wallet without code through one Permit2 signature', async () => {
    const copmIn = plan.copmIn
    quoteCopm.mockResolvedValue({
      ...plan,
      allowanceTarget: PERMIT2,
      transactions: [
        {
          from: USER,
          to: copmToken.address,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [PERMIT2, copmIn],
          }),
        },
        { from: USER, to: UNISWAP_UNIVERSAL_ROUTER, data: '0x', gas: BigInt(650000) },
      ],
      permit2: {
        typedData: {
          domain: {
            name: 'Permit2',
            chainId: networkConfig.viemChain[Network.Celo].id,
            verifyingContract: PERMIT2,
          },
          types: {},
          primaryType: 'PermitSingle',
          message: {
            details: { token: copmToken.address, amount: copmIn.toString() },
            spender: UNISWAP_UNIVERSAL_ROUTER,
          },
        },
        existingAllowance: { amount: '0', expiration: 0, nonce: 0 },
        buildTxUrl: '/api/swap/build-tx',
        buildTxRequest: {
          route: 'v4_v3',
          userAddress: USER,
          sellAmount: copmIn.toString(),
          minBuyAmount: plan.minUsdcOut.toString(),
          deadline: '1',
          permitToken: copmToken.address,
          permitAmount: copmIn.toString(),
          permitExpiration: 1,
          permitNonce: 0,
          permitSigDeadline: '1',
        },
      },
    } as any)
    review('copm')
    api.createPayment.mockResolvedValue(payment())
    api.getPayment
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(payment({ status: 'completed' }))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0, usdcAfter: 51 }))
      .run()
    expect(sentFlows()).toEqual([SWAP_FLOW, PAY_FLOW])
    expect(sentSwapTxs).toHaveLength(2)
    expect(sentSwapTxs[1]).toMatchObject({
      to: UNISWAP_UNIVERSAL_ROUTER,
      data: BUILT_SWAP_DATA,
      gas: '650000',
    })
    expect(transfers[0]).toMatchObject({ toWalletAddress: DEPOSIT, amount: BigInt(50_000_000) })
    expect(getPayState().step).toBe('done')
  })

  it('swaps only what the dollars do not cover', async () => {
    review('copm')
    api.createPayment.mockResolvedValue(payment())
    api.getPayment
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(payment({ status: 'completed' }))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 20, usdcAfter: 50.5 }))
      .run()
    expect(quoteCopm).toHaveBeenCalledWith(expect.objectContaining({ usdcOut: BigInt(30_050_000) }))
    expect(sentFlows()).toEqual([SWAP_FLOW, PAY_FLOW])
    expect(getPayState().step).toBe('done')
  })

  it('does not swap when the dollars already cover the payment', async () => {
    review('copm')
    api.createPayment.mockResolvedValue(payment())
    api.getPayment
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(payment({ status: 'completed' }))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 80 }))
      .run()
    expect(quoteCopm).not.toHaveBeenCalled()
    expect(sentFlows()).toEqual([PAY_FLOW])
  })

  it('asks for the pesos route at the review and shows no review without one', async () => {
    updatePayState({
      step: 'amount',
      funding: 'copm',
      destination: { id: 'dest_1', key_masked: '@ro***' } as any,
      effectiveRate: '4000',
    })
    quoteCopm.mockRejectedValue(new CopmSwapError('no_route', 'no quote covers the USDC'))
    api.createPayQuote.mockResolvedValue(reviewQuote())
    await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '50', idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0 }))
      .run()
    expect(quoteCopm).toHaveBeenCalledTimes(1)
    expect(api.createPayment).not.toHaveBeenCalled()
    expect(getPayState()).toMatchObject({
      step: 'amount',
      quote: null,
      busy: false,
      error: { scope: 'quote', code: 'copm_unavailable' },
    })
  })

  it.each([
    ['amount_too_large', 'copm_too_large'],
    ['loss_too_large', 'copm_loss_too_large'],
  ])('says why when the pesos are refused for %s', async (detail, code) => {
    updatePayState({
      step: 'amount',
      funding: 'copm',
      destination: { id: 'dest_1', key_masked: '@ro***' } as any,
      effectiveRate: '4000',
    })
    quoteCopm.mockRejectedValue(
      new Error(`{"code":"swap_unavailable","reason_detail":"${detail}"}`)
    )
    api.createPayQuote.mockResolvedValue(reviewQuote())
    await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '50', idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0 }))
      .run()
    expect(api.createPayment).not.toHaveBeenCalled()
    expect(getPayState()).toMatchObject({ step: 'amount', error: { scope: 'quote', code } })
  })

  describe('a loss the person may accept', () => {
    const onAmount = () =>
      updatePayState({
        step: 'amount',
        funding: 'copm',
        destination: { id: 'dest_1', key_masked: '@ro***' } as any,
        effectiveRate: '4000',
      })
    const needsAcceptance = (offer: LossOffer) => {
      refusedIn.mockReturnValue(BigInt('200000000000000000000000'))
      return new SwapLossNeedsAcceptanceError(offer, 'squid', 'cost 7.2%')
    }

    it('offers the loss instead of only refusing', async () => {
      onAmount()
      quoteCopm.mockRejectedValue(needsAcceptance(OFFER))
      api.createPayQuote.mockResolvedValue(reviewQuote())
      await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '50', idempotencyKey: 'k' }))
        .provide(providers({ usdcBefore: 0 }))
        .run()
      expect(quoteCopm.mock.calls[0][0].acceptedLossBps).toBeUndefined()
      expect(api.createPayment).not.toHaveBeenCalled()
      expect(getPayState()).toMatchObject({
        step: 'amount',
        error: { scope: 'quote', code: 'copm_too_large' },
        copmLossOffer: OFFER,
        copmAcceptedLoss: null,
        copmLossChanged: false,
      })
    })

    it('asks again with the accepted figure and reaches the review', async () => {
      onAmount()
      updatePayState({ copmAcceptedLoss: OFFER })
      quoteCopm.mockResolvedValue(plan as any)
      api.createPayQuote.mockResolvedValue(reviewQuote())
      await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '50', idempotencyKey: 'k' }))
        .provide(providers({ usdcBefore: 0 }))
        .run()
      expect(quoteCopm.mock.calls[0][0].acceptedLossBps).toBe(720)
      expect(getPayState()).toMatchObject({
        step: 'review',
        error: null,
        copmLossOffer: null,
        copmAcceptedLoss: OFFER,
      })
    })

    it('drops the acceptance and asks again when the price got worse', async () => {
      onAmount()
      updatePayState({ copmAcceptedLoss: OFFER })
      const worse = { ...OFFER, totalBps: 980, percent: '9.8', amount: '19600' }
      quoteCopm.mockRejectedValue(needsAcceptance(worse))
      api.createPayQuote.mockResolvedValue(reviewQuote())
      await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '50', idempotencyKey: 'k' }))
        .provide(providers({ usdcBefore: 0 }))
        .run()
      expect(getPayState()).toMatchObject({
        step: 'amount',
        error: { scope: 'quote', code: 'copm_too_large' },
        copmLossOffer: worse,
        copmAcceptedLoss: null,
        copmLossChanged: true,
      })
    })

    it('creates no payment when the price got worse at confirm', async () => {
      review('copm')
      updatePayState({ copmAcceptedLoss: OFFER })
      quoteCopm.mockRejectedValue(needsAcceptance({ ...OFFER, totalBps: 980 }))
      await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
        .provide(providers({ usdcBefore: 0 }))
        .run()
      expect(api.createPayment).not.toHaveBeenCalled()
      expect(sentFlows()).toEqual([])
      expect(getPayState()).toMatchObject({
        step: 'amount',
        copmAcceptedLoss: null,
        copmLossChanged: true,
      })
    })
  })

  it('goes back to the amount when a requote from the review finds no pesos route', async () => {
    updatePayState({
      step: 'review',
      quote: { ...reviewQuote(), expires_at: new Date(Date.now() - 60_000).toISOString() } as any,
      funding: 'copm',
      usdc: '50',
      destination: { id: 'dest_1', key_masked: '@ro***' } as any,
      effectiveRate: '4000',
    })
    quoteCopm.mockRejectedValue(new CopmSwapError('no_route', 'no quote covers the USDC'))
    api.createPayQuote.mockResolvedValue(reviewQuote())
    await expectSaga(requestQuoteSaga, payRequestQuote({ usdc: '50', idempotencyKey: 'k2' }))
      .provide(providers({ usdcBefore: 0 }))
      .run()
    expect(api.createPayment).not.toHaveBeenCalled()
    expect(getPayState()).toMatchObject({
      step: 'amount',
      quote: null,
      busy: false,
      error: { scope: 'quote', code: 'copm_unavailable' },
    })
  })

  it('creates no payment when the pesos route is gone at confirm', async () => {
    review('copm')
    quoteCopm.mockRejectedValue(new CopmSwapError('no_route', 'no quote covers the USDC'))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0 }))
      .run()
    expect(api.createPayment).not.toHaveBeenCalled()
    expect(sentFlows()).toEqual([])
    expect(getPayState()).toMatchObject({
      step: 'amount',
      quote: null,
      error: { scope: 'send', code: 'copm_unavailable' },
    })
  })

  it('creates no payment when the new quote needs more pesos than the person has', async () => {
    review('copm')
    quoteCopm.mockRejectedValue(new CopmSwapError('insufficient_copm', 'not enough COPm'))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0 }))
      .run()
    expect(api.createPayment).not.toHaveBeenCalled()
    expect(getPayState()).toMatchObject({
      step: 'amount',
      error: { scope: 'send', code: 'insufficient_copm' },
    })
  })

  it('pays with the dollars held and asks no pesos quote, even with no pesos route', async () => {
    review('copm')
    quoteCopm.mockRejectedValue(new CopmSwapError('no_route', 'no quote covers the USDC'))
    api.createPayment.mockResolvedValue(payment())
    api.getPayment
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(payment({ status: 'completed' }))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 80 }))
      .run()
    expect(quoteCopm).not.toHaveBeenCalled()
    expect(sentFlows()).toEqual([PAY_FLOW])
    expect(getPayState().step).toBe('done')
  })

  it('when the cancel fails after the route went away, the next visit neither swaps nor pays', async () => {
    review('copm')
    quoteCopm
      .mockResolvedValueOnce(plan as any)
      .mockRejectedValue(new CopmSwapError('no_route', 'no quote covers the USDC'))
    api.createPayment.mockResolvedValue(payment())
    api.getPayment.mockResolvedValueOnce(payment())
    api.cancelPayment.mockRejectedValue(new Error('network'))
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0 }))
      .put(payPendingCleared({ paymentId: 'pay_1' }))
      .put(payRecordDropped({ paymentId: 'pay_1' }))
      .run()
    expect(sentFlows()).toEqual([])
    // The unfunded payment is left to expire at the ramp; nothing is kept to fund it later.
    resetPayState()
    updatePayState({ step: 'recipient' })
    const base = providers({ usdcBefore: 0 })
    await expectSaga(resumePaymentSaga)
      .provide({
        ...base,
        select(effect: any, next: () => any) {
          if (effect.selector === bridgeRampPendingPaymentSelector) return null
          return base.select(effect, next)
        },
      })
      .run()
    expect(quoteCopm).toHaveBeenCalledTimes(2)
    expect(sentFlows()).toEqual([])
    expect(api.createPayment).toHaveBeenCalledTimes(1)
  })

  it('sends nothing and cancels the payment when the pesos route goes away after it is created', async () => {
    review('copm')
    quoteCopm
      .mockResolvedValueOnce(plan as any)
      .mockRejectedValue(new CopmSwapError('no_route', 'no quote covers the USDC'))
    api.createPayment.mockResolvedValue(payment())
    api.getPayment.mockResolvedValueOnce(payment())
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0 }))
      .put(payPendingCleared({ paymentId: 'pay_1' }))
      .put(payRecordDropped({ paymentId: 'pay_1' }))
      .run()
    expect(sentFlows()).toEqual([])
    expect(api.cancelPayment).toHaveBeenCalled()
    expect(getPayState()).toMatchObject({
      step: 'problem',
      problem: 'swap_failed',
      error: { scope: 'send', code: 'swap_no_route' },
    })
  })

  it('sends no USDC to the payment when the swap reverts', async () => {
    review('copm')
    api.createPayment.mockResolvedValue(payment())
    api.getPayment.mockResolvedValueOnce(payment())
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0, swapReceipt: 'reverted' }))
      .put(clearFlow({ flowId: SWAP_FLOW }))
      .run()
    expect(sentFlows()).toEqual([SWAP_FLOW])
    expect(api.cancelPayment).toHaveBeenCalled()
    expect(getPayState()).toMatchObject({
      step: 'problem',
      problem: 'swap_failed',
      error: { scope: 'send', code: 'swap_failed' },
    })
  })

  it('keeps the payment for the next visit when the swap receipt does not come', async () => {
    review('copm')
    api.createPayment.mockResolvedValue(payment())
    api.getPayment.mockResolvedValueOnce(payment())
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0, usdcAfter: 51, swapReceipt: 'timeout' }))
      .not.put(payPendingCleared({ paymentId: 'pay_1' }))
      .run()
    expect(sentFlows()).toEqual([SWAP_FLOW])
    expect(api.cancelPayment).not.toHaveBeenCalled()
    expect(getPayState()).toMatchObject({
      step: 'problem',
      problem: 'swap_pending',
      error: { scope: 'tracking', code: 'swap_pending' },
    })
  })

  it('never swaps twice when an earlier swap whose receipt wait failed may still land', async () => {
    // The earlier swap left and only its receipt wait failed: the send refuses
    // to sign over it, and the payment waits instead of clearing the swap.
    review('copm')
    api.createPayment.mockResolvedValue(payment())
    api.getPayment.mockResolvedValueOnce(payment())
    const base = providers({
      usdcBefore: 0,
      swapLog: {
        flowId: SWAP_FLOW,
        approveOnly: true,
        records: [
          { flowId: SWAP_FLOW, index: 0, hash: '0xapprove', status: 'confirmed' },
          { flowId: SWAP_FLOW, index: 1, hash: '0xlost', status: 'failed' },
        ],
      },
    })
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide({
        ...base,
        call(effect: any, next: () => any) {
          if (effect.fn === sendPreparedTransactions && effect.args[4] === SWAP_FLOW) {
            sent.push(SWAP_FLOW)
            throw new UnresolvedTransactionError('0xlost')
          }
          return base.call(effect, next)
        },
      })
      .not.put(clearFlow({ flowId: SWAP_FLOW }))
      .not.put(payPendingCleared({ paymentId: 'pay_1' }))
      .run()
    expect(sentFlows()).toEqual([SWAP_FLOW])
    expect(getPayState()).toMatchObject({
      problem: 'swap_pending',
      error: { scope: 'tracking', code: 'swap_pending' },
    })
  })

  it('after an app kill between the swap and the send, pays with that swap and never swaps again', async () => {
    api.getPayment
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(payment({ status: 'completed' }))
    const base = providers({
      usdcBefore: 0,
      usdcAfter: 51,
      swapLog: {
        flowId: SWAP_FLOW,
        records: [
          { flowId: SWAP_FLOW, index: 0, hash: '0xapprove', status: 'pending' },
          { flowId: SWAP_FLOW, index: 1, hash: '0xswap', status: 'pending' },
        ],
      },
    })
    await expectSaga(resumePaymentSaga)
      .provide({
        ...base,
        select(effect: any, next: () => any) {
          if (effect.selector === bridgeRampPendingPaymentSelector) {
            return { paymentId: 'pay_1', txHash: null, createdAt: Date.now() }
          }
          return base.select(effect, next)
        },
      })
      .put(clearFlow({ flowId: SWAP_FLOW }))
      .put(payPendingCleared({ paymentId: 'pay_1' }))
      .run()
    expect(quoteCopm).not.toHaveBeenCalled()
    expect(sentFlows()).toEqual([PAY_FLOW])
    expect(transfers[0]).toMatchObject({
      toWalletAddress: DEPOSIT,
      amount: BigInt(50_000_000),
    })
    expect(getPayState().step).toBe('done')
  })

  it('after an app kill with the transfer already sent, only tracks the payment', async () => {
    api.getPayment.mockResolvedValue(payment({ status: 'completed' }))
    const base = providers({
      usdcBefore: 0,
      swapLog: {
        flowId: SWAP_FLOW,
        records: [{ flowId: SWAP_FLOW, index: 0, hash: '0xswap', status: 'confirmed' }],
      },
    })
    await expectSaga(resumePaymentSaga)
      .provide({
        ...base,
        select(effect: any, next: () => any) {
          if (effect.selector === bridgeRampPendingPaymentSelector) {
            return { paymentId: 'pay_1', txHash: '0xabc', createdAt: Date.now() }
          }
          if (effect.selector === findRecordByIndexSelector) {
            return { flowId: PAY_FLOW, index: 0, hash: '0xabc', status: 'pending' }
          }
          return base.select(effect, next)
        },
      })
      .run()
    expect(sentFlows()).toEqual([])
    expect(getPayState().step).toBe('done')
  })

  function resumeWith(base: ReturnType<typeof providers>, usdc?: string) {
    return {
      ...base,
      select(effect: any, next: () => any) {
        if (effect.selector === bridgeRampPendingPaymentSelector) {
          return { paymentId: 'pay_1', txHash: null, createdAt: Date.now(), usdc }
        }
        return base.select(effect, next)
      },
    }
  }

  it('after an app kill between the approve and the swap, quotes and swaps once, then sends', async () => {
    api.getPayment
      .mockResolvedValueOnce(payment())
      .mockResolvedValueOnce(payment({ status: 'completed' }))
    const base = providers({
      usdcBefore: 0,
      usdcAfter: 51,
      swapLog: {
        flowId: SWAP_FLOW,
        approveOnly: true,
        records: [{ flowId: SWAP_FLOW, index: 0, hash: '0xapprove', status: 'pending' }],
      },
    })
    await expectSaga(resumePaymentSaga)
      .provide(resumeWith(base, '50.00'))
      .put(clearFlow({ flowId: SWAP_FLOW }))
      .run()
    expect(quoteCopm).toHaveBeenCalledTimes(1)
    expect(quoteCopm.mock.calls[0][0]).toMatchObject({ usdcOut: BigInt(50_050_000) })
    expect(sentFlows()).toEqual([SWAP_FLOW, PAY_FLOW])
    expect(transfers[0]).toMatchObject({ amount: BigInt(50_000_000) })
    expect(getPayState().step).toBe('done')
  })

  it('after an app kill, sends nothing when the swap left the wallet short of the deposit', async () => {
    api.getPayment.mockResolvedValue(payment())
    api.cancelPayment.mockResolvedValue(payment({ status: 'canceled' }) as any)
    const base = providers({
      usdcBefore: 0,
      usdcAfter: 30,
      swapLog: {
        flowId: SWAP_FLOW,
        records: [
          { flowId: SWAP_FLOW, index: 0, hash: '0xapprove', status: 'pending' },
          { flowId: SWAP_FLOW, index: 1, hash: '0xswap', status: 'pending' },
        ],
      },
    })
    await expectSaga(resumePaymentSaga).provide(resumeWith(base, '50.00')).run()
    expect(quoteCopm).not.toHaveBeenCalled()
    expect(transfers).toEqual([])
    expect(sentFlows()).toEqual([])
    expect(api.cancelPayment).toHaveBeenCalled()
    // Its own screen, not a notice on the key step that the user never sees.
    expect(getPayState()).toMatchObject({
      step: 'problem',
      problem: 'swap_failed',
      error: { code: 'swap_failed' },
    })
  })

  it('after an app kill, guards the deposit against the amount the user reviewed', async () => {
    api.getPayment.mockResolvedValue(payment())
    api.cancelPayment.mockResolvedValue(payment({ status: 'canceled' }) as any)
    const base = providers({
      usdcBefore: 0,
      usdcAfter: 51,
      swapLog: {
        flowId: SWAP_FLOW,
        records: [{ flowId: SWAP_FLOW, index: 0, hash: '0xswap', status: 'pending' }],
      },
    })
    await expectSaga(resumePaymentSaga).provide(resumeWith(base, '40.00')).run()
    expect(transfers).toEqual([])
    expect(api.cancelPayment).toHaveBeenCalled()
    expect(getPayState()).toMatchObject({
      step: 'problem',
      problem: 'lost',
      error: { code: 'invalid_deposit', requestId: 'pay_1' },
    })
  })

  it('says the pesos stayed as dollars when the send cannot go out after the swap', async () => {
    api.createPayment.mockResolvedValue(payment())
    api.getPayment.mockResolvedValue(payment())
    api.cancelPayment.mockResolvedValue(payment({ status: 'canceled' }) as any)
    review('copm')
    await expectSaga(sendSaga, paySend({ idempotencyKey: 'k' }))
      .provide(providers({ usdcBefore: 0, usdcAfter: 51, transferPossible: false }))
      .run()
    expect(sentFlows()).toEqual([SWAP_FLOW])
    expect(api.cancelPayment).toHaveBeenCalled()
    expect(getPayState()).toMatchObject({
      step: 'problem',
      problem: 'in_dollars',
      error: { code: 'swap_done_send_failed' },
    })
  })
})
