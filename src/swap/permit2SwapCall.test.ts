import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { encodeFunctionData, erc20Abi } from 'viem'
import {
  assertPermit2SwapRequest,
  assertPermit2SwapTransactions,
  CopmSwapError,
} from 'src/swap/copmToExactUsdc'
import { fillPermit2Swap } from 'src/swap/permit2SwapCall'
import { PERMIT2, UNISWAP_UNIVERSAL_ROUTER } from 'src/swap/swapContracts'
import { UniswapV4Permit2Metadata } from 'src/swap/types'
import { signAndBuildUniswapV4SwapTx } from 'src/swap/uniswapV4Saga'
import { Network } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'

jest.mock('src/swap/uniswapV4Saga', () => ({ signAndBuildUniswapV4SwapTx: jest.fn() }))

const WALLET = '0x8f51dc0791cddddce08052fff939eb7cf0c17856'
const COPM = '0x8a567e2ae79ca692bd748ab832081c45de4041ea'
const OTHER = '0x1111111111111111111111111111111111111111'
const AMOUNT = BigInt('206000000000000000000000')
const MIN_USDC = BigInt(51_000_000)

function permit2Metadata(
  over: {
    message?: Record<string, unknown>
    body?: Record<string, unknown>
    domain?: Record<string, unknown>
  } = {}
): UniswapV4Permit2Metadata {
  return {
    typedData: {
      domain: {
        name: 'Permit2',
        chainId: networkConfig.viemChain[Network.Celo].id,
        verifyingContract: PERMIT2,
        ...over.domain,
      },
      types: {},
      primaryType: 'PermitSingle',
      message: {
        details: { token: COPM, amount: AMOUNT.toString(), expiration: 1, nonce: 0 },
        spender: UNISWAP_UNIVERSAL_ROUTER,
        sigDeadline: '1',
        ...over.message,
      },
    },
    existingAllowance: { amount: '0', expiration: 0, nonce: 0 },
    buildTxUrl: '/api/swap/build-tx',
    buildTxRequest: {
      route: 'v4_v3',
      userAddress: WALLET,
      sellAmount: AMOUNT.toString(),
      minBuyAmount: MIN_USDC.toString(),
      deadline: '1',
      permitToken: COPM,
      permitAmount: AMOUNT.toString(),
      permitExpiration: 1,
      permitNonce: 0,
      permitSigDeadline: '1',
      ...over.body,
    },
  }
}

const expected = {
  walletAddress: WALLET,
  sellTokenAddress: COPM,
  amountIn: AMOUNT,
  minBuyAmount: MIN_USDC,
}

const approve = {
  from: WALLET,
  to: COPM,
  data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [PERMIT2, AMOUNT] }),
  gas: '60000',
} as any
const placeholder = {
  from: WALLET,
  to: UNISWAP_UNIVERSAL_ROUTER,
  data: '0x',
  value: '0',
  gas: '650000',
  maxFeePerGas: '1',
} as any

const built = {
  from: WALLET,
  to: UNISWAP_UNIVERSAL_ROUTER,
  data: '0x3593564c00',
  value: BigInt(0),
}

function runFill(result: unknown, permit2 = permit2Metadata()) {
  return expectSaga(fillPermit2Swap, [approve, placeholder], permit2, expected)
    .provide([[matchers.call.fn(signAndBuildUniswapV4SwapTx), result]])
    .run()
}

describe('assertPermit2SwapRequest', () => {
  it('accepts a permit for exactly the amount sold, to the router, from this wallet', () => {
    expect(() => assertPermit2SwapRequest(permit2Metadata(), expected)).not.toThrow()
  })

  it.each([
    ['a spender that is not the router', { message: { spender: OTHER } }],
    ['another token', { message: { details: { token: OTHER, amount: AMOUNT.toString() } } }],
    [
      'a bigger amount',
      { message: { details: { token: COPM, amount: (AMOUNT + BigInt(1)).toString() } } },
    ],
    ['another verifying contract', { domain: { verifyingContract: OTHER } }],
    ['another chain', { domain: { chainId: 1 } }],
    ['a body for another wallet', { body: { userAddress: OTHER } }],
    ['a body for another token', { body: { permitToken: OTHER } }],
    ['a body that sells more', { body: { sellAmount: (AMOUNT + BigInt(1)).toString() } }],
    ['a minimum under the plan', { body: { minBuyAmount: (MIN_USDC - BigInt(1)).toString() } }],
  ])('refuses %s', (_label, over) => {
    expect(() => assertPermit2SwapRequest(permit2Metadata(over), expected)).toThrow(CopmSwapError)
  })
})

describe('assertPermit2SwapTransactions', () => {
  const plan = { walletAddress: WALLET, sellTokenAddress: COPM, amountIn: AMOUNT }

  it('accepts the placeholder before build-tx and the built call after', () => {
    expect(() =>
      assertPermit2SwapTransactions([approve, placeholder], { ...plan, built: false })
    ).not.toThrow()
    expect(() =>
      assertPermit2SwapTransactions([approve, { ...placeholder, data: '0x3593564c00' }], {
        ...plan,
        built: true,
      })
    ).not.toThrow()
  })

  it('refuses an approve to the router, a router call elsewhere or a missing approve', () => {
    const routerApprove = {
      ...approve,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [UNISWAP_UNIVERSAL_ROUTER, AMOUNT],
      }),
    }
    expect(() =>
      assertPermit2SwapTransactions([routerApprove, placeholder], { ...plan, built: false })
    ).toThrow('approve spender is not Permit2')
    expect(() =>
      assertPermit2SwapTransactions([approve, { ...placeholder, to: OTHER }], {
        ...plan,
        built: false,
      })
    ).toThrow('swap target is not the router')
    expect(() => assertPermit2SwapTransactions([placeholder], { ...plan, built: false })).toThrow(
      'unexpected call count 1'
    )
    expect(() =>
      assertPermit2SwapTransactions([approve, placeholder], { ...plan, built: true })
    ).toThrow('swap has no calldata')
  })
})

describe('fillPermit2Swap', () => {
  beforeEach(() => jest.clearAllMocks())

  it('puts the built router call in place of the placeholder, with its gas and fees', async () => {
    const { returnValue } = await runFill(built)
    expect(returnValue).toEqual([approve, { ...placeholder, data: '0x3593564c00' }])
  })

  it('refuses a build-tx answer with another target', async () => {
    await expect(runFill({ ...built, to: OTHER })).rejects.toThrow(
      'build-tx target is not the router'
    )
  })

  it('refuses a build-tx answer that carries value', async () => {
    await expect(runFill({ ...built, value: BigInt(1) })).rejects.toThrow('build-tx carries value')
  })

  it('refuses a build-tx answer signed for another wallet', async () => {
    await expect(runFill({ ...built, from: OTHER })).rejects.toThrow(
      'permit2 signed by another wallet'
    )
  })

  it('never signs a permit for another spender', async () => {
    await expect(
      expectSaga(
        fillPermit2Swap,
        [approve, placeholder],
        permit2Metadata({ message: { spender: OTHER } }),
        expected
      ).run()
    ).rejects.toThrow('permit2 spender is not the router')
    expect(signAndBuildUniswapV4SwapTx).not.toHaveBeenCalled()
  })
})
