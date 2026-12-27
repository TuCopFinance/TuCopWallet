import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleProp, ViewStyle } from 'react-native'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import { useIdentityLimitLock } from 'src/tucopramp/identityLimit'

// Says why a ramp write button is disabled while the identity_rate_limited
// wait lasts. `hidden` when the screen already shows that refusal.
export default function IdentityLimitNotice({
  hidden = false,
  style,
  testID = 'identity-limit-notice',
}: {
  hidden?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
}) {
  const { t } = useTranslation()
  const locked = useIdentityLimitLock()
  if (!locked || hidden) return null
  return (
    <InLineNotification
      variant={NotificationVariant.Warning}
      description={t('rampCommon.serviceErrors.identityLimited')}
      style={style}
      testID={testID}
    />
  )
}
