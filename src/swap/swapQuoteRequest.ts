import networkConfig from 'src/web3/networkConfig'

let atomicBatchUnsupported = false

export function buildSwapQuoteUrl(params: Record<string, string>): string {
  const query = atomicBatchUnsupported ? params : { ...params, atomicBatch: 'true' }
  return `${networkConfig.getSwapQuoteUrl}?${new URLSearchParams(query).toString()}`
}

// Every wallet path runs batchCalls inside one BatchExecutor.execute, so a fee
// transfer and its swap always land together. A backend without the param
// answers 400 "unknown param"; retry without it and stop sending it.
export async function fetchSwapQuoteAtomic(
  params: Record<string, string>,
  fetcher: (url: string) => Promise<Response>
): Promise<Response> {
  const sentAtomic = !atomicBatchUnsupported
  const response = await fetcher(buildSwapQuoteUrl(params))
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
