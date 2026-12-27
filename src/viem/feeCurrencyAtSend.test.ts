import BigNumber from 'bignumber.js'
import { STATIC_GAS_PADDING } from 'src/config'
import { addFeeCurrencyBreadcrumb } from 'src/sentry/breadcrumbs'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { TokenBalance } from 'src/tokens/slice'
import { Network, NetworkId } from 'src/transactions/types'
import {
  isFeeCurrencyRefusalError,
  isInsufficientFundsError,
  lookupBroadcastTransaction,
  readLiveFeeCurrencyBalances,
  repriceForFeeCurrency,
  sendWithLiveFeeCurrency,
  spendTokenIsShort,
  withLiveSpendBalances,
} from 'src/viem/feeCurrencyAtSend'
import { TransactionRequest } from 'src/viem/prepareTransactions'
import { TransactionNotFoundError, keccak256 } from 'viem'

const mockGetBalance = jest.fn()
const mockReadContract = jest.fn()
const mockGetTransaction = jest.fn()
const mockGetTransactionCount = jest.fn()
jest.mock('src/viem', () => ({
  publicClient: {
    celo: {
      getBalance: (...args: any[]) => mockGetBalance(...args),
      readContract: (...args: any[]) => mockReadContract(...args),
      getTransaction: (...args: any[]) => mockGetTransaction(...args),
      getTransactionCount: (...args: any[]) => mockGetTransactionCount(...args),
    },
  },
  appPublicClient: {},
}))
jest.mock('src/utils/sleep', () => ({ sleep: jest.fn(async () => undefined) }))
jest.mock('src/sentry/captureBusinessError', () => ({ captureBusinessError: jest.fn() }))
jest.mock('src/sentry/breadcrumbs', () => ({ addFeeCurrencyBreadcrumb: jest.fn() }))
jest.mock('src/viem/estimateFeesPerGas', () => ({
  estimateFeesPerGas: jest.fn(async () => ({
    maxFeePerGas: BigInt(10_000_000_000),
    maxPriorityFeePerGas: BigInt(1_000_000_000),
    baseFeePerGas: BigInt(5_000_000_000),
  })),
}))

const account = '0x0000000000000000000000000000000000000001'
const celo = {
  tokenId: 'celo-mainnet:native',
  networkId: NetworkId['celo-mainnet'],
  symbol: 'CELO',
  decimals: 18,
  isNative: true,
  address: null,
  balance: new BigNumber(5),
} as unknown as TokenBalance
const usdc = {
  tokenId: 'celo-mainnet:usdc',
  networkId: NetworkId['celo-mainnet'],
  symbol: 'USDC',
  decimals: 6,
  address: '0xceba9300f2b948710d2653dd7b07f33a8b32118c',
  balance: new BigNumber(9),
} as unknown as TokenBalance

describe('readLiveFeeCurrencyBalances', () => {
  beforeEach(() => jest.clearAllMocks())

  it('replaces cached balances with on-chain ones in token units', async () => {
    mockGetBalance.mockResolvedValue(BigInt('1500000000000000'))
    mockReadContract.mockResolvedValue(BigInt(2_500_000))
    const live = await readLiveFeeCurrencyBalances(Network.Celo, [celo, usdc], account)
    expect(live.map((t) => t.balance.toString())).toEqual(['0.0015', '2.5'])
    expect(mockReadContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: usdc.address, functionName: 'balanceOf', args: [account] })
    )
  })

  it('keeps the cached balance when a read fails', async () => {
    mockGetBalance.mockRejectedValue(new Error('rpc down'))
    mockReadContract.mockResolvedValue(BigInt(1_000_000))
    const live = await readLiveFeeCurrencyBalances(Network.Celo, [celo, usdc], account)
    expect(live.map((t) => t.balance.toString())).toEqual(['5', '1'])
  })
})

