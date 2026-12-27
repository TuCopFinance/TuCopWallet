/**
 * This is a VIEW. We use it everwhere we need to show PIN pad
 * with an input, e.g. get/ensure/set pincode.
 */
import { TFunction } from 'i18next'
import React, { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Keyboard, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { ScrollView } from 'react-native-gesture-handler'
import { showErrorMessage } from 'src/components/ErrorMessage'
import { ErrorContext } from 'src/components/ErrorMessage/types'
import NumberKeypad from 'src/components/NumberKeypad'
import Touchable from 'src/components/Touchable'
import Times from 'src/icons/navigation/Times'
import BackChevron from 'src/icons/navigation/BackChevron'
import { PIN_LENGTH } from 'src/pincode/authentication'
import PincodeDisplay from 'src/pincode/PincodeDisplay'
import { usePinLockRemainingMs } from 'src/pincode/pinAttempts'
import Colors from 'src/styles/colors'
import { Inter, typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import CenteredLogo from './centered-logo.svg'
import Title from './title.svg'

interface Props {
  title?: string | null // shown as H1
  subtitle?: string | null // shown as regular text
  errorText?: string | null
  // Second line of the error, in the same slot as the subtitle.
  errorSubtext?: string | null
  errorContext?: Partial<Pick<ErrorContext, 'screen' | 'action'>>
  maxLength?: number
  pin: string
  onChangePin: (pin: string) => void
  onCompletePin: (pin: string) => void
  linkLabel?: string | null
  onPressLink?: () => void
  onClose?: () => void
  // Back arrow on the left of the top row (multi-step flows).
  onBack?: () => void
  // Rendered under the top row, above the logo (for example a step marker).
  header?: React.ReactNode
  // The pad checks the wallet PIN: while the wrong-PIN wait runs it shows the countdown and
  // ignores digits.
  honorPinLock?: boolean
}

// Below this window height (iPhone SE and smaller) the full layout pushes the keypad's last
// row off screen, so the spacing tightens and the second "PIN" heading goes.
const SHORT_SCREEN_HEIGHT = 700

export function formatPinLockTime(t: TFunction, ms: number) {
  const seconds = Math.ceil(ms / 1000)
  if (seconds < 60) {
    return t('pinLock.seconds', { count: seconds })
  }
  return t('pinLock.minutes', { count: Math.ceil(seconds / 60) })
}

function Pincode({
  title,
  subtitle,
  errorText,
  errorSubtext,
  errorContext,
  maxLength = PIN_LENGTH,
  pin,
  onChangePin,
  onCompletePin,
  linkLabel,
  onPressLink,
  onClose,
  onBack,
  header,
  honorPinLock = false,
}: Props) {
  const { t } = useTranslation()
  const short = useWindowDimensions().height < SHORT_SCREEN_HEIGHT
  const lockMs = usePinLockRemainingMs(honorPinLock)
  const locked = lockMs > 0
  const shownErrorText = locked
    ? t('pinLock.wait', { time: formatPinLockTime(t, lockMs) })
    : errorText
  const shownErrorSubtext = locked ? t('pinLock.safe') : errorSubtext

  // Fast taps can arrive before the parent re-renders with the new pin; reading the
  // prop would build every tap on the same stale value and drop digits.
  const pinRef = useRef(pin)
  pinRef.current = pin

  const onDigitPress = (digit: number) => {
    const current = pinRef.current
    if (locked || current.length >= maxLength) {
      return
    }

    const newPin = current + digit
    pinRef.current = newPin
    onChangePin(newPin)
  }

  const onBackspacePress = () => {
    const newPin = pinRef.current.substring(0, pinRef.current.length - 1)
    pinRef.current = newPin
    onChangePin(newPin)
  }

  useEffect(() => {
    // Wait for next frame so we the user can see the last digit
    // displayed before acting on it
    if (pin.length === maxLength) {
      requestAnimationFrame(() => onCompletePin(pin))
    }
  }, [pin])

  useEffect(() => {
    Keyboard.dismiss()
  }, [])

  return (
    <View style={styles.container}>
      {(onClose || onBack) && (
        <View style={[styles.closeRow, onBack && onClose && styles.closeRowSplit]}>
          {onBack && (
            <Touchable
              onPress={onBack}
              style={styles.closeButton}
              borderRadius={22}
              accessibilityLabel={t('goBack') ?? undefined}
              testID="Pincode/Back"
            >
              <BackChevron />
            </Touchable>
          )}
          {onClose && (
            <Touchable
              onPress={onClose}
              style={styles.closeButton}
              borderRadius={22}
              accessibilityLabel={t('close') ?? undefined}
              testID="Pincode/Close"
            >
              <Times />
            </Touchable>
          )}
        </View>
      )}
      {header ? <View style={styles.header}>{header}</View> : null}
      <CenteredLogo style={[styles.logo, short && styles.logoShort]} />
      <ScrollView contentContainerStyle={styles.scrollContainer}>
        {!short && <Title style={styles.logo} />}
        {title ? <Text style={styles.title}>{title}</Text> : null}
        <View style={styles.messageSlot}>
          {shownErrorText ? (
            <View style={styles.errorRow}>
              <View>
                <Text
                  style={styles.error}
                  testID={locked ? 'Pincode/Locked' : 'Pincode/Error'}
                  accessibilityLiveRegion="polite"
                >
                  {shownErrorText}
                </Text>
                {shownErrorSubtext ? <Text style={styles.error}>{shownErrorSubtext}</Text> : null}
              </View>
              {errorContext && !locked && (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() =>
                    showErrorMessage({
                      error: new Error(shownErrorText),
                      context: errorContext,
                      variant: 'sheet',
                    })
                  }
                >
                  <Text style={styles.infoIcon}>i</Text>
                </Pressable>
              )}
            </View>
          ) : subtitle ? (
            <Text style={styles.subtitle}>{subtitle}</Text>
          ) : null}
        </View>
        <View style={[styles.pincodeContainer, short && styles.pincodeContainerShort]}>
          <PincodeDisplay pin={pin} maxLength={maxLength} />
        </View>
        <View style={styles.spacer} />
        <NumberKeypad onDigitPress={onDigitPress} onBackspacePress={onBackspacePress} />
        {linkLabel && onPressLink ? (
          <Touchable onPress={onPressLink} style={styles.link} testID="Pincode/Link">
            <Text style={styles.linkText}>{linkLabel}</Text>
          </Touchable>
        ) : onPressLink ? (
          // Same height as the link, so the keypad does not jump between
          // steps of one flow when only some steps show the link.
          <View style={styles.link} testID="Pincode/LinkSpace" />
        ) : null}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  closeRow: {
    flexDirection: 'row',
    paddingHorizontal: Spacing.Smallest8,
  },
  closeRowSplit: {
    justifyContent: 'space-between',
  },
  header: {
    paddingHorizontal: Spacing.Regular16,
    paddingBottom: Spacing.Regular16,
  },
  closeButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spacer: {
    flex: 1,
  },
  messageSlot: {
    minHeight: 40,
    justifyContent: 'center',
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  error: {
    ...typeScale.bodySmall,
    color: Colors.errorDark,
    textAlign: 'center',
  },
  infoIcon: {
    ...typeScale.bodyXXSmall,
    fontFamily: Inter.Bold,
    color: Colors.white,
    backgroundColor: Colors.errorDark,
    borderRadius: 10,
    width: 18,
    height: 18,
    textAlign: 'center',
    lineHeight: 18,
  },
  logo: {
    marginBottom: Spacing.Large32,
    alignSelf: 'center',
  },
  logoShort: {
    marginBottom: Spacing.Regular16,
  },
  pincodeContainerShort: {
    marginVertical: Spacing.Thick24,
  },
  pincodeContainer: {
    marginVertical: Spacing.XLarge48,
    paddingHorizontal: '15%',
    alignItems: 'center',
  },
  subtitle: {
    ...typeScale.bodySmall,
    textAlign: 'center',
    color: Colors.gray4,
  },
  title: {
    ...typeScale.titleSmall,
    textAlign: 'center',
    marginBottom: Spacing.Smallest8,
    color: Colors.black,
  },
  link: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.Smallest8,
  },
  linkText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  scrollContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    marginHorizontal: Spacing.Regular16,
  },
})

export default Pincode
