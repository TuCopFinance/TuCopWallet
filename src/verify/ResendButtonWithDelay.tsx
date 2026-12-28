import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import TextButton from 'src/components/TextButton'
import colors from 'src/styles/colors'

const RESEND_DELAY_TIME = 30 * 1000 // recommended timeout for Twilio in milliseconds

interface Props {
  onPress(): void
  delayMs?: number
  // Texts for another flow; the phone verification ones by default.
  label?: string
  waitingLabel?: (secondsRemaining: number) => string
  // Off for a reason of the caller's own, besides the delay.
  disabled?: boolean
  testID?: string
}

function ResendButtonWithDelay({
  onPress,
  delayMs = RESEND_DELAY_TIME,
  label,
  waitingLabel,
  disabled: disabledByCaller = false,
  testID = 'PhoneVerificationResendSmsBtn',
}: Props) {
  const { t } = useTranslation()
  // Used for re-rendering, actual value unused
  const [, setTimer] = useState(0)

  const startTime = useRef(Date.now())
  const endTime = useMemo(() => startTime.current + delayMs, [startTime.current, delayMs])
  const secondsRemaining = Math.ceil((endTime - Date.now()) / 1000)

  const handleOnPress = () => {
    startTime.current = Date.now()
    onPress()
  }

  useEffect(() => {
    if (secondsRemaining < 0) {
      return
    }

    const interval = setInterval(() => {
      setTimer((timer) => timer + 1)
    }, 1000)

    return () => clearInterval(interval)
  }, [secondsRemaining < 0])

  const waiting = secondsRemaining > 0
  const disabled = waiting || disabledByCaller
  return (
    <TextButton
      testID={testID}
      disabled={disabled}
      style={{
        color: disabled ? colors.gray2 : colors.gray4,
        fontVariant: ['tabular-nums'],
      }}
      onPress={handleOnPress}
    >
      {waiting
        ? (waitingLabel?.(secondsRemaining) ??
          t('phoneVerificationInput.resendButtonNotYetAvailable', { secondsRemaining }))
        : (label ?? t('phoneVerificationInput.resendButton'))}
    </TextButton>
  )
}

export default ResendButtonWithDelay
