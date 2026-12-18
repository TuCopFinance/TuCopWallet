import COPmStaking from 'src/abis/ICOPmStaking'
import MarranitosContract from 'src/earn/marranitos/MarranitosContract'
import { signAndBroadcast } from 'src/viem/signAndBroadcast'
import { decodeFunctionData, parseEther } from 'viem'

const mockPrepare = jest.fn()
const mockWaitForReceipt = jest.fn()
const mockReadContract = jest.fn()
jest.mock('src/viem', () => ({
  publicClient: {
    celo: {
      waitForTransactionReceipt: (...args: unknown[]) => mockWaitForReceipt(...args),
      readContract: (...args: unknown[]) => mockReadContract(...args),
    },
  },
}))
jest.mock('src/viem/getLockableWallet', () => ({
  __esModule: true,
  default: () => ({ prepareTransactionRequest: (...args: unknown[]) => mockPrepare(...args) }),
}))
jest.mock('src/web3/contracts', () => ({ getKeychainAccounts: jest.fn() }))
jest.mock('src/viem/signAndBroadcast', () => ({ signAndBroadcast: jest.fn() }))

const WALLET = '0x0000000000000000000000000000000000007e57'
const END = BigInt(1_800_000_000)
const stake = {
  amount: parseEther('100'),
  startTime: END - BigInt(100),
  endTime: END,
  duration: BigInt(100),
  claimed: false,
}

describe('MarranitosContract.withdrawStake', () => {
  afterEach(() => jest.restoreAllMocks())

  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(MarranitosContract, 'getUserStakes').mockResolvedValue([stake] as any)
    mockPrepare.mockImplementation((request) => Promise.resolve(request))
    jest.mocked(signAndBroadcast).mockResolvedValue('0xhash')
    mockWaitForReceipt.mockResolvedValue({ status: 'success' })
  })

  const functionNameSent = () =>
    decodeFunctionData({ abi: COPmStaking.abi, data: mockPrepare.mock.calls[0][0].data })
      .functionName

  it('uses the chain time, not the phone clock, and sends withdraw', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Number(END - BigInt(3600)) * 1000)
    jest.spyOn(MarranitosContract, 'chainTime').mockResolvedValue(END + BigInt(1))
    await expect(MarranitosContract.withdrawStake(0, WALLET)).resolves.toEqual({
      outcome: 'success',
    })
    expect(functionNameSent()).toBe('withdraw')
  })

  it('sends nothing while the term runs on chain and returns the chain time', async () => {
    jest.spyOn(MarranitosContract, 'chainTime').mockResolvedValue(END - BigInt(1))
    await expect(MarranitosContract.withdrawStake(0, WALLET)).rejects.toMatchObject({
      code: 'still_locked',
      chainNow: END - BigInt(1),
    })
    expect(signAndBroadcast).not.toHaveBeenCalled()
  })

  it('sends nothing when the chain time cannot be read', async () => {
    jest.spyOn(MarranitosContract, 'chainTime').mockRejectedValue(new Error('rpc down'))
    await expect(MarranitosContract.withdrawStake(0, WALLET)).rejects.toMatchObject({
      code: 'failed',
    })
    expect(signAndBroadcast).not.toHaveBeenCalled()
  })

  it('fails when the transaction did not reach the node', async () => {
    jest.spyOn(MarranitosContract, 'chainTime').mockResolvedValue(END + BigInt(1))
    jest.mocked(signAndBroadcast).mockRejectedValueOnce(new Error('insufficient funds for gas'))
    await expect(MarranitosContract.withdrawStake(0, WALLET)).rejects.toMatchObject({
      code: 'failed',
    })
  })

  it('fails on a reverted receipt and is pending when the receipt is unknown', async () => {
    jest.spyOn(MarranitosContract, 'chainTime').mockResolvedValue(END + BigInt(1))
    mockWaitForReceipt.mockResolvedValueOnce({ status: 'reverted' })
    await expect(MarranitosContract.withdrawStake(0, WALLET)).rejects.toMatchObject({
      code: 'failed',
    })
    mockWaitForReceipt.mockRejectedValueOnce(new Error('receipt timeout'))
    await expect(MarranitosContract.withdrawStake(0, WALLET)).resolves.toEqual({
      outcome: 'pending',
    })
  })

  it('rejects a claimed or missing stake before sending', async () => {
    jest
      .spyOn(MarranitosContract, 'getUserStakes')
      .mockResolvedValue([{ ...stake, claimed: true }] as any)
    await expect(MarranitosContract.withdrawStake(0, WALLET)).rejects.toMatchObject({
      code: 'already_claimed',
    })
    await expect(MarranitosContract.withdrawStake(3, WALLET)).rejects.toMatchObject({
      code: 'not_found',
    })
    expect(signAndBroadcast).not.toHaveBeenCalled()
  })
})

describe('MarranitosContract.payout', () => {
  it('adds the earnings minus the 5% developer fee kept by the contract', async () => {
    mockReadContract.mockResolvedValue(parseEther('10'))
    await expect(MarranitosContract.payout(stake as any)).resolves.toBe(parseEther('109.5'))
    expect(mockReadContract).toHaveBeenCalledWith(
      expect.objectContaining({ functionName: 'calculateRewards' })
    )
  })
})
