import {
  isDeviceOffline,
  isOfflineNoise,
  isTransientNetworkError,
  resetConnectivityForTests,
  setLastConnectivity,
} from 'src/sentry/offline'

const networkError = new TypeError('Network request failed')
const serverError = new Error('HTTP 503 Service Unavailable')

beforeEach(() => {
  resetConnectivityForTests()
})

describe('offline', () => {
  it('assumes online until NetInfo has answered', () => {
    expect(isDeviceOffline()).toBe(false)
    expect(isOfflineNoise(networkError)).toBe(false)
  })

  it('treats no connection or an unreachable internet as offline', () => {
    setLastConnectivity({ isConnected: false, isInternetReachable: null })
    expect(isDeviceOffline()).toBe(true)

    setLastConnectivity({ isConnected: true, isInternetReachable: false })
    expect(isDeviceOffline()).toBe(true)

    setLastConnectivity({ isConnected: true, isInternetReachable: null })
    expect(isDeviceOffline()).toBe(false)
  })

  it('only silences network failures and timeouts while offline', () => {
    setLastConnectivity({ isConnected: false, isInternetReachable: false })
    const abort = new Error('Aborted')
    abort.name = 'AbortError'

    expect(isOfflineNoise(networkError)).toBe(true)
    expect(isOfflineNoise(abort)).toBe(true)
    expect(isOfflineNoise(serverError)).toBe(false)
  })

  it('classifies transient network errors', () => {
    expect(isTransientNetworkError(networkError)).toBe(true)
    expect(isTransientNetworkError(serverError)).toBe(false)
  })
})
