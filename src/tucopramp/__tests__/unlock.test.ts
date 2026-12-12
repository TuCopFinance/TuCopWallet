import { CANCELLED_PIN_INPUT, getPassword } from 'src/pincode/authentication'
import { unlockWallet } from 'src/tucopramp/unlock'
import { getKeychainAccounts } from 'src/web3/contracts'
import { UNLOCK_DURATION } from 'src/web3/consts'

// Self-contained mocks: the real authentication module pulls in the store,
// and the shared __mocks__ keychain keeps state across files in one worker.
jest.mock('src/pincode/authentication', () => ({
  CANCELLED_PIN_INPUT: 'CANCELLED_PIN_INPUT',
  getPassword: jest.fn(),
}))
jest.mock('src/web3/contracts', () => ({
  getKeychainAccounts: jest.fn(),
}))
jest.mock('src/utils/Logger', () => ({ __esModule: true, default: { warn: jest.fn() } }))

const WALLET = '0x0000000000000000000000000000000000007e57'

function mockAccounts(unlocked: boolean) {
  const accounts = {
    isUnlocked: jest.fn(() => unlocked),
    unlock: jest.fn().mockResolvedValue(true),
  }
  jest.mocked(getKeychainAccounts).mockResolvedValue(accounts as any)
  return accounts
}

describe('unlockWallet', () => {
  beforeEach(() => {
    jest.resetAllMocks()
  })

  it('does not ask for the PIN when the wallet is already unlocked', async () => {
    const accounts = mockAccounts(true)

    await expect(unlockWallet(WALLET)).resolves.toBe(true)
    expect(getPassword).not.toHaveBeenCalled()
    expect(accounts.unlock).not.toHaveBeenCalled()
  })

  it('asks for the PIN and unlocks a locked wallet', async () => {
    const accounts = mockAccounts(false)
    jest.mocked(getPassword).mockResolvedValue('pin-derived-password')

    await expect(unlockWallet(WALLET)).resolves.toBe(true)
    expect(getPassword).toHaveBeenCalledWith(WALLET)
    expect(accounts.unlock).toHaveBeenCalledWith(WALLET, 'pin-derived-password', UNLOCK_DURATION)
  })

  it('resolves false when the PIN is cancelled', async () => {
    const accounts = mockAccounts(false)
    jest.mocked(getPassword).mockRejectedValue(CANCELLED_PIN_INPUT)

    await expect(unlockWallet(WALLET)).resolves.toBe(false)
    expect(accounts.unlock).not.toHaveBeenCalled()
  })

  it('resolves false without a wallet address', async () => {
    await expect(unlockWallet(null)).resolves.toBe(false)
    expect(getKeychainAccounts).not.toHaveBeenCalled()
  })
})
