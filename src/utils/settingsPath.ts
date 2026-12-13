import { TFunction } from 'i18next'

// Help copy that sends the user to a settings screen reads the labels from the same keys the
// menus render (SettingsMenu: settings, SecuritySubmenu: securityPrivacy, accountKey), so the
// path in the copy follows any rename of those menu entries.
export function settingsPath(t: TFunction) {
  return {
    settings: t('settings'),
    security: t('securityPrivacy'),
    recovery: t('accountKey'),
  }
}
