import BigNumber from 'bignumber.js'
import ReFiColombiaSubsidiesContract, {
  REFI_COLOMBIA_SUBSIDIES_ADDRESS,
} from 'src/subsidies/ReFiColombiaSubsidiesContract'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { NetworkId } from 'src/transactions/types'
import { prepareTransactions } from 'src/viem/prepareTransactions'
import { signAndBroadcast } from 'src/viem/signAndBroadcast'
import { getKeychainAccounts } from 'src/web3/contracts'
import { Address, encodeEventTopics, encodeAbiParameters, parseEther } from 'viem'
import ReFiColombiaSubsidies from 'src/abis/IReFiColombiaSubsidies'

jest.mock('src/viem/signAndBroadcast', () => ({ signAndBroadcast: jest.fn() }))
jest.mock('src/sentry/captureBusinessError', () => ({ captureBusinessError: jest.fn() }))
jest.mock('src/subsidies/subsidyEventHistory', () => ({
  getLastClaimTimestamp: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('src/utils/errors', () => ({
  classifyError: jest.fn(() => ({
    publicMessageKey: 'errors.public.generic',
    publicMessageFallback: 'Something went wrong',
    severity: 'error',
    technical: {},
  })),
}))

jest.mock('src/redux/store', () => ({
  store: {
    dispatch: jest.fn(),
    getState: jest.fn(),
  },
}))

jest.mock('src/viem', () => {
  const celo = {
    getCode: jest.fn(),
    readContract: jest.fn(),
    simulateContract: jest.fn(),
    waitForTransactionReceipt: jest.fn(),
    getBlockNumber: jest.fn(),
    getLogs: jest.fn(),
    getTransactionCount: jest.fn(),
  }
  return {
    publicClient: { celo },
    // Answers like the main client so call counts cover both RPCs; its own mocks show
    // which attempt reached it.
    celoReadFallbackClient: {
      readContract: jest.fn((...args: unknown[]) => celo.readContract(...args)),
      simulateContract: jest.fn((...args: unknown[]) => celo.simulateContract(...args)),
    },
  }
})

jest.mock('src/viem/prepareTransactions', () => ({
  prepareTransactions: jest.fn(),
}))

jest.mock('src/viem/getLockableWallet', () => ({
  __esModule: true,
  default: jest.fn(),
}))

jest.mock('src/web3/contracts', () => ({
  getKeychainAccounts: jest.fn(),
}))

jest.mock('src/tokens/selectors', () => ({
  feeCurrenciesSelector: jest.fn().mockReturnValue([]),
}))

jest.mock('src/web3/networkConfig', () => ({
  __esModule: true,
  default: {
    viemChain: { celo: { id: 42220, name: 'Celo' } },
    networkToNetworkId: { celo: 'celo-mainnet' },
    defaultNetworkId: 'celo-mainnet',
  },
  networkIdToNetwork: { 'celo-mainnet': 'celo' },
}))

// The live fee currency check has its own tests. Here it stands in as one
// local sign + broadcast with the pending nonce (the signAndBroadcast mock),
// so the claim flow assertions stay readable.
jest.mock('src/viem/feeCurrencyAtSend', () => ({
  sendWithLiveFeeCurrency: jest.fn(async ({ wallet, tx }: any) => {
    const { publicClient } = jest.requireMock('src/viem')
    const { signAndBroadcast } = jest.requireMock('src/viem/signAndBroadcast')
    const sent = { ...tx, nonce: await publicClient.celo.getTransactionCount() }
    return { hash: await signAndBroadcast(wallet, publicClient.celo, sent), tx: sent, attempts: 1 }
  }),
}))

const mockWalletAddress: Address = '0x0000000000000000000000000000000000000abc'

const buildTokenBalance = (overrides: Partial<any>) => ({
  tokenId: 'celo-mainnet:0x000',
  address: '0x000',
  symbol: 'CELO',
  decimals: 18,
  balance: new BigNumber(0),
  priceUsd: new BigNumber(1),
  networkId: NetworkId['celo-mainnet'],
  isFeeCurrency: true,
  isNative: false,
  ...overrides,
})

describe('ReFiColombiaSubsidiesContract.claimSubsidy', () => {
  let mockWallet: { signTransaction: jest.Mock; sendRawTransaction: jest.Mock }

  beforeEach(() => {
    jest.clearAllMocks()

    mockWallet = { signTransaction: jest.fn(), sendRawTransaction: jest.fn() }
    jest.mocked(signAndBroadcast).mockResolvedValue('0xclaimtxhash')
    const getLockableViemWallet = require('src/viem/getLockableWallet').default
    getLockableViemWallet.mockReturnValue(mockWallet)
    ;(getKeychainAccounts as jest.Mock).mockResolvedValue({})

    const { publicClient } = require('src/viem')
    publicClient.celo.getCode.mockResolvedValue('0xdeployedcode')
    publicClient.celo.readContract.mockResolvedValue(true) // isBeneficiary
    publicClient.celo.simulateContract.mockResolvedValue({})
    publicClient.celo.waitForTransactionReceipt.mockResolvedValue({
      status: 'success',
      blockNumber: BigInt(1),
      logs: [],
    })
    publicClient.celo.getTransactionCount.mockResolvedValue(7)
    publicClient.celo.getBlockNumber.mockResolvedValue(BigInt(1000))
    publicClient.celo.getLogs.mockResolvedValue([])
  })

  it('selects COPm as fee currency when wallet holds only COPm', async () => {
    const copmAddress = '0x8a567e2ae79ca692bd748ab832081c45de4041ea' as Address
    const copmToken = buildTokenBalance({
      tokenId: 'celo-mainnet:0x8a567e2ae79ca692bd748ab832081c45de4041ea',
      address: copmAddress,
      symbol: 'COPm',
      decimals: 18,
      balance: new BigNumber(100000),
      isFeeCurrency: true,
      isNative: false,
    })

    const { feeCurrenciesSelector } = require('src/tokens/selectors')
    ;(feeCurrenciesSelector as jest.Mock).mockReturnValue([copmToken])
    ;(prepareTransactions as jest.Mock).mockResolvedValue({
      type: 'possible',
      feeCurrency: copmToken,
      transactions: [
        {
          to: REFI_COLOMBIA_SUBSIDIES_ADDRESS,
          data: '0xencoded',
          gas: BigInt(100000),
          maxFeePerGas: BigInt(1000),
          maxPriorityFeePerGas: BigInt(100),
          feeCurrency: copmAddress,
        },
      ],
    })

    const result = await ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)

    expect(prepareTransactions).toHaveBeenCalledTimes(1)
    const { sendWithLiveFeeCurrency } = jest.requireMock('src/viem/feeCurrencyAtSend')
    expect(sendWithLiveFeeCurrency).toHaveBeenCalledWith(
      expect.objectContaining({
        wallet: mockWallet,
        network: 'celo',
        report: { feature: 'reficolombia', provider: 'refi-colombia' },
      })
    )
    expect(signAndBroadcast).toHaveBeenCalledWith(
      mockWallet,
      expect.anything(),
      expect.objectContaining({
        to: REFI_COLOMBIA_SUBSIDIES_ADDRESS,
        feeCurrency: copmAddress,
        nonce: 7,
      })
    )
    expect(result).toEqual({ status: 'success', txHash: '0xclaimtxhash' })
  })

  it('selects USDm as fee currency when wallet holds only USDm', async () => {
    const usdmAddress = '0x765de816845861e75a25fca122bb6898b8b1282a' as Address
    const usdmToken = buildTokenBalance({
      tokenId: 'celo-mainnet:0x765de816845861e75a25fca122bb6898b8b1282a',
      address: usdmAddress,
      symbol: 'USDm',
      decimals: 18,
      balance: new BigNumber(50),
      isFeeCurrency: true,
      isNative: false,
    })

    const { feeCurrenciesSelector } = require('src/tokens/selectors')
    ;(feeCurrenciesSelector as jest.Mock).mockReturnValue([usdmToken])
    ;(prepareTransactions as jest.Mock).mockResolvedValue({
      type: 'possible',
      feeCurrency: usdmToken,
      transactions: [
        {
          to: REFI_COLOMBIA_SUBSIDIES_ADDRESS,
          data: '0xencoded',
          gas: BigInt(100000),
          maxFeePerGas: BigInt(1000),
          maxPriorityFeePerGas: BigInt(100),
          feeCurrency: usdmAddress,
        },
      ],
    })

    const result = await ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)

    expect(signAndBroadcast).toHaveBeenCalledWith(
      mockWallet,
      expect.anything(),
      expect.objectContaining({ feeCurrency: usdmAddress })
    )
    expect(result.status).toBe('success')
  })

  it('fails with insufficient_gas and sends nothing when no fee currency has enough balance', async () => {
    const { feeCurrenciesSelector } = require('src/tokens/selectors')
    ;(feeCurrenciesSelector as jest.Mock).mockReturnValue([])
    ;(prepareTransactions as jest.Mock).mockResolvedValue({
      type: 'not-enough-balance-for-gas',
      feeCurrencies: [],
    })

    const result = await ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)

    expect(signAndBroadcast).not.toHaveBeenCalled()
    expect(result).toEqual({
      status: 'failed',
      code: 'insufficient_gas',
      error: 'insufficient_gas',
    })
  })

  it('passes the prioritized fee currency list from selectors to prepareTransactions', async () => {
    const celo = buildTokenBalance({
      tokenId: 'celo-mainnet:celo',
      symbol: 'CELO',
      address: '0x471ece3750da237f93b8e339c536989b8978a438' as Address,
      isNative: true,
      balance: new BigNumber(1),
    })
    const copm = buildTokenBalance({
      tokenId: 'celo-mainnet:copm',
      symbol: 'COPm',
      address: '0x8a567e2ae79ca692bd748ab832081c45de4041ea' as Address,
      balance: new BigNumber(50000),
    })

    const { feeCurrenciesSelector } = require('src/tokens/selectors')
    ;(feeCurrenciesSelector as jest.Mock).mockReturnValue([celo, copm])
    ;(prepareTransactions as jest.Mock).mockResolvedValue({
      type: 'possible',
      feeCurrency: celo,
      transactions: [
        {
          to: REFI_COLOMBIA_SUBSIDIES_ADDRESS,
          data: '0xencoded',
          gas: BigInt(100000),
          maxFeePerGas: BigInt(1000),
          maxPriorityFeePerGas: BigInt(100),
        },
      ],
    })

    await ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)

    const callArg = (prepareTransactions as jest.Mock).mock.calls[0][0]
    expect(callArg.feeCurrencies.length).toBeGreaterThan(0)
    expect(callArg.baseTransactions[0].to).toBe(REFI_COLOMBIA_SUBSIDIES_ADDRESS)
    expect(callArg.origin).toBe('reficolombia')
  })
})

