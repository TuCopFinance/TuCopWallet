import { scrubString, scrubUrl } from 'src/sentry/piiScrub'
import {
  buildSentryRelease,
  isGeoblockNoise,
  isNoiseBreadcrumb,
  isOfflineNetworkNoise,
  normalizeSentryEnvironment,
} from 'src/sentry/sentryOptions'

describe('normalizeSentryEnvironment', () => {
  it('only ever returns production or development', () => {
    expect(normalizeSentryEnvironment('development')).toBe('development')
    expect(normalizeSentryEnvironment(' Development ')).toBe('development')
    expect(normalizeSentryEnvironment('production')).toBe('production')
    expect(normalizeSentryEnvironment('org.tucop')).toBe('production')
    expect(normalizeSentryEnvironment(undefined)).toBe('production')
  })
})

describe('buildSentryRelease', () => {
  it('matches the native SDK / upload naming in production', () => {
    expect(buildSentryRelease('org.tucop', '1.118.13', '263', 'production')).toEqual({
      release: 'org.tucop@1.118.13+263',
      dist: '263',
    })
  })

  it('gives dev builds their own release and dist', () => {
    expect(buildSentryRelease('org.tucop', '1.118.13', '263', 'development')).toEqual({
      release: 'org.tucop@1.118.13+263-development',
      dist: '263-development',
    })
  })
})

const exceptionEvent = (value: string, extra: Record<string, unknown> = {}) => ({
  exception: { values: [{ type: 'Error', value }] },
  ...extra,
})

describe('isOfflineNetworkNoise', () => {
  const offline = { contexts: { connectivity: { isConnected: false } } }

  it('drops network failures captured while offline', () => {
    expect(isOfflineNetworkNoise(exceptionEvent('Network request failed', offline))).toBe(true)
    expect(
      isOfflineNetworkNoise(
        exceptionEvent('anything', { ...offline, tags: { errorCode: 'timeout' } })
      )
    ).toBe(true)
    expect(
      isOfflineNetworkNoise(
        exceptionEvent('HTTP request failed', {
          contexts: { connectivity: { isConnected: true, isInternetReachable: false } },
        })
      )
    ).toBe(true)
  })

  it('keeps network failures while online and real errors while offline', () => {
    expect(
      isOfflineNetworkNoise(
        exceptionEvent('Network request failed', {
          contexts: { connectivity: { isConnected: true, isInternetReachable: null } },
        })
      )
    ).toBe(false)
    expect(isOfflineNetworkNoise(exceptionEvent('Execution reverted', offline))).toBe(false)
    expect(isOfflineNetworkNoise(exceptionEvent('Network request failed'))).toBe(false)
  })
})

describe('isGeoblockNoise', () => {
  it('drops 403s from the balance and cash-in providers', () => {
    expect(
      isGeoblockNoise(exceptionEvent('Fetch failed with status 403', { tags: { feature: 'cico' } }))
    ).toBe(true)
    expect(
      isGeoblockNoise(
        exceptionEvent('Failed to fetch token balances: 403 Forbidden', {
          tags: { feature: 'home' },
        })
      )
    ).toBe(true)
  })

  it('keeps 403s from other features and other statuses', () => {
    expect(
      isGeoblockNoise(exceptionEvent('Request failed 403', { tags: { feature: 'tucopramp' } }))
    ).toBe(false)
    expect(
      isGeoblockNoise(exceptionEvent('Fetch failed with status 500', { tags: { feature: 'cico' } }))
    ).toBe(false)
  })
})

describe('isNoiseBreadcrumb', () => {
  it('drops debug console breadcrumbs only', () => {
    expect(isNoiseBreadcrumb({ category: 'console', level: 'debug' })).toBe(true)
    expect(isNoiseBreadcrumb({ category: 'console', level: 'warning' })).toBe(false)
    expect(isNoiseBreadcrumb({ category: 'rpc.call', level: 'debug' })).toBe(false)
  })

  it('drops every console breadcrumb from the wallet import saga', () => {
    expect(
      isNoiseBreadcrumb({
        category: 'console',
        level: 'error',
        message: 'import/saga@importPhraseCheckSaga :: Error checking backup phrase: Error',
      })
    ).toBe(true)
    expect(
      isNoiseBreadcrumb({
        category: 'console',
        level: 'error',
        message: 'Logger captured error: [object Object]',
        data: {
          arguments: [
            'Logger captured error:',
            { tag: 'import/saga@importPhraseCommitSaga', errorMsg: 'invalid word: apple' },
          ],
        },
      })
    ).toBe(true)
    expect(
      isNoiseBreadcrumb({ category: 'console', level: 'error', message: 'send/saga :: failed' })
    ).toBe(false)
  })
})

describe('scrubbing of URLs and raw transactions', () => {
  it('drops query strings but keeps host and path', () => {
    expect(scrubUrl('https://backend.tucop.xyz/hooks-api/getPositions?address=abc&x=1')).toBe(
      'https://backend.tucop.xyz/hooks-api/getPositions?[query]'
    )
    expect(scrubUrl('https://forno.celo.org/')).toBe('https://forno.celo.org/')
  })

  it('hides the path of hosted RPC providers and key-like path segments', () => {
    expect(scrubUrl('https://eth-mainnet.g.alchemy.com/v2/abcdefghijklmnop1234567890')).toBe(
      'https://eth-mainnet.g.alchemy.com/[rpc]'
    )
    expect(scrubUrl('https://rpc.example.org/key/AbCdEfGhIjKlMnOpQrStUvWxYz12')).toBe(
      'https://rpc.example.org/key/[id]'
    )
  })

  it('strips credentials from URLs', () => {
    expect(scrubUrl('https://user:pass@example.com/a')).toBe('https://example.com/a')
  })

  it('scrubs URLs embedded in error messages', () => {
    const msg =
      'HTTP request failed.\nURL: https://celo-mainnet.infura.io/v3/0123456789abcdef0123456789abcdef\nStatus: 502'
    const out = scrubString(msg)
    expect(out).toContain('https://celo-mainnet.infura.io/[rpc]')
    expect(out).not.toContain('0123456789abcdef0123456789abcdef')
  })

  it('replaces long hex blobs (signed raw transactions, calldata)', () => {
    const raw = `0x02f8${'a1'.repeat(150)}`
    const out = scrubString(`eth_sendRawTransaction params: ["${raw}"]`)
    expect(out).not.toContain(raw)
    expect(out).toContain(`<hex:${raw.length - 2}>`)
  })

  it('leaves short selectors and normal hashes to the existing rules', () => {
    expect(scrubString('selector 0x3593564c')).toBe('selector 0x3593564c')
    const hash = `0x${'d2'.repeat(32)}`
    expect(scrubString(hash)).toBe(`${hash.slice(0, 6)}...${hash.slice(-4)}`)
  })
})
