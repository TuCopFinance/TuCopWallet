import BigNumber from 'bignumber.js'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { dynamic, throwError } from 'redux-saga-test-plan/providers'
import { BATCH_EXECUTOR_ABI } from 'src/dollarsSpend/batchExecutorAbi'
import { decodeFunctionData } from 'viem'
import { preflightBatchSimulate } from 'src/dollarsSpend/preflightBatchSimulate'
import { checkActivation, readWalletCode } from 'src/swap/activation/check'
import { readWalletCodeKind, SIMPLE_7702_ACCOUNT_ABI } from 'src/swap/activation/batchCall'
import { executeMultiSwap, executeMultiSwapSaga } from 'src/dollarsSpend/saga'
import { executeDollarsSpend7702Saga } from 'src/dollarsSpend/saga7702'
import {
  multiSwapCompleted,
  multiSwapLegFailed,
  multiSwapLegSubmitted,
  multiSwapStarted,
  multiSwapStepFailed,
  multiSwapStepSucceeded,
} from 'src/dollarsSpend/slice'
import { SpendStep } from 'src/dollarsSpend/types'
import * as txTiming from 'src/analytics/txTiming'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { getFeatureGate } from 'src/statsig'
import { fetchSwapQuoteForExecution } from 'src/swap/useSwapQuote'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import { publicClient } from 'src/viem'
import { extractRevertReason } from 'src/viem/extractRevertSelector'
import { sendWithLiveFeeCurrency } from 'src/viem/feeCurrencyAtSend'
import { tryEstimateTransactions } from 'src/viem/prepareTransactions'
import { getViemWallet } from 'src/web3/contracts'
import networkConfig from 'src/web3/networkConfig'
import { getConnectedUnlockedAccount } from 'src/web3/saga'
import { walletAddressSelector } from 'src/web3/selectors'

jest.mock('src/swap/referencePrices', () => ({
  swapReferencePricesSelector: () => ({ goldPriceUsd: null, goldPriceFetchedAt: null }),
}))
jest.mock('src/statsig')
jest.mock('src/sentry/captureBusinessError', () => ({
  ...jest.requireActual('src/sentry/captureBusinessError'),
  captureBusinessError: jest.fn(),
}))
jest.mock('src/swap/useSwapQuote', () => ({
  ...jest.requireActual('src/swap/useSwapQuote'),
  fetchSwapQuoteForExecution: jest.fn(),
}))
jest.mock('src/web3/contracts', () => ({
  ...jest.requireActual('src/web3/contracts'),
  getViemWallet: jest.fn(),
}))
// saga7702 reads on-chain balanceOf, getBalance, and getCode through
// publicClient[Network.Celo]. Stub the whole map so each test can override the
// methods it cares about.
jest.mock('src/viem', () => ({
  publicClient: {
    celo: {
      readContract: jest.fn().mockResolvedValue(BigInt('100000000')), // matches stepUsat amount
      getBalance: jest.fn().mockResolvedValue(BigInt(1)), // > 0 -> picks CELO native
      // Our previous executor's designator: the batch runs execute().
      getCode: jest.fn().mockResolvedValue('0xef0100ae6a87e88b55644eda54c3aa55b11944ee5e1dfe'),
      waitForTransactionReceipt: jest.fn().mockResolvedValue({ status: 'success' }),
    },
  },
}))

const MOCK_WALLET = '0x1234567890abcdef1234567890abcdef12345678'

const mockFromTokenUsat = {
  tokenId: 'celo-mainnet:usat',
  networkId: 'celo-mainnet',
  symbol: 'USAT',
  decimals: 6,
  balance: new BigNumber(100),
  priceUsd: new BigNumber(1),
  address: '0xd2ab00000000000000000000000000000000abcd',
} as any

// Post Bug-E-reversal (2026-08-20) the CELO synthesis for fee-currency
// selection lives in feeCurrenciesByNetworkIdSelector, not inline in
// saga7702. Every test that exercises the saga's fee-currency picking must
// include CELO in its feeCurrenciesSelector provider mock (previously the
// saga fetched CELO via publicClient.celo.getBalance and prepended it
// inline; that inline synthesis was removed).
const mockCeloNative = {
  tokenId: 'celo-mainnet:native',
  address: null,
  networkId: 'celo-mainnet',
  symbol: 'CELO',
  name: 'Celo',
  decimals: 18,
  balance: new BigNumber(1),
  priceUsd: null,
  lastKnownPriceUsd: null,
  priceFetchedAt: 0,
  isNative: true,
} as any

