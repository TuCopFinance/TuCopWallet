import React, { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleProp, ViewStyle } from 'react-native'
import { ClientLimitsContext } from 'src/bridgeramp/limits'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import { resetsAtLabel } from 'src/tucopramp/clientLimits'

export interface DepositPause {
  paused: boolean
  // Local time the pause ends, when the backend gave one.
  until: string | null
}

// The deposit account is hidden while the client's deposit service is paused
// (soft limit reached) or the account itself is no longer active: money sent
// to it would be returned to the payer.
export function useDepositPause(account: { status?: string } | null | undefined): DepositPause {
  const limits = useContext(ClientLimitsContext)
  const until = resetsAtLabel(limits?.services?.deposit?.paused_until)
  return { paused: !!until || account?.status === 'deactivated', until }
}

interface Props {
  pause: DepositPause
  style?: StyleProp<ViewStyle>
  testID: string
}

export default function DepositPausedNotice({ pause, style, testID }: Props) {
  const { t } = useTranslation()
  return (
    <InLineNotification
      variant={NotificationVariant.Warning}
      description={
        pause.until
          ? t('bridgeramp.deposit.pausedUntil', { time: pause.until })
          : t('bridgeramp.deposit.paused')
      }
      style={style}
      testID={testID}
    />
  )
}