describe('withLiveSpendBalances', () => {
  beforeEach(() => jest.clearAllMocks())

  it('uses the on-chain balance of a spent token that is also a fee currency', async () => {
    mockGetBalance.mockResolvedValue(BigInt('2000000000000000000'))
    mockReadContract.mockResolvedValue(BigInt(3_000_000))
    const live = await withLiveSpendBalances({
      network: Network.Celo,
      spendToken: usdc,
      feeCurrencies: [celo, usdc],
      address: account,
    })
    expect(live.spendToken.balance.toString()).toBe('3')
    expect(live.feeCurrencies.map((t) => t.balance.toString())).toEqual(['2', '3'])
    expect(mockReadContract).toHaveBeenCalledTimes(1)
  })

  it('reads a spent token that is not a fee currency on its own', async () => {
    mockGetBalance.mockResolvedValue(BigInt('1000000000000000000'))
    mockReadContract.mockResolvedValue(BigInt(1_500_000))
    const xaut = {
      ...usdc,
      tokenId: 'celo-mainnet:xaut0',
      symbol: 'XAUt0',
      address: '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff',
    } as unknown as TokenBalance
    const live = await withLiveSpendBalances({
      network: Network.Celo,
      spendToken: xaut,
      feeCurrencies: [celo],
      address: account,
    })
    expect(live.spendToken.balance.toString()).toBe('1.5')
    expect(mockReadContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: xaut.address, functionName: 'balanceOf' })
    )
  })
})

describe('spendTokenIsShort', () => {
  // Fee in CELO: 100k gas at 10 gwei = 0.001 CELO.
  const txInCelo = {
    from: account,
    to: account,
    gas: BigInt(100_000),
    maxFeePerGas: BigInt(10_000_000_000),
  } as TransactionRequest

  it('is true when the spent token balance is below the amount', () => {
    expect(
      spendTokenIsShort({
        tx: txInCelo,
        liveFeeCurrencies: [celo, usdc],
        spend: { tokenId: usdc.tokenId, amount: new BigNumber(10) },
        noOtherFeeCurrency: false,
      })
    ).toBe(true)
  })

  it('is false when the amount fits and another currency pays the fee', () => {
    expect(
      spendTokenIsShort({
        tx: txInCelo,
        liveFeeCurrencies: [celo, usdc],
        spend: { tokenId: usdc.tokenId, amount: new BigNumber(9) },
        noOtherFeeCurrency: false,
      })
    ).toBe(false)
  })

  it('is true when the fee is paid in the spent token, amount + fee do not fit and nothing else pays', () => {
    expect(
      spendTokenIsShort({
        tx: txInCelo,
        liveFeeCurrencies: [celo],
        spend: { tokenId: celo.tokenId, amount: new BigNumber(5) },
        noOtherFeeCurrency: true,
      })
    ).toBe(true)
    expect(
      spendTokenIsShort({
        tx: txInCelo,
        liveFeeCurrencies: [celo],
        spend: { tokenId: celo.tokenId, amount: new BigNumber(4.99) },
        noOtherFeeCurrency: true,
      })
    ).toBe(false)
  })

  it('is false when the tx has no gas fields to price the fee', () => {
    expect(
      spendTokenIsShort({
        tx: { from: account, to: account } as TransactionRequest,
        liveFeeCurrencies: [celo],
        spend: { tokenId: celo.tokenId, amount: new BigNumber(4.99) },
        noOtherFeeCurrency: true,
      })
    ).toBe(false)
  })

  it('is false when the spent token is not a fee currency', () => {
    expect(
      spendTokenIsShort({
        tx: txInCelo,
        liveFeeCurrencies: [celo, usdc],
        spend: { tokenId: 'celo-mainnet:xaut0', amount: new BigNumber(100) },
        noOtherFeeCurrency: true,
      })
    ).toBe(false)
  })
})

