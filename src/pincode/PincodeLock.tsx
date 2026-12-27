/**
 * This is a VIEW, which we use as an overlay, when we need
 * to lock the app with a PIN code.
 */
import React, { useEffect, useState } from 'react'
import { useAsync } from 'react-async-hook'
import { useTranslation } from 'react-i18next'
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import RNExitApp from 'react-native-exit-app'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { PincodeType } from 'src/account/reducer'
import { pincodeTypeSelector } from 'src/account/selectors'
import { appUnlock } from 'src/app/actions'
import { supportedBiometryTypeSelector } from 'src/app/selectors'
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
import { typeScale } from 'src/styles/fonts'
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
  const [forgotOpen, setForgotOpen] = useState(false)
  const insets = useSafeAreaInsets()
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

  // Added after the lock's own listener, so it runs first while the help is open.
  useEffect(() => {
    if (!forgotOpen) {
      return
    }
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      setForgotOpen(false)
      return true
    })
    return () => backHandler.remove()
  }, [forgotOpen])

  const openForgotSheet = () => {
    setForgotOpen(true)
  }

  const closeForgotSheet = () => {
    setForgotOpen(false)
  }

  const onPressHelp = () => {
    navigateToURI(SUPPORT_MAIL)
  }

  // The forgot PIN help is drawn inside the lock, not as a bottom sheet: the lock is an overlay
  // above the navigator that unmounts on unlock, and a sheet portal tied to it outlived it.
  return (
    <SafeAreaView style={styles.container}>
      <View
        style={styles.pin}
        importantForAccessibility={forgotOpen ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={forgotOpen}
      >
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
      </View>
      {forgotOpen && (
        <View style={StyleSheet.absoluteFill}>
          <Pressable
            style={styles.backdrop}
            onPress={closeForgotSheet}
            accessibilityLabel={t('close') ?? undefined}
            testID="PincodeLock/ForgotBackdrop"
          />
          <View style={styles.panel} accessibilityViewIsModal testID="PincodeLock/ForgotSheet">
            <View style={styles.handle} />
            <ScrollView
              contentContainerStyle={[
                styles.panelContent,
                { paddingBottom: Math.max(insets.bottom, Spacing.Thick24) },
              ]}
            >
              <Text style={styles.title}>{t('forgotPin.title')}</Text>
              <Text style={styles.description}>{t('forgotPin.body')}</Text>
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
            </ScrollView>
          </View>
        </View>
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  pin: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '90%',
    backgroundColor: Colors.white,
    borderTopLeftRadius: 15,
    borderTopRightRadius: 15,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    marginTop: 10,
    backgroundColor: Colors.gray2,
  },
  panelContent: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Thick24,
  },
  title: {
    ...typeScale.titleSmall,
    paddingBottom: Spacing.Small12,
  },
  description: {
    ...typeScale.bodySmall,
    marginBottom: Spacing.Smallest8,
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
