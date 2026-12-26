import { __TESTING__, buildSwapQuoteUrl, fetchSwapQuoteAtomic } from 'src/swap/swapQuoteRequest'

const params = { sellToken: '0xa', buyToken: '0xb', sellAmount: '1' }

function response(status: number, body: unknown) {
  const make = (): Response =>
    ({
      ok: status < 400,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
      clone: make,
    }) as unknown as Response
  return make()
}

beforeEach(() => {
  __TESTING__.reset()
})

describe('fetchSwapQuoteAtomic', () => {
  it('asks for an atomic batch', async () => {
    const fetcher = jest.fn().mockResolvedValue(response(200, {}))
    await fetchSwapQuoteAtomic(params, fetcher)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toContain('atomicBatch=true')
  })

  it('retries without the param on a backend that does not know it, then stops sending it', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(response(400, { error: 'unknown param' }))
      .mockResolvedValue(response(200, {}))
    const result = await fetchSwapQuoteAtomic(params, fetcher)
    expect(result.status).toBe(200)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[1][0]).not.toContain('atomicBatch')

    await fetchSwapQuoteAtomic(params, fetcher)
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls[2][0]).not.toContain('atomicBatch')
    expect(buildSwapQuoteUrl(params)).not.toContain('atomicBatch')
  })

  it('returns any other 400 as is', async () => {
    const fetcher = jest.fn().mockResolvedValue(response(400, { error: 'invalid sellAmount' }))
    const result = await fetchSwapQuoteAtomic(params, fetcher)
    expect(result.status).toBe(400)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(buildSwapQuoteUrl(params)).toContain('atomicBatch=true')
  })
})