describe('isInsufficientFundsError', () => {
  it('finds the node message deep in the cause chain', () => {
    const error = new Error('Transaction failed') as any
    error.cause = { message: 'RPC error', cause: { details: 'insufficient funds for gas' } }
    expect(isInsufficientFundsError(error)).toBe(true)
  })

  it('is false for other errors', () => {
    expect(isInsufficientFundsError(new Error('nonce too low'))).toBe(false)
    expect(isInsufficientFundsError(undefined)).toBe(false)
  })
})

describe('isFeeCurrencyRefusalError', () => {
  it('matches a fee currency refusal anywhere in the cause chain', () => {
    const error = new Error('send failed', {
      cause: { details: 'fee currency not whitelisted' },
    } as any)
    expect(isFeeCurrencyRefusalError(error)).toBe(true)
    expect(isFeeCurrencyRefusalError(new Error('could not get exchange rate'))).toBe(true)
  })

  it('matches the node texts for a refused fee currency', () => {
    expect(isFeeCurrencyRefusalError(new Error('non-whitelisted fee currency address'))).toBe(true)
    expect(isFeeCurrencyRefusalError(new Error('unregistered fee-currency address'))).toBe(true)
    expect(isFeeCurrencyRefusalError(new Error('fee currency not allowlisted'))).toBe(true)
  })

  it('ignores other errors', () => {
    expect(isFeeCurrencyRefusalError(new Error('exchange rate service unavailable'))).toBe(false)
    expect(isFeeCurrencyRefusalError(new Error('fee currency balance read failed'))).toBe(false)
    expect(isFeeCurrencyRefusalError(new Error('nonce too low'))).toBe(false)
    expect(isFeeCurrencyRefusalError(undefined)).toBe(false)
  })
})

describe('lookupBroadcastTransaction', () => {
  const hash = `0x${'ab'.repeat(32)}` as const
  beforeEach(() => jest.clearAllMocks())

  it('is found when the node returns the transaction', async () => {
    mockGetTransaction.mockResolvedValueOnce({ hash })
    expect(await lookupBroadcastTransaction(Network.Celo, hash)).toBe('found')
  })

  it('is not-found only when the node answers it does not have it', async () => {
    mockGetTransaction.mockRejectedValue(new TransactionNotFoundError({ hash }))
    expect(await lookupBroadcastTransaction(Network.Celo, hash)).toBe('not-found')
    expect(mockGetTransaction).toHaveBeenCalledTimes(3)
  })

  it('is unknown when the node cannot be asked', async () => {
    mockGetTransaction.mockRejectedValue(new Error('timeout'))
    expect(await lookupBroadcastTransaction(Network.Celo, hash)).toBe('unknown')
  })
})

const PAD = BigInt(STATIC_GAS_PADDING)
const COPM = '0x8a567e2ae79ca692bd748ab832081c45de4041ea'
const USDM = '0x765de816845861e75a25fca122bb6898b8b1282a'
const copm = {
  tokenId: 'celo-mainnet:copm',
  networkId: NetworkId['celo-mainnet'],
  symbol: 'COPm',
  decimals: 18,
  isFeeCurrency: true,
  address: COPM,
  balance: new BigNumber(1000),
} as unknown as TokenBalance
const usdm = {
  tokenId: 'celo-mainnet:usdm',
  networkId: NetworkId['celo-mainnet'],
  symbol: 'USDm',
  decimals: 18,
  isFeeCurrency: true,
  address: USDM,
  balance: new BigNumber(10),
} as unknown as TokenBalance

const baseTx: TransactionRequest = {
  from: account,
  to: '0x00000000000000000000000000000000000000aa',
  data: '0x3593564c',
  gas: BigInt(400_000),
  _estimatedGasUse: BigInt(240_000),
  maxFeePerGas: BigInt(10_000_000_000),
  maxPriorityFeePerGas: BigInt(1_000_000_000),
  _baseFeePerGas: BigInt(5_000_000_000),
}

