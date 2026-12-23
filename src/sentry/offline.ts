import { classifyHttpError } from 'src/sentry/classifyHttpError'

// Last connectivity NetInfo reported, fed by the Sentry global context
// installer. null until the first NetInfo answer.
let lastConnectivity: { isConnected: boolean; isInternetReachable: boolean | null } | null = null

export function setLastConnectivity(state: {
  isConnected: boolean
  isInternetReachable: boolean | null
}) {
  lastConnectivity = state
}

export function isDeviceOffline(): boolean {
  if (!lastConnectivity) return false
  return !lastConnectivity.isConnected || lastConnectivity.isInternetReachable === false
}

export function isTransientNetworkError(error: unknown): boolean {
  const kind = classifyHttpError(error)
  return kind === 'network_error' || kind === 'timeout'
}

// A fetch that failed only because the phone has no connection is not a
// fault of ours or of the provider; reporting it floods Sentry with one event
// per poll per offline user.
export function isOfflineNoise(error: unknown): boolean {
  return isTransientNetworkError(error) && isDeviceOffline()
}

export function resetConnectivityForTests() {
  lastConnectivity = null
}
