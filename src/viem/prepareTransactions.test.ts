import BigNumber from 'bignumber.js'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TransactionEvents } from 'src/analytics/Events'
import { TokenBalanceWithAddress } from 'src/tokens/slice'
import { Network, NetworkId } from 'src/transactions/types'
import { estimateFeesPerGas } from 'src/viem/estimateFeesPerGas'
import { appPublicClient, publicClient } from 'src/viem/index'
import {
  TransactionRequest,
  getEstimatedGasFee,
  getFeeCurrency,
  getFeeCurrencyAddress,
  getFeeCurrencyToken,
  getFeeCurrencyAndAmounts,
  getFeeDecimals,
  getMaxGasFee,
  prepareERC20TransferTransaction,
  prepareSendNativeAssetTransaction,
  prepareTransactions,
  tryEstimateTransaction,
  tryEstimateTransactions,
} from 'src/viem/prepareTransactions'
import { mockCeloTokenBalance, mockEthTokenBalance } from 'test/values'
import {
  Address,
  BaseError,
  EstimateGasExecutionError,
  ExecutionRevertedError,
  InsufficientFundsError,
  InvalidInputRpcError,
  encodeFunctionData,
  erc20Abi,
} from 'viem'
import { estimateGas } from 'viem/actions'
import mocked = jest.mocked

jest.mock('src/viem/estimateFeesPerGas')
jest.mock('viem', () => ({
  ...jest.requireActual('viem'),
  encodeFunctionData: jest.fn(),
}))
jest.mock('viem/actions', () => ({
  ...jest.requireActual('viem/actions'),
  estimateGas: jest.fn(),
}))
jest.mock('src/viem/index', () => ({
  publicClient: {
    celo: {} as unknown as jest.Mocked<(typeof publicClient)[Network.Celo]>,
    arbitrum: {} as unknown as jest.Mocked<(typeof publicClient)[Network.Arbitrum]>,
    ethereum: {} as unknown as jest.Mocked<(typeof publicClient)[Network.Ethereum]>,
  },
  appPublicClient: {
    celo: {} as unknown as jest.Mocked<(typeof publicClient)[Network.Celo]>,
    arbitrum: {} as unknown as jest.Mocked<(typeof publicClient)[Network.Arbitrum]>,
  },
}))

beforeEach(() => {
  jest.clearAllMocks()
})