const mockTokensById = {
  'celo-mainnet:usat': mockFromTokenUsat,
}

const stepUsat: SpendStep = {
  tokenId: 'celo-mainnet:usat',
  symbol: 'USAT',
  amountUsd: new BigNumber(30),
  amountTokenWhole: new BigNumber(30),
  decimals: 6,
}

const mockQuoteResult = {
  fromTokenId: 'celo-mainnet:usat',
  toTokenId: 'celo-mainnet:copm',
  swapAmount: { FROM: new BigNumber(30), TO: new BigNumber(122_400) },
  price: '4080',
  provider: 'squid',
  estimatedPriceImpact: null,
  preparedTransactions: {
    type: 'possible',
    feeCurrency: mockFromTokenUsat,
    transactions: [
      {
        // approve
        to: '0xd2ab3c9a02dbbab236bfec45d1d755df4267f771',
        data: '0x095ea7b3deadbeef',
        value: undefined,
      },
      {
        // swap (any valid 20-byte address; this is the mock Squid router)
        to: '0x1111111111111111111111111111111111111111',
        data: '0xdeadbeef',
        value: BigInt(0),
      },
    ],
  },
  receivedAt: 1234567890,
  appFeePercentageIncludedInPrice: undefined,
  allowanceTarget: '0x0000000000000000000000000000000000000000',
  sellAmount: '30000000',
  swapType: 'same-chain' as const,
}

jest.mock('src/viem/prepareTransactions', () => ({
  ...jest.requireActual('src/viem/prepareTransactions'),
  tryEstimateTransactions: jest.fn(async ([tx]: any[], fc: any) => [
    {
      ...tx,
      gas: BigInt(500000),
      ...(fc.symbol !== 'CELO' && { feeCurrency: fc.feeCurrencyAdapterAddress ?? fc.address }),
    },
  ]),
}))

// The live fee currency check and its retry have their own tests in
// src/viem/feeCurrencyAtSend.test.ts. Here the prepared tx goes straight to
// wallet.sendTransaction so the batch assertions stay readable.
jest.mock('src/viem/feeCurrencyAtSend', () => ({
  sendWithLiveFeeCurrency: jest.fn(async ({ wallet, tx, feeCurrencies }: any) => ({
    hash: await wallet.sendTransaction(tx),
    tx,
    feeCurrency: feeCurrencies[0],
    attempts: 1,
  })),
}))

const MOCK_TX_HASH = '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890'

function mockWallet({
  signAuth = jest.fn().mockResolvedValue({
    chainId: 42220,
    nonce: 1,
    contractAddress: networkConfig.batchExecutorAddressCelo,
  }),
  sendTx = jest.fn().mockResolvedValue(MOCK_TX_HASH),
} = {}) {
  return {
    account: { address: MOCK_WALLET },
    signAuthorization: signAuth,
    sendTransaction: sendTx,
  } as any
}

const mentoQuoteResult = {
  ...mockQuoteResult,
  provider: 'mento',
  batchCalls: [
    { to: '0xd2ab3c9a02dbbab236bfec45d1d755df4267f771', data: '0xa9059cbbfee0', value: '0' },
    { to: '0xd2ab3c9a02dbbab236bfec45d1d755df4267f771', data: '0x095ea7b3cafe', value: '0' },
    { to: '0x4861840C2EfB2b98312B0aE34d86fD73E8f9B6f6', data: '0x6cc6bc16beef', value: '0' },
  ],
}

function quoteArgs(result: { effects: { call?: any[] } }): { atomicBatch?: boolean }[] {
  return (result.effects.call ?? [])
    .filter((effect) => effect.payload?.fn === fetchSwapQuoteForExecution)
    .map((effect) => effect.payload.args[0])
}

