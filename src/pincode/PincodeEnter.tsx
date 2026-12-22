/**
 * This is a react navigation SCREEN to which we navigate,
 * when we need to fetch a PIN from a user.
 */
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { AuthenticationEvents } from 'src/analytics/Events'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { checkPinWithLimit } from 'src/pincode/pinAttempts'
import Pincode from 'src/pincode/Pincode'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { currentAccountSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.PincodeEnter>

export const PincodeEnter = ({ route }: Props) => {
  const { t } = useTranslation()
  const [pin, setPin] = useState('')
  const [errorText, setErrorText] = useState<string | null>(null)
  const [errorSubtext, setErrorSubtext] = useState<string | null>(null)
  const [pinIsCorrect, setPinIsCorrect] = useState(false)
  const currentAccount = useSelector(currentAccountSelector)

  useEffect(() => {
    AppAnalytics.track(AuthenticationEvents.get_pincode_with_input_start)
    return () => {
      const onCancel = route.params.onCancel
      if (onCancel && !pinIsCorrect) {
        onCancel()
      }
    }
  }, [])

  const onChangePin = (pin: string) => {
    setPin(pin)
    setErrorText(null)
  }

  const onCorrectPin = (pin: string) => {
    setPinIsCorrect(true)
    const onSuccess = route.params.onSuccess
    if (onSuccess) {
      AppAnalytics.track(AuthenticationEvents.get_pincode_with_input_complete)
      onSuccess(pin)
    }
  }

  const onWrongPin = (attemptsLeft: number) => {
    setPin('')
    setErrorText(t('pincodeEnter.wrongV5'))
    setErrorSubtext(
      attemptsLeft <= 2
        ? t('pincodeEnter.attemptsLeft', { count: attemptsLeft })
        : t('pincodeEnter.wrongRetryV5')
    )
    AppAnalytics.track(AuthenticationEvents.get_pincode_with_input_error)
  }

  const account = currentAccount ?? route.params.account
  const verifies = !!(route.params.withVerification && account)

  const onPressConfirm = async () => {
    if (verifies && account) {
      const result = await checkPinWithLimit(pin, account)
      if (result.status === 'correct') {
        onCorrectPin(pin)
      } else if (result.status === 'wrong') {
        onWrongPin(result.attemptsLeft)
      } else {
        setPin('')
        setErrorText(null)
        AppAnalytics.track(AuthenticationEvents.get_pincode_with_input_error)
      }
    } else {
      onCorrectPin(pin)
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <Pincode
        title={route.params.title ?? t('confirmPin.title')}
        subtitle={route.params.subtitle}
        errorText={errorText}
        errorSubtext={errorText ? errorSubtext : null}
        errorContext={{ screen: 'PincodeEnter', action: 'confirmPin' }}
        pin={pin}
        onChangePin={onChangePin}
        onCompletePin={onPressConfirm}
        // Leaving the screen runs onCancel in the unmount effect above.
        onClose={navigateBack}
        honorPinLock={verifies}
      />
    </SafeAreaView>
  )
}

PincodeEnter.navigationOptions = () => ({
  headerShown: false,
  gestureEnabled: false,
})

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'space-between',
    backgroundColor: Colors.white,
  },
})

export default PincodeEnter
