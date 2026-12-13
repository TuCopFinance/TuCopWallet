import { signAndBroadcast } from 'src/viem/signAndBroadcast'
import { keccak256 } from 'viem'

jest.mock('src/utils/sleep', () => ({ sleep: jest.fn().mockResolvedValue(undefined) }))

const SIGNED = '0x02f86a0102030405' as const
const HASH = keccak256(SIGNED)

const wallet = { signTransaction: jest.fn(), sendRawTransaction: jest.fn() }
const reader = { getTransaction: jest.fn() }

describe('signAndBroadcast', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    wallet.signTransaction.mockResolvedValue(SIGNED)
    wallet.sendRawTransaction.mockResolvedValue(HASH)
  })

  it('returns the locally computed hash after a broadcast', async () => {
    await expect(signAndBroadcast(wallet, reader, { to: '0x1' })).resolves.toBe(HASH)
    expect(wallet.sendRawTransaction).toHaveBeenCalledWith({ serializedTransaction: SIGNED })
    expect(reader.getTransaction).not.toHaveBeenCalled()
  })

  it('counts the transaction as sent when the broadcast fails but the node has it', async () => {
    wallet.sendRawTransaction.mockRejectedValue(new Error('socket hang up'))
    reader.getTransaction.mockRejectedValueOnce(new Error('not found')).mockResolvedValueOnce({})
    await expect(signAndBroadcast(wallet, reader, {})).resolves.toBe(HASH)
    expect(reader.getTransaction).toHaveBeenCalledWith({ hash: HASH })
  })

  it('rethrows the broadcast error when the node never saw the transaction', async () => {
    const broadcastError = new Error('insufficient funds')
    wallet.sendRawTransaction.mockRejectedValue(broadcastError)
    reader.getTransaction.mockRejectedValue(new Error('not found'))
    await expect(signAndBroadcast(wallet, reader, {})).rejects.toBe(broadcastError)
    expect(reader.getTransaction).toHaveBeenCalledTimes(3)
  })

  it('sends nothing when signing fails', async () => {
    wallet.signTransaction.mockRejectedValue(new Error('locked'))
    await expect(signAndBroadcast(wallet, reader, {})).rejects.toThrow('locked')
    expect(wallet.sendRawTransaction).not.toHaveBeenCalled()
  })
})
