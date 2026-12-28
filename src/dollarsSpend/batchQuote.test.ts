import { dollarsSpendRunsBatch } from 'src/dollarsSpend/batchQuote'
import { getFeatureGate } from 'src/statsig'
import { publicClient } from 'src/viem'
import networkConfig from 'src/web3/networkConfig'

jest.mock('src/statsig')
jest.mock('src/viem', () => ({
  publicClient: { celo: { getCode: jest.fn() } },
}))

const WALLET = '0x0000000000000000000000000000000000000001'
const TARGET = '0x00000000000000000000000000000000000000aa'
const getCode = (publicClient as any).celo.getCode as jest.Mock
const designator = (address: string) => `0xef0100${address.slice(2).toLowerCase()}`

describe('dollarsSpendRunsBatch', () => {
  const originalTarget = networkConfig.activationTargetCelo
  beforeEach(() => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    getCode.mockReset()
  })
  afterEach(() => {
    ;(networkConfig as any).activationTargetCelo = originalTarget
  })

  it('is false with the 7702 gate off, without reading the wallet', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    expect(await dollarsSpendRunsBatch(WALLET, false)).toBe(false)
    expect(getCode).not.toHaveBeenCalled()
  })

  it('is true for a wallet on our previous executor', async () => {
    getCode.mockResolvedValue(designator(networkConfig.batchExecutorAddressCelo))
    expect(await dollarsSpendRunsBatch(WALLET, true)).toBe(true)
  })

  it('is true for a wallet on the approved target', async () => {
    ;(networkConfig as any).activationTargetCelo = TARGET
    getCode.mockResolvedValue(designator(TARGET))
    expect(await dollarsSpendRunsBatch(WALLET, false)).toBe(true)
  })

  it('is false for a wallet delegated to another contract', async () => {
    getCode.mockResolvedValue(designator('0x00000000000000000000000000000000000000bb'))
    expect(await dollarsSpendRunsBatch(WALLET, false)).toBe(false)
  })

  it('is false for a plain wallet while no target is approved', async () => {
    ;(networkConfig as any).activationTargetCelo = null
    getCode.mockResolvedValue('0x')
    expect(await dollarsSpendRunsBatch(WALLET, false)).toBe(false)
  })

  it('is true for a plain wallet the saga will activate, false if WalletConnect blocks it', async () => {
    ;(networkConfig as any).activationTargetCelo = TARGET
    getCode.mockResolvedValue(undefined)
    expect(await dollarsSpendRunsBatch(WALLET, false)).toBe(true)
    expect(await dollarsSpendRunsBatch(WALLET, true)).toBe(false)
  })
})
