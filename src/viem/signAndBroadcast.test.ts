import { signAndBroadcast } from 'src/viem/signAndBroadcast'
import { keccak256, TransactionNotFoundError } from 'viem'

jest.mock('src/utils/sleep', () => ({ sleep: jest.fn().mockResolvedValue(undefined) }))

const SIGNED = '0x02f86a0102030405' as const
const HASH = keccak256(SIGNED)

const wallet = { signTransaction: jest.fn(), sendRawTransaction: jest.fn() }
const reader = { getTransaction: jest.fn() }
const notFound = () => new TransactionNotFoundError({ hash: HASH })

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
    reader.getTransaction.mockRejectedValueOnce(notFound()).mockResolvedValueOnce({})
    await expect(signAndBroadcast(wallet, reader, {})).resolves.toBe(HASH)
    expect(reader.getTransaction).toHaveBeenCalledWith({ hash: HASH })
  })

  it('rethrows the broadcast error when the node never saw the transaction', async () => {
    const broadcastError = new Error('insufficient funds')
    wallet.sendRawTransaction.mockRejectedValue(broadcastError)
    reader.getTransaction.mockImplementation(() => Promise.reject(notFound()))
    await expect(signAndBroadcast(wallet, reader, {})).rejects.toBe(broadcastError)
    expect(reader.getTransaction).toHaveBeenCalledTimes(3)
  })

  it('returns the hash as unknown when the node cannot be asked', async () => {
    wallet.sendRawTransaction.mockRejectedValue(new Error('network down'))
    reader.getTransaction.mockRejectedValue(new Error('fetch failed'))
    await expect(signAndBroadcast(wallet, reader, {})).resolves.toBe(HASH)
    expect(reader.getTransaction).toHaveBeenCalledTimes(3)
  })

  it('treats the last lookup answer as decisive', async () => {
    wallet.sendRawTransaction.mockRejectedValue(new Error('timeout'))
    reader.getTransaction
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockRejectedValueOnce(notFound())
    await expect(signAndBroadcast(wallet, reader, {})).rejects.toThrow('timeout')
  })

  it('sends nothing when signing fails', async () => {
    wallet.signTransaction.mockRejectedValue(new Error('locked'))
    await expect(signAndBroadcast(wallet, reader, {})).rejects.toThrow('locked')
    expect(wallet.sendRawTransaction).not.toHaveBeenCalled()
  })
})
