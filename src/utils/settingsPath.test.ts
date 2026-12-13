import { TFunction } from 'i18next'
import { settingsPath } from 'src/utils/settingsPath'

const locales = {
  'es-419': require('../../locales/es-419/translation.json'),
  base: require('../../locales/base/translation.json'),
}

describe('settingsPath', () => {
  it('reads the labels the settings menus render', () => {
    const t = ((key: string) => key) as unknown as TFunction
    expect(settingsPath(t)).toEqual({
      settings: 'settings',
      security: 'securityPrivacy',
      recovery: 'accountKey',
    })
  })

  it.each(Object.entries(locales))('%s: help copy uses the menu labels, not fixed text', (_, l) => {
    for (const key of ['settings', 'securityPrivacy', 'accountKey']) {
      expect(typeof l[key]).toBe('string')
    }
    expect(l.enableBiometry.v5.errorBody).toContain('{{settings}} > {{security}}')
    expect(l.forgotPin.biometryBody).toContain('{{settings}} > {{security}} > {{recovery}}')
  })
})