describe('repriceForFeeCurrency', () => {
  it('rebuilds caller-supplied gas from the native gas, never compounding', async () => {
    // As prepared from a preset gas of 400k in CELO.
    const tx = { ...baseTx, _nativeGas: BigInt(400_000) }
    const buffered = BigInt(400_000) + PAD + BigInt(100_000)
    const inCopm = await repriceForFeeCurrency(tx, copm)
    expect(inCopm?.gas).toBe(buffered)
    expect((inCopm as any).feeCurrency).toBe(COPM)
    const inUsdm = await repriceForFeeCurrency(inCopm!, usdm)
    expect(inUsdm?.gas).toBe(buffered)
    const twice = await repriceForFeeCurrency(inUsdm!, usdm)
    expect(twice?.gas).toBe(buffered)
    const backToCelo = await repriceForFeeCurrency(inUsdm!, celo)
    expect(backToCelo?.gas).toBe(BigInt(400_000))
    expect((backToCelo as any).feeCurrency).toBeUndefined()
    expect(backToCelo?._estimatedGasUse).toBe(BigInt(240_000))
  })

  it('adds only the padding to wallet-estimated gas', async () => {
    const inCopm = await repriceForFeeCurrency(baseTx, copm)
    expect(inCopm?.gas).toBe(BigInt(400_000) + PAD)
    expect(inCopm?._estimatedGasUse).toBe(BigInt(240_000) + PAD)
    const inUsdm = await repriceForFeeCurrency(inCopm!, usdm)
    expect(inUsdm?.gas).toBe(BigInt(400_000) + PAD)
    const twice = await repriceForFeeCurrency(inUsdm!, usdm)
    expect(twice?.gas).toBe(BigInt(400_000) + PAD)
    const backToCelo = await repriceForFeeCurrency(twice!, celo)
    expect(backToCelo?.gas).toBe(BigInt(400_000))
    expect(backToCelo?._estimatedGasUse).toBe(BigInt(240_000))
  })
})

