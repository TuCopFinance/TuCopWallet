import { dollarsSpendBatchPlan } from 'src/dollarsSpend/batchQuote'
import { getFeatureGate } from 'src/statsig'
import { publicClient } from 'src/viem'
import networkConfig from 'src/web3/networkConfig'

jest.mock('src/statsig')
jest.mock('src/viem', () => ({
  publicClient: { celo: { getCode: jest.fn() } },
}))

const WALLET = '0x0000000000000000000000000000000000000001'
const getCode = (publicClient as any).celo.getCode as jest.Mock
const designator = (address: string) => `0xef0100${address.slice(2).toLowerCase()}`

describe('dollarsSpendBatchPlan', () => {
  const originalTarget = networkConfig.activationTargetCelo
  beforeEach(() => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    getCode.mockReset()
  })
  afterEach(() => {
    ;(networkConfig as any).activationTargetCelo = originalTarget
  })

  it('is none with the 7702 gate off, without reading the wallet', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    expect(await dollarsSpendBatchPlan(WALLET, false)).toBe('none')
    expect(getCode).not.toHaveBeenCalled()
  })

  it('is ready for a wallet on our previous executor', async () => {
    getCode.mockResolvedValue(designator(networkConfig.batchExecutorAddressCelo))
    expect(await dollarsSpendBatchPlan(WALLET, true)).toBe('ready')
  })

  it('is ready for a wallet on Simple7702Account, approved target or not', async () => {
    getCode.mockResolvedValue(designator(networkConfig.simple7702AccountCelo))
    ;(networkConfig as any).activationTargetCelo = null
    expect(await dollarsSpendBatchPlan(WALLET, false)).toBe('ready')
    ;(networkConfig as any).activationTargetCelo = networkConfig.simple7702AccountCelo
    expect(await dollarsSpendBatchPlan(WALLET, false)).toBe('ready')
  })

  it('is none for a wallet delegated to another contract', async () => {
    getCode.mockResolvedValue(designator('0x00000000000000000000000000000000000000bb'))
    expect(await dollarsSpendBatchPlan(WALLET, false)).toBe('none')
  })

  it('is none for a plain wallet while no target is approved', async () => {
    ;(networkConfig as any).activationTargetCelo = null
    getCode.mockResolvedValue('0x')
    expect(await dollarsSpendBatchPlan(WALLET, false)).toBe('none')
  })

  it('is activate for a plain wallet the saga will activate, none if WalletConnect blocks it', async () => {
    ;(networkConfig as any).activationTargetCelo = networkConfig.simple7702AccountCelo
    getCode.mockResolvedValue(undefined)
    expect(await dollarsSpendBatchPlan(WALLET, false)).toBe('activate')
    expect(await dollarsSpendBatchPlan(WALLET, true)).toBe('none')
  })
})
