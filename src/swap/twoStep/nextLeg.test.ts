import { assertCombinedPriceSafe, assertSwapQuoteSafe } from 'src/swap/quoteGuards'
import * as swapQuoteRequest from 'src/swap/swapQuoteRequest'
import {
  assertTwoStepQuoteSafe,
  canAskTwoStep,
  combinedQuote,
  readNextLeg,
} from 'src/swap/twoStep/nextLeg'
import { FetchQuoteResponse } from 'src/swap/types'
import networkConfig from 'src/web3/networkConfig'

jest.mock('src/swap/quoteGuards', () => ({
  ...jest.requireActual('src/swap/quoteGuards'),
  assertSwapQuoteSafe: jest.fn(() => 'squid'),
  assertCombinedPriceSafe: jest.fn(),
}))

const address = (tokenId: string) => tokenId.split(':')[1]
const USDT = address(networkConfig.usdtTokenId)
const COPM = address(networkConfig.copmTokenId)
const USDC = address(networkConfig.usdcTokenId)
const NOW = Date.parse('2026-12-27T15:00:00Z')

const leg = (extra: Record<string, unknown> = {}) => ({
  sellToken: USDT,
  buyToken: COPM,
  expected_sell_amount: '9900000',
  expected_buy_amount: '36000000000000000000000',
  guaranteed_buy_amount: '35640000000000000000000',
  fee_percentage: '0.5',
  max_sell_amount: '10000000',
  token: 'signed',
  expires_at: '2026-12-27T15:30:00Z',
  ...extra,
})

const quote = (nextLeg: unknown = leg(), buyTokenAddress = USDT): FetchQuoteResponse =>
  ({
    unvalidatedSwapTransaction: {
      buyTokenAddress,
      sellAmount: '10000000',
      buyAmount: '10000000',
      price: '1',
      estimatedPriceImpact: '0.1',
    },
    details: {
      swapProvider: 'squid',
      guaranteedBuyAmount: '9900000',
      price_impact: { total_loss_bps: 300, impact_bps: 120, reference: 'mento' },
      next_leg: nextLeg,
    },
  }) as unknown as FetchQuoteResponse

const request = {
  walletAddress: '0x0000000000000000000000000000000000000001',
  sellToken: USDC,
  buyToken: COPM,
  sellAmount: '10000000',
}

const reason = (fn: () => unknown) => {
  try {
    fn()
    return undefined
  } catch (error: any) {
    return error.reason ?? error.message
  }
}

describe('canAskTwoStep', () => {
  it('asks only for USDC, USDm or Oro to Pesos, and only of the VPS backend', () => {
    expect(canAskTwoStep(networkConfig.usdcTokenId, networkConfig.copmTokenId)).toBe(true)
    expect(canAskTwoStep(networkConfig.usdmTokenId, networkConfig.copmTokenId)).toBe(true)
    expect(canAskTwoStep(networkConfig.xaut0TokenId, networkConfig.copmTokenId)).toBe(true)
    expect(canAskTwoStep(networkConfig.usdtTokenId, networkConfig.copmTokenId)).toBe(false)
    expect(canAskTwoStep(networkConfig.copmTokenId, networkConfig.usdcTokenId)).toBe(false)
    jest.spyOn(swapQuoteRequest, 'canSendAcceptedLoss').mockReturnValueOnce(false)
    expect(canAskTwoStep(networkConfig.usdcTokenId, networkConfig.copmTokenId)).toBe(false)
  })
})

describe('assertTwoStepQuoteSafe', () => {
  beforeEach(() => jest.clearAllMocks())

  it('checks step 1 as a swap to USDT and the purchase as one swap to Pesos', () => {
    expect(reason(() => assertTwoStepQuoteSafe(quote(), request, NOW))).toBe(undefined)
    expect(assertSwapQuoteSafe).toHaveBeenCalledWith(expect.anything(), {
      ...request,
      buyToken: USDT,
    })
    const [combined, combinedRequest] = jest.mocked(assertCombinedPriceSafe).mock.calls[0]
    expect(combinedRequest).toEqual(request)
    expect(combined.unvalidatedSwapTransaction.buyAmount).toBe(leg().expected_buy_amount)
    expect(combined.details.guaranteedBuyAmount).toBe(leg().guaranteed_buy_amount)
    expect(combined.unvalidatedSwapTransaction.appFeePercentageIncludedInPrice).toBe('0.5')
  })

  it.each([
    ['no next leg', quote(null)],
    ['step 1 not to USDT', quote(leg(), COPM)],
    ['wrong leg tokens', quote(leg({ sellToken: USDC }))],
    ['wrong leg buy token', quote(leg({ buyToken: USDT }))],
    ['a call in the leg', quote(leg({ calldata: '0x12' }))],
    ['a target in the leg', quote(leg({ target: USDT }))],
    ['a spender in the leg', quote(leg({ spender: USDT }))],
    ['a zero amount', quote(leg({ guaranteed_buy_amount: '0' }))],
    ['a decimal amount', quote(leg({ expected_buy_amount: '1.5' }))],
    ['max sell under the step-1 minimum', quote(leg({ max_sell_amount: '9899999' }))],
    ['expired', quote(leg({ expires_at: '2026-12-27T14:59:59Z' }))],
    ['no expiry', quote(leg({ expires_at: 'soon' }))],
    ['no token', quote(leg({ token: '' }))],
  ])('refuses %s as unverifiable', (_, q) => {
    expect(reason(() => assertTwoStepQuoteSafe(q, request, NOW))).toBe('price_unverifiable')
    expect(assertSwapQuoteSafe).not.toHaveBeenCalled()
  })

  it('refuses when the request is not a purchase of Pesos', () => {
    expect(reason(() => assertTwoStepQuoteSafe(quote(), { ...request, buyToken: USDT }, NOW))).toBe(
      'price_unverifiable'
    )
  })

  it('reads next_leg only from details', () => {
    expect(readNextLeg(quote())).toEqual(leg())
    expect(readNextLeg(quote(undefined))).toBeNull()
  })

  it('uses the backend impact for both steps when it has one', () => {
    expect(combinedQuote(quote(), leg()).unvalidatedSwapTransaction.estimatedPriceImpact).toBe(
      '1.2'
    )
  })
})
