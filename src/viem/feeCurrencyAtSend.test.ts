import BigNumber from 'bignumber.js'
import { TokenBalance } from 'src/tokens/slice'
import { Network, NetworkId } from 'src/transactions/types'
import {
  isInsufficientFundsError,
  lookupBroadcastTransaction,
  readLiveFeeCurrencyBalances,
} from 'src/viem/feeCurrencyAtSend'
import { TransactionNotFoundError } from 'viem'

const mockGetBalance = jest.fn()
const mockReadContract = jest.fn()
const mockGetTransaction = jest.fn()
jest.mock('src/viem', () => ({
  publicClient: {
    celo: {
      getBalance: (...args: any[]) => mockGetBalance(...args),
      readContract: (...args: any[]) => mockReadContract(...args),
      getTransaction: (...args: any[]) => mockGetTransaction(...args),
    },
  },
  appPublicClient: {},
}))
jest.mock('src/utils/sleep', () => ({ sleep: jest.fn(async () => undefined) }))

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
