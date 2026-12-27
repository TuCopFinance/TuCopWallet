/**
 * This is a VIEW, which we use as an overlay, when we need
 * to lock the app with a PIN code.
 */
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet'
import React, { useEffect, useRef, useState } from 'react'
import { useAsync } from 'react-async-hook'
import { useTranslation } from 'react-i18next'
import { BackHandler, Platform, StyleSheet, View } from 'react-native'
import RNExitApp from 'react-native-exit-app'
import { SafeAreaView } from 'react-native-safe-area-context'
import { PincodeType } from 'src/account/reducer'
import { pincodeTypeSelector } from 'src/account/selectors'
import { appUnlock } from 'src/app/actions'
import { supportedBiometryTypeSelector } from 'src/app/selectors'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InfoPointRow from 'src/components/InfoPointRow'
import Lock from 'src/icons/auth/Lock'
import { Fingerprint } from 'src/icons/biometry/Fingerprint'
import Warning from 'src/icons/status/Warning'
import Pincode from 'src/pincode/Pincode'
import { getPincodeWithBiometry } from 'src/pincode/authentication'
import { checkPinWithLimit } from 'src/pincode/pinAttempts'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import { navigateToURI } from 'src/utils/linking'
import { settingsPath } from 'src/utils/settingsPath'
import { currentAccountSelector } from 'src/web3/selectors'

const SUPPORT_MAIL = 'mailto:support@tucop.org'

function exitApp() {
  RNExitApp.exitApp()
}

function PincodeLock() {
  const [pin, setPin] = useState('')
  const [errorText, setErrorText] = useState<string | null>(null)
  const [errorSubtext, setErrorSubtext] = useState<string | null>(null)
  const forgotSheetRef = useRef<BottomSheetModalRefType>(null)
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const account = useSelector(currentAccountSelector)
  const pincodeType = useSelector(pincodeTypeSelector)
  const supportedBiometryType = useSelector(supportedBiometryTypeSelector)

  const usesBiometry = pincodeType === PincodeType.PhoneAuth
  const shouldGetPinWithBiometry = supportedBiometryType !== null && usesBiometry

  const onWrongPin = (attemptsLeft: number) => {
    setPin('')
    setErrorText(t('pincodeEnter.wrongV5'))
    setErrorSubtext(
      attemptsLeft <= 2
        ? t('pincodeEnter.attemptsLeft', { count: attemptsLeft })
        : t('pincodeEnter.wrongRetryV5')
    )
  }

  const onCorrectPin = () => {
    dispatch(appUnlock())
  }

  const onCompletePin = async (enteredPin: string, fromBiometry = false) => {
    if (!account) {
      throw new Error('Attempting to unlock pin before account initialized')
    }

    const result = await checkPinWithLimit(enteredPin, account, { ignoreLock: fromBiometry })
    if (result.status === 'correct') {
      onCorrectPin()
    } else if (result.status === 'wrong') {
      onWrongPin(result.attemptsLeft)
    } else {
      setPin('')
      setErrorText(null)
    }
  }

  const onChangePin = (value: string) => {
    setPin(value)
    if (value) {
      setErrorText(null)
    }
  }

  useEffect(() => {
    function hardwareBackPress() {
      exitApp()
      return true
    }
    const backHandler = BackHandler.addEventListener('hardwareBackPress', hardwareBackPress)
    return function cleanup() {
      backHandler.remove()
    }
  }, [])

  // The PIN screen stays behind the OS biometry sheet; cancelling it leaves the PIN input.
  useAsync(async () => {
    if (shouldGetPinWithBiometry) {
      const pin = await getPincodeWithBiometry({
        title: t('pincodeLock.biometryTitleV5'),
        cancel: t('pincodeLock.usePinV5'),
      })
      await onCompletePin(pin, true)
    }
  }, [])

  const openForgotSheet = () => {
    forgotSheetRef.current?.snapToIndex(0)
  }

  const closeForgotSheet = () => {
    forgotSheetRef.current?.close()
  }

  const onPressHelp = () => {
    navigateToURI(SUPPORT_MAIL)
  }

  // The lock is an overlay above the navigator, which draws above the app-wide sheet host on
  // Android, so the sheet gets a host of its own inside the lock.
  return (
    <BottomSheetModalProvider>
      <SafeAreaView style={styles.container}>
        <Pincode
          title={t('confirmPin.title')}
          subtitle={t('pincodeLock.subtitleV5')}
          errorText={errorText}
          errorSubtext={errorText ? errorSubtext : null}
          pin={pin}
          onChangePin={onChangePin}
          onCompletePin={onCompletePin}
          linkLabel={t('pincodeLock.forgotV5')}
          onPressLink={openForgotSheet}
          onClose={Platform.OS === 'android' ? exitApp : undefined}
          honorPinLock
        />
        <BottomSheet
          forwardedRef={forgotSheetRef}
          title={t('forgotPin.title')}
          description={t('forgotPin.body')}
          testId="PincodeLock/ForgotSheet"
        >
          <View style={styles.rows}>
            <InfoPointRow
              icon={<Warning color={Colors.primary} size={20} />}
              title={t('forgotPin.noPhraseTitle')}
              body={t('forgotPin.noPhraseBody')}
              testID="ForgotPin/NoPhrase"
            />
            {usesBiometry && (
              <InfoPointRow
                icon={<Fingerprint />}
                title={t('forgotPin.biometryTitle')}
                body={t('forgotPin.biometryBody', settingsPath(t))}
                testID="ForgotPin/Biometry"
              />
            )}
            <InfoPointRow
              icon={<Lock color={Colors.primary} />}
              title={t('forgotPin.withPhraseTitle')}
              body={t('forgotPin.withPhraseBody')}
              testID="ForgotPin/WithPhrase"
            />
          </View>
          <View style={styles.buttons}>
            <Button
              text={t('help')}
              onPress={onPressHelp}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID="ForgotPin/Help"
            />
            <Button
              text={t('common.gotItV5')}
              onPress={closeForgotSheet}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="ForgotPin/GotIt"
            />
          </View>
        </BottomSheet>
      </SafeAreaView>
    </BottomSheetModalProvider>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  rows: {
    gap: Spacing.Smallest8,
  },
  buttons: {
    gap: Spacing.Smallest8,
    marginTop: Spacing.Thick24,
  },
})

export default PincodeLock