describe('prepareTransactions module', () => {
  const mockInsufficientFundsError = new EstimateGasExecutionError(
    new InsufficientFundsError({
      cause: new BaseError('insufficient funds'),
    }),
    {}
  )
  const mockValueExceededBalanceError = new EstimateGasExecutionError(
    new ExecutionRevertedError({
      cause: new BaseError('test mock', { details: 'transfer value exceeded balance of sender' }),
    }),
    {}
  )
  const mockExceededAllowanceError = new EstimateGasExecutionError(
    new ExecutionRevertedError({
      cause: new BaseError("transfer value exceeded sender's allowance for spender"),
    }),
    {}
  )
  const mockInvalidInputRpcError = new EstimateGasExecutionError(
    new InvalidInputRpcError(
      new BaseError('test mock', { details: 'gas required exceeds allowance' })
    ),
    {}
  )
  // op-reth (Celo mainnet client from 2026-07-22) returns this catch-all
  // wording for -32602 InvalidInputRpcError instead of op-geth's
  // "gas required exceeds allowance". Also fires for CIP-64 fee-currency
  // edge cases where op-reth is stricter than op-geth. Must still be
  // classified as recoverable so the fee-currency cascade continues.
  const mockOpRethInvalidInputRpcError = new EstimateGasExecutionError(
    new InvalidInputRpcError(
      new BaseError('test mock', { details: 'Missing or invalid parameters.' })
    ),
    {}
  )

  const mockNativeFeeCurrency = {
    address: '0xfee1',
    balance: new BigNumber(100), // 10k units, 100.0 decimals
    decimals: 2,
    priceUsd: null,
    lastKnownPriceUsd: null,
    tokenId: 'celo-mainnet:native',
    symbol: 'FEE1',
    name: 'Fee token 1',
    networkId: NetworkId['celo-mainnet'],
    isNative: true,
  }
  const mockErc20FeeCurrency = {
    address: '0xfee2',
    balance: new BigNumber(70), // 70k units, 70.0 decimals
    decimals: 3,
    priceUsd: null,
    lastKnownPriceUsd: null,
    tokenId: 'celo-mainnet:0xfee2',
    symbol: 'FEE2',
    name: 'Fee token 2',
    networkId: NetworkId['celo-mainnet'],
    isNative: false, // means we add 50_000 units / 50.0 decimal padding for gas
    isFeeCurrency: true,
  }
  const mockFeeCurrencyWithAdapter: TokenBalanceWithAddress = {
    address: '0xfee3',
    balance: new BigNumber(50), // 50k units, 50.0 decimals
    decimals: 3,
    priceUsd: null,
    lastKnownPriceUsd: null,
    tokenId: 'celo-mainnet:0xfee3',
    symbol: 'FEE3',
    name: 'Fee token 3',
    networkId: NetworkId['celo-mainnet'],
    isNative: false, // means we add 50_000 units / 50.0 decimal padding for gas
    feeCurrencyAdapterAddress: '0xfee3adapter',
    feeCurrencyAdapterDecimals: 18,
  }

  const mockFeeCurrencies: TokenBalanceWithAddress[] = [mockNativeFeeCurrency, mockErc20FeeCurrency]
  const mockSpendToken: TokenBalanceWithAddress = {
    address: '0xspend',
    balance: new BigNumber(5), // 50k units, 5.0 decimals
    decimals: 4,
    priceUsd: null,
    lastKnownPriceUsd: null,
    networkId: NetworkId['celo-mainnet'],
    tokenId: 'celo-mainnet:0xspend',
    symbol: 'SPEND',
    name: 'Spend token',
  }
  const mockPublicClient = {} as unknown as jest.Mocked<(typeof publicClient)[Network.Celo]>
  describe('prepareTransactions function', () => {
    it('throws if trying to sendAmount > sendToken balance', async () => {
      await expect(() =>
        prepareTransactions({
          feeCurrencies: mockFeeCurrencies,
          spendToken: mockSpendToken,
          spendTokenAmount: new BigNumber(51_000),
          decreasedAmountGasFeeMultiplier: 1,
          baseTransactions: [
            {
              from: '0xfrom' as Address,
              to: '0xto' as Address,
              data: '0xdata',
            },
          ],
          origin: 'send',
        })
      ).rejects.toThrowError(/Cannot prepareTransactions for amount greater than balance./)
    })
    it('does not throw if trying to sendAmount > sendToken balance when throwOnSpendTokenAmountExceedsBalance is false', async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(100),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(50),
      })
      mocked(estimateGas).mockResolvedValue(BigInt(1_000))

      await expect(
        prepareTransactions({
          feeCurrencies: mockFeeCurrencies,
          spendToken: mockSpendToken,
          spendTokenAmount: new BigNumber(51_000),
          decreasedAmountGasFeeMultiplier: 1,
          baseTransactions: [
            {
              from: '0xfrom' as Address,
              to: '0xto' as Address,
              data: '0xdata',
            },
          ],
          throwOnSpendTokenAmountExceedsBalance: false,
          origin: 'send',
        })
      ).resolves.toEqual(expect.anything())
    })
    it("returns a 'not-enough-balance-for-gas' result when the balances for feeCurrencies are too low to cover the fee", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(100),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(80),
      })
      // Bumped from 1_000 to 1_500 after introducing the realistic
      // _estimatedGasUse = gas * 0.60 calibration in tryEstimateTransaction.
      // With gas=1000 the realistic estimate of 600 * 82 = 49,200 fits in
      // fee currency 2's 70k balance, which would defeat this test's intent.
      // gas=1500 keeps the realistic estimate (900 * 82 = 73,800) above the
      // 70k balance limit.
      mocked(estimateGas).mockResolvedValue(BigInt(1_500))

      // estimated gas fee using _estimatedGasUse (900) * (80+2) = 73.8k units,
      // too high for either fee currency

      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        spendToken: mockSpendToken,
        spendTokenAmount: new BigNumber(45_000),
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
          },
        ],
        origin: 'send',
      })
      expect(result).toStrictEqual({
        type: 'not-enough-balance-for-gas',
        feeCurrencies: mockFeeCurrencies,
      })
      expect(AppAnalytics.track).toHaveBeenCalledTimes(1)
      expect(AppAnalytics.track).toHaveBeenCalledWith(
        TransactionEvents.transaction_prepare_insufficient_gas,
        {
          origin: 'send',
          networkId: NetworkId['celo-mainnet'],
        }
      )
    })
    it("returns a 'possible' result when the balances for feeCurrencies are too low to cover the fee but isGasSubsidized is true", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(100),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(50),
      })
      mocked(estimateGas).mockResolvedValue(BigInt(1_000))

      // max gas fee is 100 * 1k = 100k units, too high for either fee currency

      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        spendToken: mockSpendToken,
        spendTokenAmount: new BigNumber(45_000),
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
          },
        ],
        isGasSubsidized: true,
        origin: 'send',
      })
      expect(result).toStrictEqual({
        type: 'possible',
        feeCurrency: mockFeeCurrencies[0],
        transactions: [
          {
            from: '0xfrom',
            to: '0xto',
            data: '0xdata',

            gas: BigInt(1000),
            _estimatedGasUse: BigInt(600),
            maxFeePerGas: BigInt(100),
            maxPriorityFeePerGas: BigInt(2),
            _baseFeePerGas: BigInt(50),
          },
        ],
      })
      expect(AppAnalytics.track).not.toHaveBeenCalled()
    })
    it('adds the smallest priced top-up of a held non-native fee currency', async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(100),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(80),
      })
      mocked(estimateGas).mockResolvedValue(BigInt(1_500))
      const pricedErc20 = { ...mockErc20FeeCurrency, priceUsd: new BigNumber(1) }

      const result = await prepareTransactions({
        feeCurrencies: [mockNativeFeeCurrency, pricedErc20],
        spendToken: mockSpendToken,
        spendTokenAmount: new BigNumber(45_000),
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [{ from: '0xfrom' as Address, to: '0xto' as Address, data: '0xdata' }],
        origin: 'send',
      })
      expect(result.type).toBe('not-enough-balance-for-gas')
      const shortfall = result.type === 'not-enough-balance-for-gas' ? result.shortfall : undefined
      expect(shortfall?.feeCurrency).toBe(pricedErc20)
      expect(shortfall?.amount.gt(0)).toBe(true)
    })

    it("returns a 'not-enough-balance-for-gas' result when gas estimation throws error due to insufficient funds", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(100),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(50),
      })
      mocked(estimateGas).mockRejectedValue(mockInsufficientFundsError)

      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        spendToken: mockSpendToken,
        spendTokenAmount: new BigNumber(50_000),
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
          },
        ],
        origin: 'swap',
      })
      expect(result).toStrictEqual({
        type: 'not-enough-balance-for-gas',
        feeCurrencies: mockFeeCurrencies,
      })
      expect(AppAnalytics.track).toHaveBeenCalledTimes(1)
      expect(AppAnalytics.track).toHaveBeenCalledWith(
        TransactionEvents.transaction_prepare_insufficient_gas,
        {
          origin: 'swap',
          networkId: NetworkId['celo-mainnet'],
        }
      )
    })
    it("returns a 'not-enough-balance-for-gas' result when gas estimation throws error due to value exceeded balance", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(100),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(50),
      })
      mocked(estimateGas).mockRejectedValue(mockValueExceededBalanceError)

      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        spendToken: mockSpendToken,
        spendTokenAmount: new BigNumber(50_000),
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
          },
        ],
        origin: 'earn-deposit',
      })
      expect(result).toStrictEqual({
        type: 'not-enough-balance-for-gas',
        feeCurrencies: mockFeeCurrencies,
      })
      expect(AppAnalytics.track).toHaveBeenCalledTimes(1)
      expect(AppAnalytics.track).toHaveBeenCalledWith(
        TransactionEvents.transaction_prepare_insufficient_gas,
        {
          origin: 'earn-deposit',
          networkId: NetworkId['celo-mainnet'],
        }
      )
    })
    it('throws if gas estimation throws error for some other reason besides insufficient funds', async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(100),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(50),
      })
      mocked(estimateGas).mockRejectedValue(mockExceededAllowanceError)

      await expect(() =>
        prepareTransactions({
          feeCurrencies: mockFeeCurrencies,
          spendToken: mockSpendToken,
          spendTokenAmount: new BigNumber(20),
          decreasedAmountGasFeeMultiplier: 1,
          baseTransactions: [
            {
              from: '0xfrom' as Address,
              to: '0xto' as Address,
              data: '0xdata',
            },
          ],
          origin: 'send',
        })
      ).rejects.toThrowError(EstimateGasExecutionError)
      expect(AppAnalytics.track).not.toHaveBeenCalled()
    })
    describe('when a non-native fee currency fails to estimate', () => {
      const fees = {
        maxFeePerGas: BigInt(1),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(1),
      }
      const baseTransactions = [
        { from: '0xfrom' as Address, to: '0xto' as Address, data: '0xdata' as const },
      ]

      it('moves on to the next fee currency', async () => {
        mocked(estimateFeesPerGas).mockImplementation(async (_client, feeCurrency) => {
          if (feeCurrency === mockErc20FeeCurrency.address) throw new Error('gas price failed')
          return fees
        })
        mocked(estimateGas).mockResolvedValue(BigInt(500))

        const result = await prepareTransactions({
          feeCurrencies: [mockErc20FeeCurrency, mockNativeFeeCurrency],
          decreasedAmountGasFeeMultiplier: 1,
          baseTransactions,
          origin: 'send',
        })
        expect(result.type).toBe('possible')
        expect(result.type === 'possible' && result.feeCurrency).toBe(mockNativeFeeCurrency)
        expect(estimateFeesPerGas).toHaveBeenCalledTimes(2)
      })

      it('moves on when the estimate itself fails in that fee currency', async () => {
        mocked(estimateFeesPerGas).mockResolvedValue(fees)
        mocked(estimateGas)
          .mockRejectedValueOnce(new Error('fee currency not accepted'))
          .mockResolvedValue(BigInt(500))

        const result = await prepareTransactions({
          feeCurrencies: [mockErc20FeeCurrency, mockNativeFeeCurrency],
          decreasedAmountGasFeeMultiplier: 1,
          baseTransactions,
          origin: 'send',
        })
        expect(result.type === 'possible' && result.feeCurrency).toBe(mockNativeFeeCurrency)
      })

      it('rethrows the first error when no fee currency answers', async () => {
        mocked(estimateFeesPerGas)
          .mockRejectedValueOnce(new Error('first failure'))
          .mockRejectedValueOnce(new Error('second failure'))

        await expect(
          prepareTransactions({
            feeCurrencies: [mockErc20FeeCurrency, mockFeeCurrencyWithAdapter],
            decreasedAmountGasFeeMultiplier: 1,
            baseTransactions,
            origin: 'send',
          })
        ).rejects.toThrow('first failure')
        expect(AppAnalytics.track).not.toHaveBeenCalled()
      })

      it('rethrows the skipped error when the next fee currency returns nothing', async () => {
        mocked(estimateFeesPerGas).mockImplementation(async (_client, feeCurrency) => {
          if (feeCurrency === mockErc20FeeCurrency.address) throw new Error('gas price failed')
          return fees
        })
        mocked(estimateGas).mockRejectedValue(mockInsufficientFundsError)

        await expect(
          prepareTransactions({
            feeCurrencies: [mockErc20FeeCurrency, mockNativeFeeCurrency],
            decreasedAmountGasFeeMultiplier: 1,
            baseTransactions,
            origin: 'send',
          })
        ).rejects.toThrow('gas price failed')
      })

      it('reports missing gas when the next fee currency estimates but is short', async () => {
        mocked(estimateFeesPerGas).mockImplementation(async (_client, feeCurrency) => {
          if (feeCurrency === mockErc20FeeCurrency.address) throw new Error('gas price failed')
          return fees
        })
        mocked(estimateGas).mockResolvedValue(BigInt(1_000_000))
        const feeCurrencies = [mockErc20FeeCurrency, mockNativeFeeCurrency]

        const result = await prepareTransactions({
          feeCurrencies,
          decreasedAmountGasFeeMultiplier: 1,
          baseTransactions,
          origin: 'send',
        })
        expect(result).toStrictEqual({ type: 'not-enough-balance-for-gas', feeCurrencies })
      })

      it('still throws at once when the native fee currency fails', async () => {
        mocked(estimateFeesPerGas).mockRejectedValueOnce(new Error('native failure'))

        await expect(
          prepareTransactions({
            feeCurrencies: [mockNativeFeeCurrency, mockErc20FeeCurrency],
            decreasedAmountGasFeeMultiplier: 1,
            baseTransactions,
            origin: 'send',
          })
        ).rejects.toThrow('native failure')
        expect(estimateFeesPerGas).toHaveBeenCalledTimes(1)
      })
    })
    it("returns a 'need-decrease-spend-amount-for-gas' result when spending the exact max amount of a feeCurrency, and no other feeCurrency has enough balance to pay for the fee", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(1),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(1),
      })

      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        spendToken: mockFeeCurrencies[1],
        spendTokenAmount: mockFeeCurrencies[1].balance.shiftedBy(mockFeeCurrencies[1].decimals),
        decreasedAmountGasFeeMultiplier: 1.01,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',

            gas: BigInt(15_000), // 50k padding + 25% shortcut buffer (3_750) added for non-native fee currency 1
          },
        ],
        origin: 'earn-withdraw',
      })
      expect(result).toStrictEqual({
        type: 'need-decrease-spend-amount-for-gas',
        maxGasFeeInDecimal: new BigNumber('69.4375'), // (15k + 50k padding + 3_750 shortcut buffer) * 1.01 / 1000 feeCurrency1 decimals
        estimatedGasFeeInDecimal: new BigNumber('68.75'), // (15k + 50k padding + 3_750 shortcut buffer) / 1000 feeCurrency1 decimals
        feeCurrency: mockFeeCurrencies[1],
        decreasedSpendAmount: new BigNumber(0.5625), // 70.0 balance minus maxGasFee
      })
      expect(AppAnalytics.track).toHaveBeenCalledTimes(1)
      expect(AppAnalytics.track).toHaveBeenCalledWith(
        TransactionEvents.transaction_prepare_insufficient_gas,
        {
          origin: 'earn-withdraw',
          networkId: NetworkId['celo-mainnet'],
        }
      )
    })
    it("returns a 'possible' result when spending the exact max amount of a feeCurrency, and no other feeCurrency has enough balance to pay for the fee and isGasSubsidized is true", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(1),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(1),
      })

      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        spendToken: mockFeeCurrencies[1],
        spendTokenAmount: mockFeeCurrencies[1].balance.shiftedBy(mockFeeCurrencies[1].decimals),
        decreasedAmountGasFeeMultiplier: 1.01,
        isGasSubsidized: true,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
            _estimatedGasUse: BigInt(50),
            gas: BigInt(15_000),
          },
        ],
        origin: 'wallet-connect',
      })
      expect(result).toStrictEqual({
        type: 'possible',
        feeCurrency: mockFeeCurrencies[0],
        transactions: [
          {
            _baseFeePerGas: BigInt(1),
            _estimatedGasUse: BigInt(50),
            from: '0xfrom',
            gas: BigInt(15_000),
            _nativeGas: BigInt(15_000),
            maxFeePerGas: BigInt(1),
            maxPriorityFeePerGas: BigInt(2),
            to: '0xto',
            data: '0xdata',
          },
        ],
      })
      expect(AppAnalytics.track).not.toHaveBeenCalled()
    })
    it("returns a 'need-decrease-spend-amount-for-gas' result when spending close to the max amount of a feeCurrency, and no other feeCurrency has enough balance to pay for the fee", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(1),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(1),
      })

      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        spendToken: mockFeeCurrencies[1],
        spendTokenAmount: mockFeeCurrencies[1].balance
          .shiftedBy(mockFeeCurrencies[1].decimals)
          .minus(1), // 69.999k
        decreasedAmountGasFeeMultiplier: 1.01,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',

            gas: BigInt(15_000), // 50k padding + 25% shortcut buffer (3_750) added for non-native fee currency 1
          },
        ],
        origin: 'wallet-connect',
      })
      expect(result).toStrictEqual({
        type: 'need-decrease-spend-amount-for-gas',
        maxGasFeeInDecimal: new BigNumber('69.4375'), // (15k + 50k padding + 3_750 shortcut buffer) * 1.01 / 1000 feeCurrency1 decimals
        estimatedGasFeeInDecimal: new BigNumber('68.75'), // (15k + 50k padding + 3_750 shortcut buffer) / 1000 feeCurrency1 decimals
        feeCurrency: mockFeeCurrencies[1],
        decreasedSpendAmount: new BigNumber(0.5625), // 70.0 balance minus maxGasFee
      })
      expect(AppAnalytics.track).toHaveBeenCalledTimes(1)
      expect(AppAnalytics.track).toHaveBeenCalledWith(
        TransactionEvents.transaction_prepare_insufficient_gas,
        {
          origin: 'wallet-connect',
          networkId: NetworkId['celo-mainnet'],
        }
      )
    })
    it("returns a 'possible' result when spending a feeCurrency, when there's enough balance to cover for the fee", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(1),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(1),
      })
      mocked(estimateGas).mockResolvedValue(BigInt(500))

      // max gas fee is 0.5k units from first transaction, plus 0.1k units from second transaction

      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        spendToken: mockFeeCurrencies[0],
        spendTokenAmount: new BigNumber(4_000),
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
          },
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',

            gas: BigInt(100),
            _estimatedGasUse: BigInt(50),
          },
        ],
        origin: 'send',
      })
      expect(result).toStrictEqual({
        type: 'possible',
        transactions: [
          {
            from: '0xfrom',
            to: '0xto',
            data: '0xdata',

            gas: BigInt(500),
            _estimatedGasUse: BigInt(300),
            maxFeePerGas: BigInt(1),
            maxPriorityFeePerGas: BigInt(2),
            _baseFeePerGas: BigInt(1),
          },
          {
            from: '0xfrom',
            to: '0xto',
            data: '0xdata',

            gas: BigInt(100),
            _nativeGas: BigInt(100),
            maxFeePerGas: BigInt(1),
            maxPriorityFeePerGas: BigInt(2),
            _baseFeePerGas: BigInt(1),
            _estimatedGasUse: BigInt(50),
          },
        ],
        feeCurrency: mockFeeCurrencies[0],
      })
      expect(AppAnalytics.track).not.toHaveBeenCalled()
    })
    it("returns a 'possible' result when spending the max balance of a feeCurrency when there's another feeCurrency to pay for the fee", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(1),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(1),
      })
      mocked(estimateGas).mockResolvedValue(BigInt(500))

      // for fee1 (native): gas fee is 0.5k units from first transaction, plus 0.1k units from second transaction
      // for fee2 (non-native): gas fee is 0.5k units from first transaction, plus 50.1k ((50k * 1) + 0.1k) units from second transaction

      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        spendToken: mockFeeCurrencies[0],
        spendTokenAmount: mockFeeCurrencies[0].balance.shiftedBy(mockFeeCurrencies[0].decimals),
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
          },
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',

            gas: BigInt(100), // 50k padding + 25% shortcut buffer (25) added for non-native fee currency 2
            _estimatedGasUse: BigInt(50),
          },
        ],
        origin: 'send',
      })
      expect(result).toStrictEqual({
        type: 'possible',
        transactions: [
          {
            from: '0xfrom',
            to: '0xto',
            data: '0xdata',

            gas: BigInt(500),
            _estimatedGasUse: BigInt(300),
            maxFeePerGas: BigInt(1),
            maxPriorityFeePerGas: BigInt(2),
            feeCurrency: mockFeeCurrencies[1].address,
            _baseFeePerGas: BigInt(1),
          },
          {
            from: '0xfrom',
            to: '0xto',
            data: '0xdata',

            gas: BigInt(50_125),
            _nativeGas: BigInt(100),
            maxFeePerGas: BigInt(1),
            maxPriorityFeePerGas: BigInt(2),
            feeCurrency: mockFeeCurrencies[1].address,
            _baseFeePerGas: BigInt(1),
            _estimatedGasUse: BigInt(50_075),
          },
        ],
        feeCurrency: mockFeeCurrencies[1],
      })
      expect(AppAnalytics.track).not.toHaveBeenCalled()
    })
    it("returns a 'possible' result when spending the max balance of a token that isn't a feeCurrency when there's another feeCurrency to pay for the fee", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(1),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(1),
      })
      mocked(estimateGas).mockResolvedValue(BigInt(500))

      // for fee1 (native): gas fee is 0.5k units from first transaction, plus 0.1k units from second transaction

      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        spendToken: mockSpendToken,
        spendTokenAmount: mockSpendToken.balance.shiftedBy(mockSpendToken.decimals),
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
          },
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',

            gas: BigInt(100), // 50k will be added for fee currency 2 since it is non-native
            _estimatedGasUse: BigInt(50),
          },
        ],
        origin: 'send',
      })
      expect(result).toStrictEqual({
        type: 'possible',
        transactions: [
          {
            from: '0xfrom',
            to: '0xto',
            data: '0xdata',

            gas: BigInt(500),
            _estimatedGasUse: BigInt(300),
            maxFeePerGas: BigInt(1),
            maxPriorityFeePerGas: BigInt(2),
            _baseFeePerGas: BigInt(1),
          },
          {
            from: '0xfrom',
            to: '0xto',
            data: '0xdata',

            gas: BigInt(100),
            _nativeGas: BigInt(100),
            maxFeePerGas: BigInt(1),
            maxPriorityFeePerGas: BigInt(2),
            _baseFeePerGas: BigInt(1),
            _estimatedGasUse: BigInt(50),
          },
        ],
        feeCurrency: mockFeeCurrencies[0],
      })
      expect(AppAnalytics.track).not.toHaveBeenCalled()
    })
    it("returns a 'possible' result when no spendToken and spendAmount are provided but the user has some fee currency balance", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(1),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(1),
      })
      mocked(estimateGas).mockResolvedValue(BigInt(500))

      // for fee1 (native): gas fee is 0.5k units from first transaction, plus 0.1k units from second transaction
      const result = await prepareTransactions({
        feeCurrencies: mockFeeCurrencies,
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
          },
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
            gas: BigInt(100), // 50k will be added for fee currency 2 since it is non-native
            _estimatedGasUse: BigInt(50),
          },
        ],
        origin: 'send',
      })
      expect(result).toStrictEqual({
        type: 'possible',
        transactions: [
          {
            from: '0xfrom',
            to: '0xto',
            data: '0xdata',

            gas: BigInt(500),
            _estimatedGasUse: BigInt(300),
            maxFeePerGas: BigInt(1),
            maxPriorityFeePerGas: BigInt(2),
            _baseFeePerGas: BigInt(1),
          },
          {
            from: '0xfrom',
            to: '0xto',
            data: '0xdata',

            gas: BigInt(100),
            _nativeGas: BigInt(100),
            maxFeePerGas: BigInt(1),
            maxPriorityFeePerGas: BigInt(2),
            _baseFeePerGas: BigInt(1),
            _estimatedGasUse: BigInt(50),
          },
        ],
        feeCurrency: mockFeeCurrencies[0],
      })
      expect(AppAnalytics.track).not.toHaveBeenCalled()
    })
    it("returns a 'not-enough-balance-for-gas' result when no spendToken and spendAmount are provided, and the user has no fee currency balance", async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(1),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(1),
      })
      mocked(estimateGas).mockResolvedValue(BigInt(500))
      const mockInsufficientFeeCurrencies = [
        {
          // native gas token, need 500 units for gas
          ...mockFeeCurrencies[0],
          balance: new BigNumber(4),
          decimals: 2,
        },
        {
          // non-native gas token, need 50.5k units for gas (500 units of gas + 50k inflation buffer)
          ...mockFeeCurrencies[1],
          balance: new BigNumber(50),
          decimals: 3,
        },
      ]

      const result = await prepareTransactions({
        feeCurrencies: mockInsufficientFeeCurrencies,
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
            gas: BigInt(500),
          },
        ],
        origin: 'jumpstart-send',
      })
      expect(result).toStrictEqual({
        type: 'not-enough-balance-for-gas',
        feeCurrencies: mockInsufficientFeeCurrencies,
      })
      expect(AppAnalytics.track).toHaveBeenCalledTimes(1)
      expect(AppAnalytics.track).toHaveBeenCalledWith(
        TransactionEvents.transaction_prepare_insufficient_gas,
        {
          origin: 'jumpstart-send',
          networkId: NetworkId['celo-mainnet'],
        }
      )
    })
    it('throws if spendAmount is provided and the spendToken is not', async () => {
      await expect(() =>
        prepareTransactions({
          feeCurrencies: mockFeeCurrencies,
          spendTokenAmount: new BigNumber(20),
          decreasedAmountGasFeeMultiplier: 1,
          baseTransactions: [
            {
              from: '0xfrom' as Address,
              to: '0xto' as Address,
              data: '0xdata',
            },
          ],
          origin: 'send',
        })
      ).rejects.toThrowError(
        'prepareTransactions requires a spendToken if spendTokenAmount is greater than 0'
      )
    })
  })
  describe('pesos-only wallet selling almost all its pesos', () => {
    // Emulates the Celo node: eth_estimateGas caps the gas at
    // feeBalance / maxFeePerGas (or the block gas limit) and debits that whole
    // fee in the fee currency before running the call, so the swap's own
    // transfer reverts when the debit eats into the amount being sold.
    const COPM_DECIMALS = 18
    const balanceRaw = new BigNumber(229_906).shiftedBy(COPM_DECIMALS)
    const spendRaw = new BigNumber(229_000).shiftedBy(COPM_DECIMALS)
    const maxFeePerGas = BigInt(1e14)
    const BLOCK_GAS_LIMIT = BigInt(30_000_000)
    const SWAP_GAS = BigInt(600_000)
    const mockCopm: TokenBalanceWithAddress = {
      address: '0xc0b1',
      balance: balanceRaw.shiftedBy(-COPM_DECIMALS),
      decimals: COPM_DECIMALS,
      priceUsd: null,
      lastKnownPriceUsd: null,
      tokenId: 'celo-mainnet:0xc0b1',
      symbol: 'COPm',
      name: 'Pesos',
      networkId: NetworkId['celo-mainnet'],
      isNative: false,
      isFeeCurrency: true,
    }
    const mockCeloEmpty = { ...mockNativeFeeCurrency, balance: new BigNumber(0) }
    const swapRevert = new EstimateGasExecutionError(
      new ExecutionRevertedError({ cause: new BaseError('execution reverted') }),
      {}
    )

    beforeEach(() => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas,
        maxPriorityFeePerGas: BigInt(1e12),
        baseFeePerGas: BigInt(5e13),
      })
      mocked(estimateGas).mockImplementation(async (_client, args: any) => {
        const allowance = BigInt(balanceRaw.toFixed(0)) / maxFeePerGas
        let hi = args.gas ?? BLOCK_GAS_LIMIT
        if (hi > BLOCK_GAS_LIMIT) hi = BLOCK_GAS_LIMIT
        if (hi > allowance) hi = allowance
        const leftAfterDebit = BigInt(balanceRaw.toFixed(0)) - hi * maxFeePerGas
        if (leftAfterDebit < BigInt(spendRaw.toFixed(0))) {
          throw swapRevert
        }
        if (hi < SWAP_GAS) {
          throw mockInvalidInputRpcError
        }
        return SWAP_GAS
      })
    })

    it('caps the gas estimate so the fee leaves room for the amount sold', async () => {
      const result = await prepareTransactions({
        feeCurrencies: [mockCeloEmpty, mockCopm],
        spendToken: mockCopm,
        spendTokenAmount: spendRaw,
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [{ from: '0x123', to: '0xrouter' as Address, data: '0xabcdef' }],
        throwOnSpendTokenAmountExceedsBalance: false,
        origin: 'swap',
      })
      expect(result.type).toBe('possible')
      expect(result.type === 'possible' && result.feeCurrency).toBe(mockCopm)
      // (229_906 - 229_000) COPm / 1e14 per gas = 9_060_000 gas
      expect(estimateGas).toHaveBeenCalledWith(
        mockPublicClient,
        expect.objectContaining({ gas: BigInt(9_060_000), feeCurrency: '0xc0b1' })
      )
    })

    it('asks to lower the amount when nothing is left for the fee', async () => {
      const result = await prepareTransactions({
        feeCurrencies: [mockCeloEmpty, mockCopm],
        spendToken: mockCopm,
        spendTokenAmount: balanceRaw,
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [{ from: '0x123', to: '0xrouter' as Address, data: '0xabcdef' }],
        throwOnSpendTokenAmountExceedsBalance: false,
        origin: 'swap',
      })
      expect(result.type).toBe('need-decrease-spend-amount-for-gas')
      expect(
        result.type === 'need-decrease-spend-amount-for-gas' &&
          result.decreasedSpendAmount.isLessThan(mockCopm.balance)
      ).toBe(true)
      expect(estimateGas).not.toHaveBeenCalled()
    })

    it('asks to lower the amount when the capped estimate runs out of gas', async () => {
      // 229_900 of 229_906 COPm leaves room for 60_000 gas, the swap needs 600_000
      const result = await prepareTransactions({
        feeCurrencies: [mockCeloEmpty, mockCopm],
        spendToken: mockCopm,
        spendTokenAmount: new BigNumber(229_900).shiftedBy(COPM_DECIMALS),
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [{ from: '0x123', to: '0xrouter' as Address, data: '0xabcdef' }],
        throwOnSpendTokenAmountExceedsBalance: false,
        origin: 'swap',
      })
      expect(estimateGas).toHaveBeenCalledWith(
        mockPublicClient,
        expect.objectContaining({ gas: BigInt(60_000) })
      )
      expect(result.type).toBe('need-decrease-spend-amount-for-gas')
    })

    it('does not cap the estimate when the fee is paid in another token', async () => {
      const celo = { ...mockNativeFeeCurrency, balance: new BigNumber(1_000_000) }
      mocked(estimateGas).mockResolvedValue(SWAP_GAS)
      await prepareTransactions({
        feeCurrencies: [celo, mockCopm],
        spendToken: mockCopm,
        spendTokenAmount: spendRaw,
        decreasedAmountGasFeeMultiplier: 1,
        baseTransactions: [{ from: '0x123', to: '0xrouter' as Address, data: '0xabcdef' }],
        throwOnSpendTokenAmountExceedsBalance: false,
        origin: 'swap',
      })
      expect(mocked(estimateGas).mock.calls[0][1]).not.toHaveProperty('gas')
    })
  })

  describe('tryEstimateTransaction', () => {
    it('does not include feeCurrency if address is undefined', async () => {
      mocked(estimateGas).mockResolvedValue(BigInt(123))
      const baseTransaction: TransactionRequest = { from: '0x123' }
      const estimateTransactionOutput = await tryEstimateTransaction({
        client: mockPublicClient,
        baseTransaction,
        maxFeePerGas: BigInt(456),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(200),
        feeCurrencySymbol: 'FEE',
      })
      expect(estimateTransactionOutput && 'feeCurrency' in estimateTransactionOutput).toEqual(false)
      expect(estimateTransactionOutput).toStrictEqual({
        from: '0x123',
        gas: BigInt(123),
        _estimatedGasUse: BigInt(73), // 123 * 60 / 100 = 73.8 -> 73 (BigInt floor)
        maxFeePerGas: BigInt(456),
        maxPriorityFeePerGas: BigInt(2),
        _baseFeePerGas: BigInt(200),
      })
    })
    it('includes feeCurrency if address is given', async () => {
      mocked(estimateGas).mockResolvedValue(BigInt(123))
      const baseTransaction: TransactionRequest = { from: '0x123' }
      const estimateTransactionOutput = await tryEstimateTransaction({
        client: mockPublicClient,
        baseTransaction,
        maxFeePerGas: BigInt(456),
        feeCurrencySymbol: 'FEE',
        feeCurrencyAddress: '0xabc',
        maxPriorityFeePerGas: BigInt(789),
        baseFeePerGas: BigInt(200),
      })
      expect(estimateTransactionOutput).toStrictEqual({
        from: '0x123',
        gas: BigInt(123),
        _estimatedGasUse: BigInt(73), // 123 * 60 / 100 = 73.8 -> 73 (BigInt floor)
        maxFeePerGas: BigInt(456),
        feeCurrency: '0xabc',
        maxPriorityFeePerGas: BigInt(789),
        _baseFeePerGas: BigInt(200),
      })
    })
    it('returns null if estimateGas throws EstimateGasExecutionError with cause insufficient funds', async () => {
      mocked(estimateGas).mockRejectedValue(mockInsufficientFundsError)
      const baseTransaction: TransactionRequest = { from: '0x123' }
      const estimateTransactionOutput = await tryEstimateTransaction({
        client: mockPublicClient,
        baseTransaction,
        maxFeePerGas: BigInt(456),
        feeCurrencySymbol: 'FEE',
        feeCurrencyAddress: '0xabc',
        maxPriorityFeePerGas: BigInt(789),
        baseFeePerGas: BigInt(200),
      })
      expect(estimateTransactionOutput).toEqual(null)
    })
    it('returns null if estimateGas throws InvalidInputRpcError with gas required exceeds allowance', async () => {
      mocked(estimateGas).mockRejectedValue(mockInvalidInputRpcError)
      const baseTransaction: TransactionRequest = { from: '0x123' }
      const estimateTransactionOutput = await tryEstimateTransaction({
        client: mockPublicClient,
        baseTransaction,
        maxFeePerGas: BigInt(456),
        feeCurrencySymbol: 'FEE',
        feeCurrencyAddress: '0xabc',
        maxPriorityFeePerGas: BigInt(789),
        baseFeePerGas: BigInt(200),
      })
      expect(estimateTransactionOutput).toEqual(null)
    })
    it('returns null if estimateGas throws op-reth InvalidInputRpcError with Missing or invalid parameters', async () => {
      // Verifies the widened classification: any InvalidInputRpcError is
      // recoverable, not just op-geth's "gas required exceeds allowance"
      // wording. If this ever throws again, the CIP-64 flow on Celo
      // mainnet will regress the way it did before 2026-07-26.
      mocked(estimateGas).mockRejectedValue(mockOpRethInvalidInputRpcError)
      const baseTransaction: TransactionRequest = { from: '0x123' }
      const estimateTransactionOutput = await tryEstimateTransaction({
        client: mockPublicClient,
        baseTransaction,
        maxFeePerGas: BigInt(456),
        feeCurrencySymbol: 'FEE',
        feeCurrencyAddress: '0xabc',
        maxPriorityFeePerGas: BigInt(789),
        baseFeePerGas: BigInt(200),
      })
      expect(estimateTransactionOutput).toEqual(null)
    })
    it('throws if estimateGas throws error for some other reason besides insufficient funds', async () => {
      mocked(estimateGas).mockRejectedValue(mockExceededAllowanceError)
      const baseTransaction: TransactionRequest = { from: '0x123' }
      await expect(() =>
        tryEstimateTransaction({
          client: mockPublicClient,
          baseTransaction,
          maxFeePerGas: BigInt(456),
          feeCurrencySymbol: 'FEE',
          feeCurrencyAddress: '0xabc',
          maxPriorityFeePerGas: BigInt(789),
          baseFeePerGas: BigInt(200),
        })
      ).rejects.toThrowError(EstimateGasExecutionError)
    })
  })
  describe('tryEstimateTransactions', () => {
    it('returns null if estimateGas throws error due to insufficient funds', async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(10),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(5),
      })
      mocked(estimateGas).mockRejectedValue(mockInsufficientFundsError)
      const estimateTransactionsOutput = await tryEstimateTransactions(
        [{ from: '0x123' }, { from: '0x123', gas: BigInt(456) }],
        mockFeeCurrencies[0]
      )
      expect(estimateTransactionsOutput).toEqual(null)
    })
    it('estimates gas only for transactions missing a gas field', async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(10),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(5),
      })
      mocked(estimateGas).mockResolvedValue(BigInt(123))
      const estimateTransactionsOutput = await tryEstimateTransactions(
        [{ from: '0x123' }, { from: '0x123', gas: BigInt(456) }],
        mockFeeCurrencies[0]
      )
      expect(estimateTransactionsOutput).toStrictEqual([
        {
          from: '0x123',
          gas: BigInt(123),
          _estimatedGasUse: BigInt(73), // 123 * 60 / 100 = 73.8 -> 73 (BigInt floor)
          maxFeePerGas: BigInt(10),
          maxPriorityFeePerGas: BigInt(2),
          _baseFeePerGas: BigInt(5),
        },
        {
          from: '0x123',
          gas: BigInt(456),
          _nativeGas: BigInt(456),
          maxFeePerGas: BigInt(10),
          maxPriorityFeePerGas: BigInt(2),
          _baseFeePerGas: BigInt(5),
          _estimatedGasUse: undefined,
        },
      ])
    })
    it.each([
      { client: 'app public', expectedClient: appPublicClient },
      { client: 'public', expectedClient: publicClient },
    ])('uses the $client client for estimating gas', async ({ client, expectedClient }) => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(10),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(5),
      })
      mocked(estimateGas).mockResolvedValue(BigInt(123))
      await tryEstimateTransactions(
        [{ from: '0x123' }],
        { ...mockFeeCurrencies[0], networkId: NetworkId['arbitrum-one'] },
        client === 'app public'
      )
      expect(estimateGas).toHaveBeenCalledWith(expectedClient[Network.Arbitrum], expect.anything())
    })
    it('throws if no app public client exists', async () => {
      await expect(
        tryEstimateTransactions(
          [{ from: '0x123' }],
          { ...mockFeeCurrencies[0], networkId: NetworkId['ethereum-mainnet'] },
          true
        )
      ).rejects.toThrowError('App transport not available for network ethereum')
    })
    it('adds static padding + shortcut buffer to shortcut txs with non-native fee currency', async () => {
      // Regression: on 2026-07-14 a Neeru deposit reverted OOG with the wallet
      // trusting a shortcut-provided gas of 260k + 50k static padding = 310k
      // limit. The tx consumed 306,385. The 25% shortcut buffer (65_000 extra
      // for a 260k baseline) keeps such calls off the ceiling.
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(10),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(5),
      })
      const estimateTransactionsOutput = await tryEstimateTransactions(
        [{ from: '0x123', gas: BigInt(260_000), _estimatedGasUse: BigInt(260_000) }],
        mockFeeCurrencies[1]
      )
      expect(estimateTransactionsOutput).toStrictEqual([
        {
          from: '0x123',
          feeCurrency: mockFeeCurrencies[1].address,
          // 260_000 + 50_000 static padding + 65_000 (25% of 260k) shortcut buffer
          gas: BigInt(375_000),
          _nativeGas: BigInt(260_000),
          _estimatedGasUse: BigInt(375_000),
          maxFeePerGas: BigInt(10),
          maxPriorityFeePerGas: BigInt(2),
          _baseFeePerGas: BigInt(5),
        },
      ])
    })
    it('does not add shortcut buffer when fee currency is native', async () => {
      mocked(estimateFeesPerGas).mockResolvedValue({
        maxFeePerGas: BigInt(10),
        maxPriorityFeePerGas: BigInt(2),
        baseFeePerGas: BigInt(5),
      })
      const estimateTransactionsOutput = await tryEstimateTransactions(
        [{ from: '0x123', gas: BigInt(260_000), _estimatedGasUse: BigInt(260_000) }],
        mockFeeCurrencies[0]
      )
      expect(estimateTransactionsOutput).toStrictEqual([
        {
          from: '0x123',
          gas: BigInt(260_000),
          _nativeGas: BigInt(260_000),
          _estimatedGasUse: BigInt(260_000),
          maxFeePerGas: BigInt(10),
          maxPriorityFeePerGas: BigInt(2),
          _baseFeePerGas: BigInt(5),
        },
      ])
    })
  })
  describe('getMaxGasFee', () => {
    it('adds gas times maxFeePerGas', () => {
      expect(
        getMaxGasFee([
          { gas: BigInt(2), maxFeePerGas: BigInt(3), from: '0x123' },
          { gas: BigInt(5), maxFeePerGas: BigInt(7), from: '0x123' },
        ])
      ).toEqual(new BigNumber(41))
    })
    it('throws if gas or maxFeePerGas are missing', () => {
      expect(() =>
        getMaxGasFee([
          { gas: BigInt(2), maxFeePerGas: BigInt(3), from: '0x123' },
          { gas: BigInt(5), from: '0x123' },
        ])
      ).toThrowError('Missing gas or maxFeePerGas')
      expect(() =>
        getMaxGasFee([
          { maxFeePerGas: BigInt(5), from: '0x123' },
          { gas: BigInt(2), maxFeePerGas: BigInt(3), from: '0x123' },
        ])
      ).toThrowError('Missing gas or maxFeePerGas')
    })
  })

  describe('getEstimatedGasFee', () => {
    it('calculates the estimates gas fee', () => {
      // Uses gas * _baseFeePerGas
      expect(
        getEstimatedGasFee([
          { gas: BigInt(2), maxFeePerGas: BigInt(3), _baseFeePerGas: BigInt(2), from: '0x123' },
          { gas: BigInt(5), maxFeePerGas: BigInt(7), _baseFeePerGas: BigInt(3), from: '0x123' },
        ])
      ).toEqual(new BigNumber(19))
      // Uses _estimatedGasUse * _baseFeePerGas
      expect(
        getEstimatedGasFee([
          {
            gas: BigInt(2),
            maxFeePerGas: BigInt(3),
            _baseFeePerGas: BigInt(2),
            _estimatedGasUse: BigInt(1),
            from: '0x123',
          },
          {
            gas: BigInt(5),
            maxFeePerGas: BigInt(7),
            _baseFeePerGas: BigInt(3),
            _estimatedGasUse: BigInt(2),
            from: '0x123',
          },
        ])
      ).toEqual(new BigNumber(8))
      // Uses _estimatedGasUse * (_baseFeePerGas + maxPriorityFeePerGas)
      expect(
        getEstimatedGasFee([
          {
            gas: BigInt(2),
            maxFeePerGas: BigInt(3),
            maxPriorityFeePerGas: BigInt(1),
            _baseFeePerGas: BigInt(2),
            _estimatedGasUse: BigInt(1),
            from: '0x123',
          },
          {
            gas: BigInt(5),
            maxFeePerGas: BigInt(7),
            maxPriorityFeePerGas: BigInt(2),
            _baseFeePerGas: BigInt(3),
            _estimatedGasUse: BigInt(2),
            from: '0x123',
          },
        ])
      ).toEqual(new BigNumber(13))
      // Uses _estimatedGasUse * min(_baseFeePerGas + maxPriorityFeePerGas, maxFeePerGas)
      expect(
        getEstimatedGasFee([
          {
            gas: BigInt(2),
            maxFeePerGas: BigInt(3),
            maxPriorityFeePerGas: BigInt(2),
            _baseFeePerGas: BigInt(2),
            _estimatedGasUse: BigInt(1),
            from: '0x123',
          },
          {
            gas: BigInt(5),
            maxFeePerGas: BigInt(7),
            maxPriorityFeePerGas: BigInt(5),
            _baseFeePerGas: BigInt(3),
            _estimatedGasUse: BigInt(2),
            from: '0x123',
          },
        ])
      ).toEqual(new BigNumber(17))
    })
    it('throws if gas and _estimatedGasUse are missing', () => {
      expect(() =>
        getEstimatedGasFee([
          { gas: BigInt(2), maxFeePerGas: BigInt(3), _baseFeePerGas: BigInt(2), from: '0x123' },
          { maxFeePerGas: BigInt(3), _baseFeePerGas: BigInt(2), from: '0x123' },
        ])
      ).toThrowError('Missing _estimatedGasUse or gas')
    })
    it('throws if _baseFeePerGas or maxFeePerGas are missing', () => {
      expect(() =>
        getEstimatedGasFee([
          { gas: BigInt(2), maxFeePerGas: BigInt(3), _baseFeePerGas: BigInt(2), from: '0x123' },
          { gas: BigInt(5), maxFeePerGas: BigInt(7), from: '0x123' },
        ])
      ).toThrowError('Missing _baseFeePerGas or maxFeePerGas')
      expect(() =>
        getEstimatedGasFee([
          { gas: BigInt(2), maxFeePerGas: BigInt(3), _baseFeePerGas: BigInt(2), from: '0x123' },
          { gas: BigInt(5), _baseFeePerGas: BigInt(3), from: '0x123' },
        ])
      ).toThrowError('Missing _baseFeePerGas or maxFeePerGas')
    })
  })

  describe('getFeeCurrencyAddress', () => {
    it('returns undefined if fee currency is native', () => {
      expect(getFeeCurrencyAddress(mockNativeFeeCurrency)).toEqual(undefined)
    })
    it('returns fee currency address if fee currency is not native', () => {
      expect(getFeeCurrencyAddress(mockErc20FeeCurrency)).toEqual('0xfee2')
    })
    it('returns the fee currency adapter address when not native and not a direct fee currency', () => {
      expect(getFeeCurrencyAddress(mockFeeCurrencyWithAdapter)).toEqual('0xfee3adapter')
    })
    // Backend `/api/tokens/info` returns `isFeeCurrency: true` alongside a
    // `feeCurrencyAdapterAddress` for USDC on Celo mainnet. Only the adapter
    // is registered in FeeCurrencyDirectory, so passing the raw token address
    // to eth_gasPrice reverts with "unregistered fee-currency address".
    // Adapter must win.
    it('prefers the adapter address when both isFeeCurrency and adapter are set', () => {
      expect(
        getFeeCurrencyAddress({
          ...mockFeeCurrencyWithAdapter,
          isFeeCurrency: true,
        })
      ).toEqual('0xfee3adapter')
    })
    it('throws if the fee currency is not native and does not have an address', () => {
      expect(() => getFeeCurrencyAddress({ ...mockErc20FeeCurrency, address: null })).toThrowError(
        'Fee currency address is missing for fee currency celo-mainnet:0xfee2'
      )
    })
    it('throws if the fee currency is not native, does not have an address and not adapter address', () => {
      expect(() =>
        getFeeCurrencyAddress({
          ...mockFeeCurrencyWithAdapter,
          feeCurrencyAdapterAddress: undefined,
        })
      ).toThrowError(
        'Unable to determine fee currency address for fee currency celo-mainnet:0xfee3'
      )
    })
  })

  it('prepareERC20TransferTransaction', async () => {
    const mockPrepareTransactions = jest.fn()
    mocked(encodeFunctionData).mockReturnValue('0xabc')
    await prepareERC20TransferTransaction(
      {
        fromWalletAddress: '0x123',
        toWalletAddress: '0x456',
        sendToken: mockSpendToken,
        amount: BigInt(100),
        feeCurrencies: mockFeeCurrencies,
      },
      mockPrepareTransactions
    )
    expect(mockPrepareTransactions).toHaveBeenCalledWith({
      feeCurrencies: mockFeeCurrencies,
      spendToken: mockSpendToken,
      spendTokenAmount: new BigNumber(100),
      decreasedAmountGasFeeMultiplier: 1,
      baseTransactions: [
        {
          from: '0x123',
          to: mockSpendToken.address,
          data: '0xabc',
        },
      ],
      origin: 'send',
    })
    expect(encodeFunctionData).toHaveBeenCalledWith({
      abi: erc20Abi,
      functionName: 'transfer',
      args: ['0x456', BigInt(100)],
    })
  })

  it('prepareSendNativeAssetTransaction', async () => {
    const mockPrepareTransactions = jest.fn()
    await prepareSendNativeAssetTransaction(
      {
        fromWalletAddress: '0x123',
        toWalletAddress: '0x456',
        amount: BigInt(100),
        feeCurrencies: [mockEthTokenBalance],
        sendToken: mockEthTokenBalance,
      },
      mockPrepareTransactions
    )
    expect(mockPrepareTransactions).toHaveBeenCalledWith({
      feeCurrencies: [mockEthTokenBalance],
      spendToken: mockEthTokenBalance,
      spendTokenAmount: new BigNumber(100),
      decreasedAmountGasFeeMultiplier: 1,
      baseTransactions: [{ from: '0x123', to: '0x456', value: BigInt(100) }],
      origin: 'send',
    })
  })

  describe('getFeeCurrencyAndAmounts', () => {
    it('returns undefined fee currency and fee amounts if prepare transactions result is undefined', () => {
      expect(getFeeCurrencyAndAmounts(undefined)).toStrictEqual({
        feeCurrency: undefined,
        maxFeeAmount: undefined,
        estimatedFeeAmount: undefined,
      })
    })
    it("returns undefined fee currency and fee amounts if prepare transactions result is 'not-enough-balance-for-gas'", () => {
      expect(
        getFeeCurrencyAndAmounts({
          type: 'not-enough-balance-for-gas',
          feeCurrencies: [mockCeloTokenBalance],
        })
      ).toStrictEqual({
        feeCurrency: undefined,
        maxFeeAmount: undefined,
        estimatedFeeAmount: undefined,
      })
    })
    it("returns fee currency and amounts if prepare transactions result is 'possible'", () => {
      expect(
        getFeeCurrencyAndAmounts({
          type: 'possible',
          transactions: [
            {
              from: '0xfrom',
              to: '0xto',
              data: '0xdata',

              gas: BigInt(500),
              maxFeePerGas: BigInt(4),
              maxPriorityFeePerGas: BigInt(1),
              _baseFeePerGas: BigInt(1),
            },
            {
              from: '0xfrom',
              to: '0xto',
              data: '0xdata',

              gas: BigInt(100),
              maxFeePerGas: BigInt(4),
              maxPriorityFeePerGas: BigInt(1),
              _baseFeePerGas: BigInt(1),
            },
          ],
          feeCurrency: mockFeeCurrencies[0],
        })
      ).toStrictEqual({
        feeCurrency: mockFeeCurrencies[0],
        maxFeeAmount: new BigNumber(24),
        estimatedFeeAmount: new BigNumber(12),
      })
    })
    it("returns fee currency and amount if prepare transactions result is 'need-decrease-spend-amount-for-gas'", () => {
      expect(
        getFeeCurrencyAndAmounts({
          type: 'need-decrease-spend-amount-for-gas',
          feeCurrency: mockCeloTokenBalance,
          maxGasFeeInDecimal: new BigNumber(0.1),
          estimatedGasFeeInDecimal: new BigNumber(0.05),
          decreasedSpendAmount: new BigNumber(4),
        })
      ).toStrictEqual({
        feeCurrency: mockCeloTokenBalance,
        maxFeeAmount: new BigNumber(0.1),
        estimatedFeeAmount: new BigNumber(0.05),
      })
    })
  })

  describe(getFeeCurrency, () => {
    it('returns undefined if no transactions are provided', () => {
      const result = getFeeCurrency([])
      expect(result).toBeUndefined()
    })

    it('returns the fee currency if only one transaction is provided', () => {
      const result = getFeeCurrency({
        from: '0xfrom' as Address,
        to: '0xto' as Address,
        data: '0xdata',
        feeCurrency: '0xfee' as Address,
      })
      expect(result).toEqual('0xfee')
    })

    it('returns the fee currency if multiple transactions with the same fee currency are provided', () => {
      const result = getFeeCurrency([
        {
          from: '0xfrom' as Address,
          to: '0xto' as Address,
          data: '0xdata',
          feeCurrency: '0xfee1' as Address,
        },
        {
          from: '0xfrom' as Address,
          to: '0xto' as Address,
          data: '0xdata',
          feeCurrency: '0xfee1' as Address,
        },
      ])
      expect(result).toEqual('0xfee1')
    })

    it('throws an error if multiple transactions with different fee currencies are provided', () => {
      expect(() =>
        getFeeCurrency([
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
            feeCurrency: '0xfee1' as Address,
          },
          {
            from: '0xfrom' as Address,
            to: '0xto' as Address,
            data: '0xdata',
            feeCurrency: '0xfee2' as Address,
          },
        ])
      ).toThrowError('Unexpected usage of multiple fee currencies for prepared transactions')
    })
  })

  describe('getFeeCurrencyToken', () => {
    const basePreparedTransactions = {
      from: '0xfrom',
      to: '0xto',
      data: '0xdata',
    }
    const networkId = NetworkId['celo-mainnet']
    const tokensById = {
      [mockNativeFeeCurrency.tokenId]: mockNativeFeeCurrency,
      [mockErc20FeeCurrency.tokenId]: mockErc20FeeCurrency,
      [mockFeeCurrencyWithAdapter.tokenId]: mockFeeCurrencyWithAdapter,
    }

    it('returns the native fee currency token when the fee currency field is undefined', () => {
      const feeCurrencyToken = getFeeCurrencyToken(
        [
          {
            ...basePreparedTransactions,
            feeCurrency: undefined,
          } as TransactionRequest,
        ],
        networkId,
        tokensById
      )
      expect(feeCurrencyToken).toBe(mockNativeFeeCurrency)
    })
    it('returns the ERC20 fee currency token by its address', () => {
      const feeCurrencyToken = getFeeCurrencyToken(
        [
          {
            ...basePreparedTransactions,
            feeCurrency: '0xfee2' as Address,
          } as TransactionRequest,
        ],
        networkId,
        tokensById
      )
      expect(feeCurrencyToken).toBe(mockErc20FeeCurrency)
    })
    it('returns the fee currency token by its fee currency adapter address', () => {
      const feeCurrencyToken = getFeeCurrencyToken(
        [
          {
            ...basePreparedTransactions,
            feeCurrency: '0xfee3adapter' as Address,
          } as TransactionRequest,
        ],
        networkId,
        tokensById
      )
      expect(feeCurrencyToken).toBe(mockFeeCurrencyWithAdapter)
    })
    it('returns undefined if the fee currency token is not found', () => {
      const feeCurrencyToken = getFeeCurrencyToken(
        [
          {
            ...basePreparedTransactions,
            feeCurrency: '0xfee4' as Address,
          } as TransactionRequest,
        ],
        networkId,
        tokensById
      )
      expect(feeCurrencyToken).toBeUndefined()
    })
  })

  describe('getFeeDecimals', () => {
    const basePreparedTransactions = {
      from: '0xfrom',
      to: '0xto',
      data: '0xdata',
    } as TransactionRequest

    it('returns the native fee currency decimals when the tx fee currency is native', () => {
      const result = getFeeDecimals([basePreparedTransactions], mockNativeFeeCurrency)
      expect(result).toBe(2)
    })
    it('returns the ERC20 fee currency decimals when the tx fee currency is the ERC20 address', () => {
      const result = getFeeDecimals(
        [
          {
            ...basePreparedTransactions,
            feeCurrency: '0xfee2' as Address,
          } as TransactionRequest,
        ],
        mockErc20FeeCurrency
      )
      expect(result).toBe(3)
    })
    it('returns the fee currency adapter decimals when the tx fee currency is the fee currency adapter address', () => {
      const result = getFeeDecimals(
        [
          {
            ...basePreparedTransactions,
            feeCurrency: '0xfee3adapter' as Address,
          } as TransactionRequest,
        ],
        mockFeeCurrencyWithAdapter
      )
      expect(result).toBe(18)
    })
    it("throws an error if the passed fee currency doesn't match when the tx fee currency is native", () => {
      expect(() => getFeeDecimals([basePreparedTransactions], mockErc20FeeCurrency)).toThrowError(
        'Passed fee currency (celo-mainnet:0xfee2) must be native'
      )
    })
    it("throws an error if the passed fee currency doesn't match when the tx fee currency is ERC20", () => {
      expect(() =>
        getFeeDecimals(
          [
            {
              ...basePreparedTransactions,
              feeCurrency: '0xfee2' as Address,
            } as TransactionRequest,
          ],
          mockFeeCurrencyWithAdapter
        )
      ).toThrowError(
        'Passed fee currency (celo-mainnet:0xfee3) does not match the fee currency of the prepared transactions (0xfee2)'
      )
    })
    it("throws an error if the passed fee currency doesn't have a adapter decimals when the tx fee currency is a fee currency adapter address", () => {
      expect(() =>
        getFeeDecimals(
          [
            {
              ...basePreparedTransactions,
              feeCurrency: '0xfee3adapter' as Address,
            } as TransactionRequest,
          ],
          { ...mockFeeCurrencyWithAdapter, feeCurrencyAdapterDecimals: undefined }
        )
      ).toThrowError(
        "Passed fee currency (celo-mainnet:0xfee3) does not have 'feeCurrencyAdapterDecimals' set"
      )
    })
  })
})