describe('ReFiColombiaSubsidiesContract claim outcomes and status', () => {
  const copm = buildTokenBalance({ symbol: 'COPm', balance: new BigNumber(1000) })
  const possible = {
    type: 'possible',
    feeCurrency: copm,
    transactions: [{ to: REFI_COLOMBIA_SUBSIDIES_ADDRESS, data: '0xencoded', gas: BigInt(1) }],
  }

  beforeEach(() => {
    jest.clearAllMocks()
    const getLockableViemWallet = require('src/viem/getLockableWallet').default
    getLockableViemWallet.mockReturnValue({})
    ;(getKeychainAccounts as jest.Mock).mockResolvedValue({})
    const { feeCurrenciesSelector } = require('src/tokens/selectors')
    ;(feeCurrenciesSelector as jest.Mock).mockReturnValue([copm])
    ;(prepareTransactions as jest.Mock).mockResolvedValue(possible)
    jest.mocked(signAndBroadcast).mockResolvedValue('0xclaimtxhash')
    const { publicClient } = require('src/viem')
    publicClient.celo.getCode.mockResolvedValue('0xdeployedcode')
    publicClient.celo.readContract.mockResolvedValue(true)
    publicClient.celo.simulateContract.mockResolvedValue({})
    publicClient.celo.getTransactionCount.mockResolvedValue(1)
  })

  const client = () => require('src/viem').publicClient.celo

  it('returns the claimed amount from the SubsidyClaimed event', async () => {
    const event = ReFiColombiaSubsidies.abi.find(
      (item: any) => item.type === 'event' && item.name === 'SubsidyClaimed'
    ) as any
    const indexed = event.inputs.filter((input: any) => input.indexed)
    const plain = event.inputs.filter((input: any) => !input.indexed)
    const values: Record<string, unknown> = {
      beneficiaryAddress: mockWalletAddress,
      amount: parseEther('25000'),
      contractBalance: parseEther('1000000'),
    }
    client().waitForTransactionReceipt.mockResolvedValue({
      status: 'success',
      logs: [
        {
          address: REFI_COLOMBIA_SUBSIDIES_ADDRESS,
          topics: encodeEventTopics({
            abi: [event],
            eventName: 'SubsidyClaimed',
            args: Object.fromEntries(indexed.map((i: any) => [i.name, values[i.name]])),
          } as any),
          data: encodeAbiParameters(
            plain,
            plain.map((i: any) => values[i.name])
          ),
          blockNumber: BigInt(1),
          logIndex: 0,
          transactionHash: '0xclaimtxhash',
          transactionIndex: 0,
          blockHash: '0x01',
          removed: false,
        },
      ],
    })
    await expect(ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)).resolves.toEqual({
      status: 'success',
      txHash: '0xclaimtxhash',
      amount: '25000',
    })
  })

  it('is pending when the receipt does not arrive', async () => {
    client().waitForTransactionReceipt.mockRejectedValue(new Error('Timed out'))
    await expect(ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)).resolves.toEqual({
      status: 'pending',
      txHash: '0xclaimtxhash',
    })
  })

  it('fails with the recovered reason when the claim reverts on chain', async () => {
    client().waitForTransactionReceipt.mockResolvedValue({ status: 'reverted', logs: [] })
    client()
      .simulateContract.mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('Cannot claim yet'))
    await expect(ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)).resolves.toEqual(
      expect.objectContaining({ status: 'failed', code: 'already_claimed_this_week' })
    )
  })

  it('fails without sending when the broadcast never reached the node', async () => {
    client().waitForTransactionReceipt.mockResolvedValue({ status: 'success', logs: [] })
    jest.mocked(signAndBroadcast).mockRejectedValue(new Error('insufficient funds for gas'))
    await expect(ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)).resolves.toEqual({
      status: 'failed',
      code: 'insufficient_gas',
      error: 'insufficient_gas',
      txHash: undefined,
    })
  })

  it('checks the cooldown before preparing anything', async () => {
    jest.mocked(captureBusinessError).mockClear()
    client().simulateContract.mockRejectedValue(new Error('Cannot claim yet'))
    await expect(ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)).resolves.toEqual(
      expect.objectContaining({ status: 'failed', code: 'already_claimed_this_week' })
    )
    expect(prepareTransactions).not.toHaveBeenCalled()
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('keeps a cooldown refused at send time out of Sentry', async () => {
    jest.mocked(captureBusinessError).mockClear()
    jest.mocked(signAndBroadcast).mockRejectedValue(new Error('execution reverted'))
    client()
      .simulateContract.mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('Cannot claim yet'))
    await expect(ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)).resolves.toEqual(
      expect.objectContaining({ status: 'failed', code: 'already_claimed_this_week' })
    )
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('keeps a beneficiary refusal at send time out of Sentry', async () => {
    jest.mocked(captureBusinessError).mockClear()
    jest.mocked(signAndBroadcast).mockRejectedValue(new Error('Not beneficiary'))
    await expect(ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)).resolves.toEqual(
      expect.objectContaining({ status: 'failed', code: 'not_beneficiary' })
    )
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('still reports a real send failure to Sentry', async () => {
    jest.mocked(captureBusinessError).mockClear()
    jest.mocked(signAndBroadcast).mockRejectedValue(new Error('insufficient funds for gas'))
    await ReFiColombiaSubsidiesContract.claimSubsidy(mockWalletAddress)
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ action: 'claim_subsidy', errorCode: 'insufficient_gas' })
    )
  })

  it('a network failure on the beneficiary check is an error, not "not eligible"', async () => {
    client().readContract.mockRejectedValue(new Error('HTTP request failed'))
    const failure = ReFiColombiaSubsidiesContract.getUBIStatus(mockWalletAddress).catch(
      (error: Error) => error
    )
    // The retry waits before its second attempt.
    await jest.advanceTimersByTimeAsync(1000)
    expect(((await failure) as Error).message).toBe('HTTP request failed')
  })
})