describe('dollarsSpend saga dispatcher (flag-gated)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('batches with no relay call when the shared check says the wallet is ready', async () => {
    await expectSaga(
      executeMultiSwapSaga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.call.fn(getFeatureGate), true],
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.call.fn(checkActivation), 'ready'],
        [matchers.call.fn(executeDollarsSpend7702Saga), undefined],
      ])
      .call.fn(executeDollarsSpend7702Saga)
      .not.call.fn(getViemWallet)
      .not.put(multiSwapStarted({ steps: [stepUsat], destinationLabel: 'Pesos' }))
      .silentRun()
  })

  it('keeps the batch for a wallet on the previous executor that could not be moved', async () => {
    await expectSaga(
      executeMultiSwapSaga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.call.fn(getFeatureGate), true],
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.call.fn(checkActivation), 'wallet_connect'],
        [matchers.call.fn(readWalletCode), 'previous'],
        [matchers.call.fn(executeDollarsSpend7702Saga), undefined],
      ])
      .call.fn(executeDollarsSpend7702Saga)
      .not.put(multiSwapStarted({ steps: [stepUsat], destinationLabel: 'Pesos' }))
      .silentRun()
  })

  it('keeps the batch when the move landed just after the relay gave up', async () => {
    await expectSaga(
      executeMultiSwapSaga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.call.fn(getFeatureGate), true],
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.call.fn(checkActivation), 'activate'],
        [matchers.call.fn(readWalletCode), 'target'],
        [matchers.call.fn(executeDollarsSpend7702Saga), undefined],
      ])
      .call.fn(executeDollarsSpend7702Saga)
      .not.put(multiSwapStarted({ steps: [stepUsat], destinationLabel: 'Pesos' }))
      .silentRun()
  })

  it('sends nothing and shows the failure when the wallet check cannot be read', async () => {
    jest.useRealTimers()
    try {
      await expectSaga(
        executeMultiSwapSaga,
        executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
      )
        .provide([
          [matchers.call.fn(getFeatureGate), true],
          [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
          [matchers.call.fn(checkActivation), throwError(new Error('rpc down'))],
          [matchers.select.selector(tokensByIdSelector), mockTokensById],
          [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
        ])
        .put(multiSwapStarted({ steps: [stepUsat], destinationLabel: 'Pesos' }))
        .put.like({ action: { type: multiSwapStepFailed.type, payload: { index: 0 } } })
        .not.call.fn(executeDollarsSpend7702Saga)
        .not.call.fn(fetchSwapQuoteForExecution)
        .silentRun(500)
    } finally {
      jest.useFakeTimers()
    }
  })

  it('keeps the old loop when the shared check refuses (other code, dapp use, pending tx)', async () => {
    await expectSaga(
      executeMultiSwapSaga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.call.fn(getFeatureGate), true],
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.select.selector(tokensByIdSelector), mockTokensById],
        [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
        [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult],
        [matchers.call.fn(checkActivation), 'wallet_connect'],
        [matchers.call.fn(readWalletCode), 'none'],
        {
          race: () => ({
            success: { type: 'swap/swapSuccess', payload: { swapId: 'mocked-1' } },
          }),
        },
      ])
      .not.call.fn(executeDollarsSpend7702Saga)
      .not.call.fn(getViemWallet)
      .put(multiSwapStarted({ steps: [stepUsat], destinationLabel: 'Pesos' }))
      .silentRun()
  })

  it('when WRI_DOLLARS_SPEND_7702_V1 is off, runs the legacy sequential saga (no 7702 calls)', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(mockQuoteResult as any)
    const wallet = mockWallet()
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)

    // Run the dispatcher with the flag off. We assert that multiSwapStarted is
    // emitted (legacy path entered) AND that the 7702 wallet helpers were not
    // touched. The legacy path's race/take logic is exercised by saga.test.ts;
    // here we only verify the branch.
    const legacy = await expectSaga(
      executeMultiSwapSaga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.call.fn(getFeatureGate), false],
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.select.selector(tokensByIdSelector), mockTokensById],
        [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
        [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult],
        // The legacy saga waits on swap success via race(take(...)); stub it.
        {
          race: () => ({
            success: { type: 'swap/swapSuccess', payload: { swapId: 'mocked-1' } },
          }),
        },
      ])
      .put(multiSwapStarted({ steps: [stepUsat], destinationLabel: 'Pesos' }))
      .silentRun()

    expect(wallet.signAuthorization).not.toHaveBeenCalled()
    expect(wallet.sendTransaction).not.toHaveBeenCalled()
    const legacyQuotes = quoteArgs(legacy)
    expect(legacyQuotes.length).toBeGreaterThan(0)
    for (const args of legacyQuotes) expect(args.atomicBatch).toBeFalsy()
  })

  it('when flag is on, submits a single CIP-64 (or eip1559) tx invoking execute() on the EOA', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(mockQuoteResult as any)
    const wallet = mockWallet()
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)

    const atomic = await expectSaga(
      executeDollarsSpend7702Saga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.select.selector(tokensByIdSelector), mockTokensById],
        [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
        [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult],
        [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
        [matchers.call.fn(getConnectedUnlockedAccount), MOCK_WALLET],
      ])
      .put(multiSwapStarted({ steps: [stepUsat], isAtomic: true, destinationLabel: 'Pesos' }))
      .put(multiSwapStepSucceeded({ index: 0 }))
      .put(multiSwapCompleted())
      .not.put.actionType(multiSwapStepFailed.type)
      .silentRun()

    // The relay handles the EIP-7702 delegation upstream; saga7702 does NOT
    // sign an authorization or include an authorizationList. It only sends the
    // CIP-64 / eip1559 execute() tx against the already-delegated EOA.
    expect(wallet.signAuthorization).not.toHaveBeenCalled()
    expect(wallet.sendTransaction).toHaveBeenCalledTimes(1)
    const sendArg = wallet.sendTransaction.mock.calls[0][0]
    expect(sendArg.to).toBe(MOCK_WALLET)
    expect(sendArg.authorizationList).toBeUndefined()
    // CELO native balance > 0 in the mock -> no feeCurrency (eip1559 type 0x02).
    expect(sendArg.feeCurrency).toBeUndefined()
    const atomicQuotes = quoteArgs(atomic)
    expect(atomicQuotes.length).toBeGreaterThan(0)
    for (const args of atomicQuotes) expect(args.atomicBatch).toBe(true)
  })

  it('runs only the batch calls when a quote has real calldata and batch calls', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    const wallet = mockWallet()
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)

    await expectSaga(
      executeDollarsSpend7702Saga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.select.selector(tokensByIdSelector), mockTokensById],
        [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
        [matchers.call.fn(fetchSwapQuoteForExecution), mentoQuoteResult],
        [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
        [matchers.call.fn(getConnectedUnlockedAccount), MOCK_WALLET],
      ])
      .put(multiSwapCompleted())
      .silentRun()

    expect(wallet.sendTransaction).toHaveBeenCalledTimes(1)
    const { args } = decodeFunctionData({
      abi: BATCH_EXECUTOR_ABI,
      data: wallet.sendTransaction.mock.calls[0][0].data,
    })
    expect(args[0].map((c: { data: string }) => c.data)).toEqual(
      mentoQuoteResult.batchCalls.map((c) => c.data)
    )
  })

  it('dispatches multiSwapStepFailed when the 7702 batch submission throws', async () => {
    jest.useRealTimers()
    jest.mocked(getFeatureGate).mockReturnValue(true)
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(mockQuoteResult as any)
    const sendTx = jest.fn().mockRejectedValue(new Error('rpc dropped: 0x7b not accepted'))
    const wallet = mockWallet({ sendTx })
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)

    try {
      await expectSaga(
        executeDollarsSpend7702Saga,
        executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
      )
        .provide([
          [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
          [matchers.select.selector(tokensByIdSelector), mockTokensById],
          [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
          [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult],
          [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
        ])
        .put.actionType(multiSwapStepFailed.type)
        .not.put.actionType(multiSwapCompleted.type)
        .silentRun(500)
    } finally {
      jest.useFakeTimers()
    }
  })

  it('prefers CELO over a stable when both are available (post Bug-E-reversal)', async () => {
    // Both CELO (from selector-synthesized nativeCeloBalance) AND a stable
    // are usable. The picker walks the selector-supplied order top-to-bottom;
    // the selector puts CELO first for celo-mainnet because CELO is hidden
    // from the user and paying gas in an invisible token is better UX than
    // draining a visible stable. See project_bug_e_reversed_20260820.
    jest.mocked(getFeatureGate).mockReturnValue(true)
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(mockQuoteResult as any)
    const wallet = mockWallet()
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)

    const mockCopm = {
      tokenId: 'celo-mainnet:copm',
      networkId: 'celo-mainnet',
      symbol: 'COPm',
      decimals: 18,
      balance: new BigNumber(100_000),
      priceUsd: new BigNumber(0.00025),
      address: '0x8a567e2ae79ca692bd748ab832081c45de4041ea',
      isFeeCurrency: true,
    } as any

    await expectSaga(
      executeDollarsSpend7702Saga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.select.selector(tokensByIdSelector), mockTokensById],
        [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative, mockCopm]],
        [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult],
        [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
        [matchers.call.fn(getConnectedUnlockedAccount), MOCK_WALLET],
      ])
      .put(multiSwapCompleted())
      .silentRun()

    expect(wallet.sendTransaction).toHaveBeenCalledTimes(1)
    const sendArg = wallet.sendTransaction.mock.calls[0][0]
    // CELO picked first -> feeCurrency omitted (type 0x02 eip1559 native gas).
    expect(sendArg.feeCurrency).toBeUndefined()
  })

  const mockUsdm = {
    tokenId: 'celo-mainnet:usdm',
    networkId: 'celo-mainnet',
    symbol: 'USDm',
    decimals: 18,
    balance: new BigNumber(5),
    priceUsd: new BigNumber(1),
    address: '0x765de816845861e75a25fca122bb6898b8b1282a',
    isFeeCurrency: true,
  } as any

  it('sends through the live fee currency check with the picker order', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(mockQuoteResult as any)
    const wallet = mockWallet()
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)
    jest.mocked(sendWithLiveFeeCurrency).mockResolvedValueOnce({
      hash: MOCK_TX_HASH,
      tx: {} as any,
      feeCurrency: mockUsdm,
      attempts: 2,
    })

    await expectSaga(
      executeDollarsSpend7702Saga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.select.selector(tokensByIdSelector), mockTokensById],
        [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative, mockUsdm]],
        [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult],
        [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
        [matchers.call.fn(getConnectedUnlockedAccount), MOCK_WALLET],
      ])
      .put(multiSwapCompleted())
      .silentRun()

    expect(sendWithLiveFeeCurrency).toHaveBeenCalledTimes(1)
    const args = jest.mocked(sendWithLiveFeeCurrency).mock.calls[0][0]
    expect(args.feeCurrencies.map((fc) => fc.symbol)).toEqual(['CELO', 'USDm'])
    expect(args.report).toEqual({ feature: 'dollars_spend', provider: 'internal' })
    expect(args.tx).toEqual(
      expect.objectContaining({ from: MOCK_WALLET, to: MOCK_WALLET, gas: BigInt(500000) })
    )
    expect((args.tx as any).feeCurrency).toBeUndefined()
  })

  it('prepares in the next candidate when the gas estimate fails in the chosen one', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(mockQuoteResult as any)
    const wallet = mockWallet()
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)
    jest.mocked(tryEstimateTransactions).mockResolvedValueOnce(null)

    await expectSaga(
      executeDollarsSpend7702Saga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.select.selector(tokensByIdSelector), mockTokensById],
        [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative, mockUsdm]],
        [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult],
        [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
        [matchers.call.fn(getConnectedUnlockedAccount), MOCK_WALLET],
      ])
      .put(multiSwapCompleted())
      .silentRun()

    const args = jest.mocked(sendWithLiveFeeCurrency).mock.calls[0][0]
    expect(args.feeCurrencies.map((fc) => fc.symbol)).toEqual(['USDm', 'CELO'])
    expect((args.tx as any).feeCurrency).toBe(mockUsdm.address)
    expect(wallet.sendTransaction).toHaveBeenCalledTimes(1)
  })

  it('does not cascade on non-fee-currency errors (user-rejected, slippage, RPC)', async () => {
    jest.useRealTimers()
    jest.mocked(getFeatureGate).mockReturnValue(true)
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(mockQuoteResult as any)
    // user-rejected error: cascade must NOT mask this with a retry.
    const sendTx = jest.fn().mockRejectedValue(new Error('user rejected the request'))
    const wallet = mockWallet({ sendTx })
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)

    try {
      await expectSaga(
        executeDollarsSpend7702Saga,
        executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
      )
        .provide([
          [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
          [matchers.select.selector(tokensByIdSelector), mockTokensById],
          [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
          [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult],
          [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
          [matchers.call.fn(getConnectedUnlockedAccount), MOCK_WALLET],
        ])
        .put.actionType(multiSwapStepFailed.type)
        .not.put.actionType(multiSwapCompleted.type)
        .silentRun(500)
    } finally {
      jest.useFakeTimers()
    }
    // Cascade only fires on fee-currency-looking failures. user-rejected is
    // terminal — sendTransaction must be called exactly once even though CELO
    // is available as an alternative.
    expect(sendTx).toHaveBeenCalledTimes(1)
  })

  it('dispatches multiSwapStepFailed when a quote refetch throws (flag on)', async () => {
    jest.useRealTimers()
    jest.mocked(getFeatureGate).mockReturnValue(true)
    const quoteError = new Error('Squid 500')

    try {
      await expectSaga(
        executeDollarsSpend7702Saga,
        executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
      )
        .provide([
          [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
          [matchers.select.selector(tokensByIdSelector), mockTokensById],
          [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
          [matchers.call.fn(fetchSwapQuoteForExecution), throwError(quoteError)],
        ])
        .put.actionType(multiSwapStepFailed.type)
        .not.put.actionType(multiSwapCompleted.type)
        .silentRun(500)
    } finally {
      jest.useFakeTimers()
    }
  })

  // One preflight at the multi-coin slippage (1.5%). The guard refuses any
  // wider gap, so a revert ends the swap instead of retrying wider.
  describe('preflight simulate at one slippage', () => {
    // The default preflight helper mock: returns `ok: true` so tests that do
    // not specifically exercise the retry loop keep passing unchanged. To
    // exercise the loop, override this provider with a per-call sequence via
    // `jest.fn()` that returns different values on successive invocations.
    const preflightOk = () => Promise.resolve({ ok: true as const })
    const preflightRevert = () =>
      Promise.resolve({
        ok: false as const,
        kind: 'revert' as const,
        errorMessage:
          'The contract function "execute" reverted with the following signature: execution reverted for an unknown reason.',
      })

    it('submits after preflight OK on the first slippage attempt (1.5%)', async () => {
      jest.useRealTimers()
      jest.mocked(getFeatureGate).mockReturnValue(true)
      jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(mockQuoteResult as any)
      const wallet = mockWallet()
      jest.mocked(getViemWallet as any).mockReturnValue(wallet)

      // Track calls via dynamic providers (matchers.call.fn intercepts the
      // effect before the underlying jest mock, so the mock's own call counter
      // stays at 0 - we rely on the dynamic handler's call count instead).
      const quoteHandler = jest.fn(() => Promise.resolve(mockQuoteResult))
      const preflightHandler = jest.fn(preflightOk)

      try {
        await expectSaga(
          executeDollarsSpend7702Saga,
          executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
        )
          .provide([
            [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
            [matchers.select.selector(tokensByIdSelector), mockTokensById],
            [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
            [matchers.call.fn(fetchSwapQuoteForExecution), dynamic(quoteHandler)],
            [matchers.call.fn(preflightBatchSimulate), dynamic(preflightHandler)],
            [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
            [matchers.call.fn(getConnectedUnlockedAccount), MOCK_WALLET],
          ])
          .put.actionType(multiSwapStepSucceeded.type)
          .put.actionType(multiSwapCompleted.type)
          .silentRun(500)
      } finally {
        jest.useFakeTimers()
      }
      // Preflight OK on the first attempt: build helper runs once
      // (quoteHandler called exactly once per step), preflight called once,
      // sendTransaction called once for the winning attempt.
      expect(quoteHandler).toHaveBeenCalledTimes(1)
      expect(preflightHandler).toHaveBeenCalledTimes(1)
      expect(wallet.sendTransaction).toHaveBeenCalledTimes(1)
    })

    it('asks every leg at 1.5% slippage for the same destination, with the 1.5% guard cap', async () => {
      jest.useRealTimers()
      jest.mocked(getFeatureGate).mockReturnValue(true)
      const wallet = mockWallet()
      jest.mocked(getViemWallet as any).mockReturnValue(wallet)
      const stepUsdm: SpendStep = {
        tokenId: 'celo-mainnet:usdm',
        symbol: 'USDm',
        amountUsd: new BigNumber(20),
        amountTokenWhole: new BigNumber(20),
        decimals: 18,
      }
      const quoteHandler = jest.fn(() => Promise.resolve(mockQuoteResult))

      let result: any
      try {
        result = await expectSaga(
          executeDollarsSpend7702Saga,
          executeMultiSwap({ steps: [stepUsat, stepUsdm], toTokenId: 'celo-mainnet:copm' })
        )
          .provide([
            [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
            [
              matchers.select.selector(tokensByIdSelector),
              {
                ...mockTokensById,
                'celo-mainnet:usdm': {
                  ...mockFromTokenUsat,
                  tokenId: 'celo-mainnet:usdm',
                  decimals: 18,
                },
              },
            ],
            [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
            [matchers.call.fn(fetchSwapQuoteForExecution), dynamic(quoteHandler)],
            [matchers.call.fn(preflightBatchSimulate), { ok: true }],
            [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
            [matchers.call.fn(getConnectedUnlockedAccount), MOCK_WALLET],
          ])
          .silentRun(500)
      } finally {
        jest.useFakeTimers()
      }
      const legs = quoteArgs(result) as any[]
      expect(legs.map((args) => args.fromToken.tokenId)).toEqual([
        'celo-mainnet:usat',
        'celo-mainnet:usdm',
      ])
      for (const args of legs) {
        expect(args.toTokenId).toBe('celo-mainnet:copm')
        expect(args.slippagePercentage).toBe('1.5')
        expect(args.maxSlippagePercent).toBe(1.5)
      }
    })

    it('dispatches multiSwapStepFailed after one reverted preflight, without a wider retry', async () => {
      jest.useRealTimers()
      jest.mocked(getFeatureGate).mockReturnValue(true)
      jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(mockQuoteResult as any)
      const wallet = mockWallet()
      jest.mocked(getViemWallet as any).mockReturnValue(wallet)

      const preflightHandler = jest.fn().mockImplementation(preflightRevert)

      try {
        await expectSaga(
          executeDollarsSpend7702Saga,
          executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
        )
          .provide([
            [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
            [matchers.select.selector(tokensByIdSelector), mockTokensById],
            [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
            [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult],
            [matchers.call.fn(preflightBatchSimulate), dynamic(preflightHandler)],
          ])
          .put.actionType(multiSwapStepFailed.type)
          .not.put.actionType(multiSwapCompleted.type)
          .silentRun(3000)
      } finally {
        jest.useFakeTimers()
      }
      expect(preflightHandler).toHaveBeenCalledTimes(1)
      expect(wallet.sendTransaction).not.toHaveBeenCalled()
    })
  })
})

describe('7702 batch receipt', () => {
  const batchProviders = (wallet: any) => [
    [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
    [matchers.select.selector(tokensByIdSelector), mockTokensById],
    [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
    [matchers.call.fn(fetchSwapQuoteForExecution), mockQuoteResult],
    [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
    [matchers.call.fn(getConnectedUnlockedAccount), MOCK_WALLET],
    [matchers.call.fn(preflightBatchSimulate), { ok: true }],
  ]

  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getFeatureGate).mockReturnValue(true)
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(mockQuoteResult as any)
  })

  it('fails the legs, shows no success and reports the revert name when the batch reverts', async () => {
    jest.useRealTimers()
    jest
      .mocked(publicClient.celo.waitForTransactionReceipt)
      .mockResolvedValueOnce({ status: 'reverted' } as any)
    const wallet = mockWallet()
    try {
      await expectSaga(
        executeDollarsSpend7702Saga,
        executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
      )
        .provide([
          ...(batchProviders(wallet) as any),
          [matchers.call.fn(extractRevertReason), { selector: '0xd81b2f2e' }],
        ])
        .put.like({ action: { type: multiSwapLegFailed.type, payload: { index: 0 } } })
        .put.actionType(multiSwapStepFailed.type)
        .not.put.actionType(multiSwapStepSucceeded.type)
        .not.put.actionType(multiSwapCompleted.type)
        .silentRun(500)
    } finally {
      jest.useFakeTimers()
    }
    expect(wallet.sendTransaction).toHaveBeenCalledTimes(1)
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        feature: 'dollars_spend',
        action: 'atomic_batch_7702_reverted',
        errorCode: 'reverted_onchain',
        extra: expect.objectContaining({ revertName: 'AllowanceExpired' }),
      })
    )
  })

  it('keeps the legs submitted (no failure, no retry) when the receipt wait fails', async () => {
    jest.useRealTimers()
    jest
      .mocked(publicClient.celo.waitForTransactionReceipt)
      .mockRejectedValueOnce(new Error('timed out'))
    const wallet = mockWallet()
    try {
      await expectSaga(
        executeDollarsSpend7702Saga,
        executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
      )
        .provide(batchProviders(wallet) as any)
        .put(multiSwapLegSubmitted({ index: 0, attempt: 1 }))
        .not.put.actionType(multiSwapStepFailed.type)
        .not.put.actionType(multiSwapStepSucceeded.type)
        .not.put.actionType(multiSwapCompleted.type)
        .silentRun(500)
    } finally {
      jest.useFakeTimers()
    }
  })

  it('marks the legs succeeded only after a success receipt, waiting at most a minute', async () => {
    jest.useRealTimers()
    const wallet = mockWallet()
    try {
      await expectSaga(
        executeDollarsSpend7702Saga,
        executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
      )
        .provide(batchProviders(wallet) as any)
        .put(multiSwapStepSucceeded({ index: 0 }))
        .not.put.actionType(multiSwapStepFailed.type)
        .silentRun(500)
    } finally {
      jest.useFakeTimers()
    }
    expect(publicClient.celo.waitForTransactionReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ timeout: 60_000 })
    )
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('keeps the legs submitted (no failure, no retry) when something throws after broadcast', async () => {
    jest.useRealTimers()
    // Any throw between broadcast and a known outcome; here the timing event.
    jest.spyOn(txTiming, 'trackTxConfirmed').mockImplementationOnce(() => {
      throw new Error('analytics not ready')
    })
    const wallet = mockWallet()
    try {
      await expectSaga(
        executeDollarsSpend7702Saga,
        executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
      )
        .provide(batchProviders(wallet) as any)
        .put(multiSwapLegSubmitted({ index: 0, attempt: 1 }))
        .not.put.actionType(multiSwapStepFailed.type)
        .not.put.actionType(multiSwapCompleted.type)
        .silentRun(500)
    } finally {
      jest.useFakeTimers()
    }
    expect(wallet.sendTransaction).toHaveBeenCalledTimes(1)
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ action: 'atomic_batch_7702_after_broadcast' })
    )
  })
})

describe('7702 batch call by wallet code', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useRealTimers()
    jest.mocked(getFeatureGate).mockReturnValue(true)
  })

  it('sends executeBatch to a wallet on Simple7702Account', async () => {
    const wallet = mockWallet()
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)
    await expectSaga(
      executeDollarsSpend7702Saga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.select.selector(tokensByIdSelector), mockTokensById],
        [matchers.select.selector(feeCurrenciesSelector), [mockCeloNative]],
        [matchers.call.fn(readWalletCodeKind), 'target'],
        [matchers.call.fn(fetchSwapQuoteForExecution), mentoQuoteResult],
        [matchers.call.fn(getViemWallet), dynamic(() => wallet)],
        [matchers.call.fn(getConnectedUnlockedAccount), MOCK_WALLET],
      ])
      .put(multiSwapCompleted())
      .silentRun()

    expect(wallet.sendTransaction).toHaveBeenCalledTimes(1)
    const decoded = decodeFunctionData({
      abi: SIMPLE_7702_ACCOUNT_ABI,
      data: wallet.sendTransaction.mock.calls[0][0].data,
    })
    expect(decoded.functionName).toBe('executeBatch')
    expect(decoded.args[0].map((c) => c.data)).toEqual(
      mentoQuoteResult.batchCalls.map((c) => c.data)
    )
  })

  it('sends nothing to a wallet that is not activated', async () => {
    const wallet = mockWallet()
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)
    await expectSaga(
      executeDollarsSpend7702Saga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.call.fn(readWalletCodeKind), 'none'],
      ])
      .put(
        multiSwapStepFailed({ index: 0, errorMessage: 'batch needs an activated wallet (none)' })
      )
      .not.call.fn(fetchSwapQuoteForExecution)
      .silentRun()
    expect(wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('sends nothing when the wallet code cannot be read', async () => {
    const wallet = mockWallet()
    jest.mocked(getViemWallet as any).mockReturnValue(wallet)
    await expectSaga(
      executeDollarsSpend7702Saga,
      executeMultiSwap({ steps: [stepUsat], toTokenId: 'celo-mainnet:copm' })
    )
      .provide([
        [matchers.select.selector(walletAddressSelector), MOCK_WALLET],
        [matchers.call.fn(readWalletCodeKind), throwError(new Error('rpc down'))],
      ])
      .put(multiSwapStepFailed({ index: 0, errorMessage: 'Wallet check unavailable' }))
      .not.call.fn(fetchSwapQuoteForExecution)
      .silentRun()
    expect(wallet.sendTransaction).not.toHaveBeenCalled()
  })
})
