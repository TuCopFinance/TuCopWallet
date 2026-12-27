import networkConfig from 'src/web3/networkConfig'

let atomicBatchUnsupported = false

// How long one swap quote request may take (Oro and Cambiar).
export const SWAP_QUOTE_TIMEOUT_MS = 15_000

export function buildSwapQuoteUrl(params: Record<string, string>, atomicBatch = false): string {
  const query = atomicBatch && !atomicBatchUnsupported ? { ...params, atomicBatch: 'true' } : params
  return `${networkConfig.getSwapQuoteUrl}?${new URLSearchParams(query).toString()}`
}

// atomicBatch lets the backend put its fee transfer into batchCalls, so only
// callers that run batchCalls inside one BatchExecutor.execute may set it.
// A backend without the param answers 400 "unknown param"; retry without it
// and stop sending it.
export async function fetchSwapQuoteAtomic(
  params: Record<string, string>,
  fetcher: (url: string) => Promise<Response>,
  { atomicBatch = false }: { atomicBatch?: boolean } = {}
): Promise<Response> {
  const sentAtomic = atomicBatch && !atomicBatchUnsupported
  const response = await fetcher(buildSwapQuoteUrl(params, atomicBatch))
  if (!sentAtomic || response.status !== 400) return response
  let error: unknown
  try {
    error = (await response.clone().json())?.error
  } catch {
    return response
  }
  if (error !== 'unknown param') return response
  atomicBatchUnsupported = true
  return fetcher(buildSwapQuoteUrl(params))
}

export const __TESTING__ = {
  reset() {
    atomicBatchUnsupported = false
  },
}