describe('ReFiColombiaSubsidiesContract.getUBIStatus on slow or failing RPC', () => {
  const DAY = 24 * 60 * 60
  const wallet = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address
  const client = () => require('src/viem').publicClient.celo
  const history = () => require('src/subsidies/subsidyEventHistory').getLastClaimTimestamp

  beforeEach(() => {
    // Real timers unless a test fakes them: the retry pause is part of what is tested.
    jest.useRealTimers()
    jest.clearAllMocks()
    client().readContract.mockReset().mockResolvedValue(true)
    client().simulateContract.mockReset().mockResolvedValue({})
    history().mockReset().mockResolvedValue(undefined)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('a failed claim simulation is an error, never "puedes reclamar"', async () => {
    client().simulateContract.mockRejectedValue(new Error('HTTP request failed'))
    await expect(ReFiColombiaSubsidiesContract.getUBIStatus(wallet(1))).rejects.toThrow(
      'HTTP request failed'
    )
    expect(client().simulateContract).toHaveBeenCalledTimes(2)
  })

  it('retries once and returns the status when the second read answers', async () => {
    client().simulateContract.mockRejectedValueOnce(new Error('HTTP request failed'))
    await expect(ReFiColombiaSubsidiesContract.getUBIStatus(wallet(2))).resolves.toEqual(
      expect.objectContaining({ isBeneficiary: true, hasClaimedThisWeek: false })
    )
    expect(client().simulateContract).toHaveBeenCalledTimes(2)
  })

  it('sends the retry to the second Celo RPC', async () => {
    const fallback = require('src/viem').celoReadFallbackClient
    client().simulateContract.mockRejectedValueOnce(new Error('HTTP request failed'))
    await expect(ReFiColombiaSubsidiesContract.getUBIStatus(wallet(20))).resolves.toEqual(
      expect.objectContaining({ isBeneficiary: true, hasClaimedThisWeek: false })
    )
    expect(fallback.simulateContract).toHaveBeenCalledTimes(1)
    expect(fallback.readContract).toHaveBeenCalledTimes(1)
  })

  it('gives up after two bounded attempts when the RPC never answers', async () => {
    jest.useFakeTimers()
    client().simulateContract.mockReturnValue(new Promise(() => undefined))
    const result = ReFiColombiaSubsidiesContract.getUBIStatus(wallet(3))
    const failure = result.catch((error: Error) => error)
    await jest.advanceTimersByTimeAsync(8000)
    await jest.advanceTimersByTimeAsync(1000)
    await jest.advanceTimersByTimeAsync(8000)
    expect(((await failure) as Error).message).toContain('timed out')
    expect(client().simulateContract).toHaveBeenCalledTimes(2)
  })

  it('reads the beneficiary, the claim window and the history in parallel', async () => {
    jest.useFakeTimers()
    const answerAfter = (ms: number, value: unknown) =>
      new Promise((resolve) => setTimeout(() => resolve(value), ms))
    client().readContract.mockImplementation(() => answerAfter(6000, true))
    client().simulateContract.mockImplementation(() => answerAfter(6000, {}))
    history().mockImplementation(() => answerAfter(6000, undefined))
    let status: unknown = null
    void ReFiColombiaSubsidiesContract.getUBIStatus(wallet(4)).then((value) => {
      status = value
    })
    await jest.advanceTimersByTimeAsync(6000)
    expect(status).toEqual(
      expect.objectContaining({ isBeneficiary: true, hasClaimedThisWeek: false })
    )
  })

  it('a bare revert counts as claimed only when the history shows a claim this week', async () => {
    const now = Math.floor(Date.now() / 1000)
    client().simulateContract.mockRejectedValue(new Error('execution reverted'))
    history().mockResolvedValueOnce(now - DAY)
    await expect(ReFiColombiaSubsidiesContract.getUBIStatus(wallet(5))).resolves.toEqual(
      expect.objectContaining({ hasClaimedThisWeek: true, nextClaimAvailable: now + 6 * DAY })
    )
    history().mockResolvedValueOnce(now - 8 * DAY)
    await expect(ReFiColombiaSubsidiesContract.getUBIStatus(wallet(6))).resolves.toEqual(
      expect.objectContaining({ hasClaimedThisWeek: false })
    )
  })

  it('a slow claim history does not block the status', async () => {
    history().mockRejectedValue(new Error('backend down'))
    client().simulateContract.mockRejectedValue(new Error('Cannot claim yet'))
    await expect(ReFiColombiaSubsidiesContract.getUBIStatus(wallet(7))).resolves.toEqual({
      isBeneficiary: true,
      hasClaimedThisWeek: true,
      lastClaimTimestamp: undefined,
      nextClaimAvailable: undefined,
    })
  })

  it('reuses a claim from an earlier read while its week lasts', async () => {
    const now = Math.floor(Date.now() / 1000)
    client().simulateContract.mockRejectedValueOnce(new Error('Cannot claim yet'))
    history().mockResolvedValueOnce(now - DAY)
    await ReFiColombiaSubsidiesContract.getUBIStatus(wallet(8))
    client().simulateContract.mockRejectedValue(new Error('HTTP request failed'))
    await expect(ReFiColombiaSubsidiesContract.getUBIStatus(wallet(8))).resolves.toEqual(
      expect.objectContaining({ hasClaimedThisWeek: true })
    )
  })

  it('a bare revert without claim history is unknown, never "puedes reclamar"', async () => {
    client().simulateContract.mockRejectedValue(new Error('execution reverted'))
    history().mockRejectedValue(new Error('history unavailable'))
    await expect(ReFiColombiaSubsidiesContract.getUBIStatus(wallet(30))).rejects.toThrow(
      'subsidy claim window unknown'
    )
  })

  it('never reuses an earlier "puedes reclamar"', async () => {
    await expect(ReFiColombiaSubsidiesContract.getUBIStatus(wallet(9))).resolves.toEqual(
      expect.objectContaining({ hasClaimedThisWeek: false })
    )
    client().simulateContract.mockRejectedValue(new Error('HTTP request failed'))
    await expect(ReFiColombiaSubsidiesContract.getUBIStatus(wallet(9))).rejects.toThrow(
      'HTTP request failed'
    )
  })

  it('a claim made on this phone is kept for its week, not after', () => {
    const now = Math.floor(Date.now() / 1000)
    ReFiColombiaSubsidiesContract.recordClaim(wallet(10), now)
    expect(ReFiColombiaSubsidiesContract.getLastKnownClaim(wallet(10))).toEqual(
      expect.objectContaining({ hasClaimedThisWeek: true })
    )
    expect(
      ReFiColombiaSubsidiesContract.getLastKnownClaim(wallet(10), (now + 7 * DAY + 1) * 1000)
    ).toBeNull()
  })
})
