import MarranitosContract from 'src/earn/marranitos/MarranitosContract'
import { parseEther } from 'viem'

const mockWriteContract = jest.fn()
const mockWaitForReceipt = jest.fn()
jest.mock('src/viem', () => ({
  publicClient: {
    celo: { waitForTransactionReceipt: (...args: unknown[]) => mockWaitForReceipt(...args) },
  },
}))
jest.mock('src/viem/getLockableWallet', () => ({
  __esModule: true,
  default: () => ({ writeContract: (...args: unknown[]) => mockWriteContract(...args) }),
}))
jest.mock('src/web3/contracts', () => ({ getKeychainAccounts: jest.fn() }))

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
    mockWriteContract.mockResolvedValue('0xhash')
    mockWaitForReceipt.mockResolvedValue({ status: 'success' })
  })

  const functionNameSent = () => mockWriteContract.mock.calls[0][0].functionName

  it('uses the chain time, not the phone clock, to pick a normal withdraw', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Number(END - BigInt(3600)) * 1000)
    jest.spyOn(MarranitosContract, 'chainTime').mockResolvedValue(END + BigInt(1))
    await expect(MarranitosContract.withdrawStake(0, WALLET, true)).resolves.toEqual({
      outcome: 'success',
      early: false,
    })
    expect(functionNameSent()).toBe('withdraw')
  })

  it('withdraws early when the review showed the charge', async () => {
    jest.spyOn(MarranitosContract, 'chainTime').mockResolvedValue(END - BigInt(1))
    await expect(MarranitosContract.withdrawStake(0, WALLET, true)).resolves.toEqual({
      outcome: 'success',
      early: true,
    })
    expect(functionNameSent()).toBe('earlyWithdraw')
  })

  it('never takes a charge the review did not show', async () => {
    jest.spyOn(MarranitosContract, 'chainTime').mockResolvedValue(END - BigInt(1))
    await expect(MarranitosContract.withdrawStake(0, WALLET, false)).rejects.toMatchObject({
      code: 'still_locked',
    })
    expect(mockWriteContract).not.toHaveBeenCalled()
  })

  it('sends nothing when the chain time cannot be read', async () => {
    jest.spyOn(MarranitosContract, 'chainTime').mockRejectedValue(new Error('rpc down'))
    await expect(MarranitosContract.withdrawStake(0, WALLET, true)).rejects.toMatchObject({
      code: 'failed',
    })
    expect(mockWriteContract).not.toHaveBeenCalled()
  })

  it('is pending when the send times out, failed when it is rejected', async () => {
    jest.spyOn(MarranitosContract, 'chainTime').mockResolvedValue(END + BigInt(1))
    mockWriteContract.mockRejectedValueOnce(new Error('The request timed out.'))
    await expect(MarranitosContract.withdrawStake(0, WALLET, false)).resolves.toEqual({
      outcome: 'pending',
      early: false,
    })
    mockWriteContract.mockRejectedValueOnce(new Error('insufficient funds for gas'))
    await expect(MarranitosContract.withdrawStake(0, WALLET, false)).rejects.toMatchObject({
      code: 'failed',
    })
  })

  it('fails on a reverted receipt and is pending when the receipt is unknown', async () => {
    jest.spyOn(MarranitosContract, 'chainTime').mockResolvedValue(END + BigInt(1))
    mockWaitForReceipt.mockResolvedValueOnce({ status: 'reverted' })
    await expect(MarranitosContract.withdrawStake(0, WALLET, false)).rejects.toMatchObject({
      code: 'failed',
    })
    mockWaitForReceipt.mockRejectedValueOnce(new Error('receipt timeout'))
    await expect(MarranitosContract.withdrawStake(0, WALLET, false)).resolves.toEqual({
      outcome: 'pending',
      early: false,
    })
  })

  it('rejects a claimed or missing stake before sending', async () => {
    jest
      .spyOn(MarranitosContract, 'getUserStakes')
      .mockResolvedValue([{ ...stake, claimed: true }] as any)
    await expect(MarranitosContract.withdrawStake(0, WALLET, true)).rejects.toMatchObject({
      code: 'already_claimed',
    })
    await expect(MarranitosContract.withdrawStake(3, WALLET, true)).rejects.toMatchObject({
      code: 'not_found',
    })
    expect(mockWriteContract).not.toHaveBeenCalled()
  })
})
