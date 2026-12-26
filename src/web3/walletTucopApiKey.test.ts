import { FetchMock } from 'jest-fetch-mock/types'
import { resolveId } from 'src/recipients/resolve-id'
import { ToggleableOnboardingFeatures } from 'src/onboarding/types'
import networkConfig from 'src/web3/networkConfig'
import { walletTucopApiKeyHeader } from 'src/web3/walletTucopApiKey'

const mockFetch = fetch as FetchMock

describe('walletTucopApiKeyHeader', () => {
  const original = networkConfig.walletTucopApiKey

  afterEach(() => {
    networkConfig.walletTucopApiKey = original
  })

  it('is empty by default, so no header is sent', () => {
    expect(original).toBe('')
    expect(walletTucopApiKeyHeader()).toEqual({})
  })

  it('sends the key only when one is configured', () => {
    networkConfig.walletTucopApiKey = 'test-key'
    expect(walletTucopApiKeyHeader()).toEqual({ 'x-api-key': 'test-key' })
  })
})

describe('resolveId', () => {
  beforeEach(() => {
    mockFetch.resetMocks()
  })

  it('makes no request for an empty query', async () => {
    expect(await resolveId('')).toBeNull()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('sends no x-api-key header when no key is configured', async () => {
    mockFetch.mockResponseOnce(JSON.stringify({ results: { wallet_address: '0x1' } }))
    await resolveId('+573001234567')
    const init = mockFetch.mock.calls[0][1] as RequestInit
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
  })
})

describe('phone gates in the mainnet build', () => {
  const mainnetFeatures = require('fs')
    .readFileSync(require('path').join(__dirname, '../../.env.mainnet'), 'utf8')
    .match(/^ONBOARDING_FEATURES_ENABLED=(.*)$/m)[1]
    .split(',')

  it('keeps phone verification and keyless backup off', () => {
    expect(mainnetFeatures).not.toContain(ToggleableOnboardingFeatures.PhoneVerification)
    expect(mainnetFeatures).not.toContain(ToggleableOnboardingFeatures.CloudBackup)
  })
})