describe('sendWithLiveFeeCurrency', () => {
  const insufficientFunds = () => new Error('insufficient funds for gas * price + value')
  let signed: any[]
  let wallet: any

  beforeEach(() => {
    jest.clearAllMocks()
    signed = []
    wallet = {
      account: { address: account },
      signTransaction: jest.fn(async (tx: any) => {
        signed.push(tx)
        return `0x${signed.length.toString(16).padStart(2, '0')}`
      }),
      sendRawTransaction: jest.fn(async () => `0x${'cd'.repeat(32)}`),
    }
    mockGetTransactionCount.mockResolvedValue(7)
    // CELO 0, COPm 1000, USDm 10 on chain.
    mockGetBalance.mockResolvedValue(BigInt(0))
    mockReadContract.mockImplementation(async ({ address }: any) =>
      address === COPM ? BigInt('1000000000000000000000') : BigInt('10000000000000000000')
    )
  })

  it('switches away from a fee currency the chain shows as empty and reports it', async () => {
    const result = await sendWithLiveFeeCurrency({
      wallet,
      network: Network.Celo,
      tx: baseTx,
      feeCurrencies: [celo, copm, usdm],
      report: { feature: 'reficolombia', provider: 'refi-colombia' },
    })
    expect(result.feeCurrency?.symbol).toBe('COPm')
    expect(result.attempts).toBe(1)
    expect(signed).toHaveLength(1)
    expect(signed[0]).toEqual(expect.objectContaining({ nonce: 7, feeCurrency: COPM }))
    expect(addFeeCurrencyBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ symbol: 'COPm' }),
      { origin: 'reficolombia:switch_at_send_from_CELO', stage: 'sent' }
    )
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('retries with the next fee currency and the same nonce only when the node lacks the tx', async () => {
    wallet.sendRawTransaction
      .mockRejectedValueOnce(insufficientFunds())
      .mockResolvedValueOnce(`0x${'ef'.repeat(32)}`)
    mockGetTransaction.mockRejectedValue(new TransactionNotFoundError({ hash: '0x00' }))
    const result = await sendWithLiveFeeCurrency({
      wallet,
      network: Network.Celo,
      tx: baseTx,
      feeCurrencies: [celo, copm, usdm],
      report: { feature: 'dollars_spend', provider: 'internal' },
    })
    expect(result.feeCurrency?.symbol).toBe('USDm')
    expect(result.attempts).toBe(2)
    expect(signed.map((tx) => tx.nonce)).toEqual([7, 7])
    expect(signed.map((tx) => tx.feeCurrency)).toEqual([COPM, USDM])
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        feature: 'dollars_spend',
        action: 'send_insufficient_gas',
        extra: expect.objectContaining({ feeCurrencyTried: 'COPm', broadcastLookup: 'not-found' }),
      })
    )
  })

  it('returns the hash without signing again when the node has the tx', async () => {
    wallet.sendRawTransaction.mockRejectedValueOnce(insufficientFunds())
    mockGetTransaction.mockResolvedValueOnce({})
    const result = await sendWithLiveFeeCurrency({
      wallet,
      network: Network.Celo,
      tx: baseTx,
      feeCurrencies: [celo, copm, usdm],
      report: { feature: 'reficolombia', provider: 'refi-colombia' },
    })
    expect(signed).toHaveLength(1)
    expect(result.hash).toBe(keccak256('0x01'))
  })

  it('returns the hash as pending when the node cannot be asked', async () => {
    wallet.sendRawTransaction.mockRejectedValueOnce(new Error('socket hang up'))
    mockGetTransaction.mockRejectedValue(new Error('timeout'))
    const result = await sendWithLiveFeeCurrency({
      wallet,
      network: Network.Celo,
      tx: baseTx,
      feeCurrencies: [celo, copm, usdm],
      report: { feature: 'reficolombia', provider: 'refi-colombia' },
    })
    expect(signed).toHaveLength(1)
    expect(result.hash).toBe(keccak256('0x01'))
  })

  it('retries with the next fee currency when the node refuses the fee currency', async () => {
    wallet.sendRawTransaction
      .mockRejectedValueOnce(new Error('fee currency not whitelisted'))
      .mockResolvedValueOnce(`0x${'ef'.repeat(32)}`)
    mockGetTransaction.mockRejectedValue(new TransactionNotFoundError({ hash: '0x00' }))
    const result = await sendWithLiveFeeCurrency({
      wallet,
      network: Network.Celo,
      tx: baseTx,
      feeCurrencies: [celo, copm, usdm],
      report: { feature: 'dollars_spend', provider: 'internal' },
    })
    expect(result.feeCurrency?.symbol).toBe('USDm')
    expect(signed.map((tx) => tx.nonce)).toEqual([7, 7])
    expect(signed.map((tx) => tx.feeCurrency)).toEqual([COPM, USDM])
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('does not sign again after a fee currency refusal when the node cannot be asked', async () => {
    wallet.sendRawTransaction.mockRejectedValueOnce(new Error('fee currency not whitelisted'))
    mockGetTransaction.mockRejectedValue(new Error('timeout'))
    const result = await sendWithLiveFeeCurrency({
      wallet,
      network: Network.Celo,
      tx: baseTx,
      feeCurrencies: [celo, copm, usdm],
      report: { feature: 'reficolombia', provider: 'refi-colombia' },
    })
    expect(signed).toHaveLength(1)
    expect(result.hash).toBe(keccak256('0x01'))
  })

  it('does not retry other errors', async () => {
    wallet.sendRawTransaction.mockRejectedValueOnce(new Error('nonce too low'))
    mockGetTransaction.mockRejectedValue(new TransactionNotFoundError({ hash: '0x00' }))
    await expect(
      sendWithLiveFeeCurrency({
        wallet,
        network: Network.Celo,
        tx: baseTx,
        feeCurrencies: [celo, copm, usdm],
        report: { feature: 'reficolombia', provider: 'refi-colombia' },
      })
    ).rejects.toThrow('nonce too low')
    expect(signed).toHaveLength(1)
  })
})
