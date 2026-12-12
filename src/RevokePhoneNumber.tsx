import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { defaultCountryCodeSelector, e164NumberSelector } from 'src/account/selectors'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SettingsEvents } from 'src/analytics/Events'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { NotificationVariant } from 'src/components/InLineNotification'
import PhoneNumberWithFlag from 'src/components/PhoneNumberWithFlag'
import Toast from 'src/components/Toast'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { showToast } from 'src/components/showToast'
import { useRevokeCurrentPhoneNumber } from 'src/verify/hooks'
import { isPhoneVerificationEnabled } from 'src/verify/phoneVerificationEnabled'

interface Props {
  forwardedRef: React.RefObject<BottomSheetModalRefType>
}

const TOAST_DISMISS_TIMEOUT_MS = 5_000

export const RevokePhoneNumber = ({ forwardedRef }: Props) => {
  const { t } = useTranslation()
  const revokeNumberAsync = useRevokeCurrentPhoneNumber()

  const [showRevokeSuccess, setShowRevokeSuccess] = useState(false)

  const e164PhoneNumber = useSelector(e164NumberSelector)
  const defaultCountryCode = useSelector(defaultCountryCodeSelector)

  useEffect(() => {
    if (revokeNumberAsync.status === 'success') {
      forwardedRef.current?.close()
      setShowRevokeSuccess(true)
    } else if (revokeNumberAsync.status === 'error') {
      forwardedRef.current?.close()
      showToast({
        message: t('revokePhoneNumber.revokeError') ?? 'Could not unlink phone number',
        variant: NotificationVariant.Error,
      })
    }

    const timeout = setTimeout(() => setShowRevokeSuccess(false), TOAST_DISMISS_TIMEOUT_MS)
    return () => {
      clearTimeout(timeout)
    }
  }, [revokeNumberAsync.status])

  const handleNavigateToVerifiedNumber = () => {
    navigate(Screens.VerificationStartScreen, { hasOnboarded: true })
  }

  const handleRevokePhoneNumber = async () => {
    AppAnalytics.track(SettingsEvents.settings_revoke_phone_number_confirm)
    try {
      await revokeNumberAsync.execute()
    } catch (error) {
      // the error handler for revokeNumberAsync handles the error but it is
      // incorrectly propagated
      // https://github.com/slorber/react-async-hook/issues/85
    }
  }

  return (
    <>
      <BottomSheet
        forwardedRef={forwardedRef}
        title={t('revokePhoneNumber.bottomSheetTitle')}
        testId="RevokePhoneNumberBottomSheet"
      >
        {!!e164PhoneNumber && (
          <View style={styles.phoneNumber}>
            <PhoneNumberWithFlag
              e164PhoneNumber={e164PhoneNumber}
              defaultCountryCode={defaultCountryCode ?? undefined}
            />
          </View>
        )}
        <Text style={styles.warningText}>{t('revokePhoneNumber.description')}</Text>
        <Button
          text={t('revokePhoneNumber.confirmButton')}
          onPress={handleRevokePhoneNumber}
          size={BtnSizes.FULL}
          type={BtnTypes.PRIMARY}
          showLoading={revokeNumberAsync.loading}
          testID="RevokePhoneNumberBottomSheet/PrimaryAction"
        />
      </BottomSheet>
      {isPhoneVerificationEnabled() ? (
        <Toast
          showToast={showRevokeSuccess}
          variant={NotificationVariant.Info}
          hideIcon
          description={t('revokePhoneNumber.revokeSuccess')}
          ctaLabel={t('revokePhoneNumber.addNewNumberButton')}
          onPressCta={handleNavigateToVerifiedNumber}
        />
      ) : (
        <Toast
          showToast={showRevokeSuccess}
          variant={NotificationVariant.Info}
          hideIcon
          description={t('revokePhoneNumber.revokeSuccess')}
          swipeable
          onDismiss={() => setShowRevokeSuccess(false)}
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  warningText: {
    ...typeScale.bodySmall,
    paddingTop: Spacing.Smallest8,
    paddingBottom: Spacing.XLarge48,
    flex: 1,
    flexWrap: 'wrap',
  },
  phoneNumber: {
    paddingTop: Spacing.Smallest8,
  },
})

export default RevokePhoneNumber
