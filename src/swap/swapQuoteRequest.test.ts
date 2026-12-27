import {
  __TESTING__,
  buildSwapQuoteUrl,
  canSendAcceptedLoss,
  fetchSwapQuoteAtomic,
} from 'src/swap/swapQuoteRequest'
import { fetchSwapQuoteForExecution } from 'src/swap/useSwapQuote'

const params = { sellToken: '0xa', buyToken: '0xb', sellAmount: '1' }

function response(status: number, body: unknown) {
  const make = (): Response =>
    ({
      ok: status < 400,
      status,
      headers: { get: () => null },
      json: async () => body,
      text: async () => JSON.stringify(body),
      clone: make,
    }) as unknown as Response
  return make()
}

beforeEach(() => {
  __TESTING__.reset()
  jest.restoreAllMocks()
})

describe('fetchSwapQuoteAtomic', () => {
  it('sends no atomicBatch unless the caller opts in', async () => {
    const fetcher = jest.fn().mockResolvedValue(response(200, {}))
    await fetchSwapQuoteAtomic(params, fetcher)
    expect(fetcher.mock.calls[0][0]).not.toContain('atomicBatch')
  })

  it('asks for an atomic batch when the caller opts in', async () => {
    const fetcher = jest.fn().mockResolvedValue(response(200, {}))
    await fetchSwapQuoteAtomic(params, fetcher, { atomicBatch: true })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toContain('atomicBatch=true')
  })

  it('retries without the param on a backend that does not know it, then stops sending it', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(response(400, { error: 'unknown param' }))
      .mockResolvedValue(response(200, {}))
    const result = await fetchSwapQuoteAtomic(params, fetcher, { atomicBatch: true })
    expect(result.status).toBe(200)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[1][0]).not.toContain('atomicBatch')

    await fetchSwapQuoteAtomic(params, fetcher, { atomicBatch: true })
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls[2][0]).not.toContain('atomicBatch')
    expect(buildSwapQuoteUrl(params, true)).not.toContain('atomicBatch')
  })

  it('returns a 400 for an accepted loss as a plain refusal, with no retry', async () => {
    const fetcher = jest.fn().mockResolvedValue(response(400, { error: 'unknown param' }))
    const accepted = { ...params, acceptedImpactBps: '900' }
    const result = await fetchSwapQuoteAtomic(accepted, fetcher, { atomicBatch: true })
    expect(result.status).toBe(400)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toContain('acceptedImpactBps=900')
    expect(buildSwapQuoteUrl(params, true)).toContain('atomicBatch=true')
  })

  it('offers the loss acceptance only on the VPS backend', () => {
    expect(canSendAcceptedLoss()).toBe(true)
  })

  it('returns any other 400 as is', async () => {
    const fetcher = jest.fn().mockResolvedValue(response(400, { error: 'invalid sellAmount' }))
    const result = await fetchSwapQuoteAtomic(params, fetcher, { atomicBatch: true })
    expect(result.status).toBe(400)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(buildSwapQuoteUrl(params, true)).toContain('atomicBatch=true')
  })
})

describe('fetchSwapQuoteForExecution', () => {
  it('never asks for an atomic batch, because its transactions run one by one', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(response(400, { error: 'invalid sellAmount' }))
    await fetchSwapQuoteForExecution({
      fromTokenId: 'celo-mainnet:0x8a567e2ae79ca692bd748ab832081c45de4041ea',
      toTokenId: 'celo-mainnet:0xceba9300f2b948710d2653dd7b07f33a8b32118c',
      amount: '1000000000000000000',
      walletAddress: '0x1111111111111111111111111111111111111111',
    } as Parameters<typeof fetchSwapQuoteForExecution>[0]).catch(() => undefined)
    expect(fetchSpy).toHaveBeenCalled()
    for (const [url] of fetchSpy.mock.calls) {
      expect(String(url)).not.toContain('atomicBatch')
    }
  })
})
