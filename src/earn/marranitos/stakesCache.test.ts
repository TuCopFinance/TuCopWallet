import {
  clearMarranitoStakesCache,
  getStakesEntry,
  loadMarranitoStakes,
} from 'src/earn/marranitos/stakesCache'

const address = '0x0000000000000000000000000000000000007e57'

const stake = (amount: bigint) => ({ amount, claimed: false }) as any

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('loadMarranitoStakes', () => {
  beforeEach(() => {
    clearMarranitoStakesCache()
  })

  it('shares an in-flight read when not forced', async () => {
    const read = jest.fn().mockResolvedValue([stake(BigInt(1))])
    await Promise.all([
      loadMarranitoStakes(address, false, read),
      loadMarranitoStakes(address, false, read),
    ])
    expect(read).toHaveBeenCalledTimes(1)
    expect(getStakesEntry(address).stakes).toHaveLength(1)
  })

  it('a forced read starts fresh and an older read never overwrites it', async () => {
    const before = deferred<any[]>()
    const after = deferred<any[]>()
    const read = jest.fn().mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise)

    const first = loadMarranitoStakes(address, false, read)
    const forced = loadMarranitoStakes(address, true, read)
    expect(read).toHaveBeenCalledTimes(2)

    after.resolve([])
    await forced
    before.resolve([stake(BigInt(1))])
    await first

    expect(getStakesEntry(address)).toEqual(
      expect.objectContaining({ status: 'loaded', stakes: [] })
    )
  })
})
