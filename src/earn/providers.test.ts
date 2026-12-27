import { investmentProvider, providerNameForApp } from 'src/earn/providers'

describe('investment providers', () => {
  it('names Neeru Finance for both Neeru app ids, with its terms and risks', () => {
    for (const appId of ['neeru-vaults', 'neeru']) {
      expect(providerNameForApp(appId)).toBe('Neeru Finance')
      expect(investmentProvider({ appId, appName: 'Inversión' })).toEqual({
        name: 'Neeru Finance',
        termsUrl: 'https://neerufinance.xyz/terms',
        risksUrl: 'https://neerufinance.xyz/risks',
      })
    }
  })

  it('falls back to the app name from the data for other providers', () => {
    expect(providerNameForApp('allbridge')).toBeNull()
    expect(investmentProvider({ appId: 'allbridge', appName: 'Allbridge' })).toEqual({
      name: 'Allbridge',
      termsUrl: null,
      risksUrl: null,
    })
    expect(investmentProvider({ appId: 'x', appName: '' })).toBeNull()
  })
})
