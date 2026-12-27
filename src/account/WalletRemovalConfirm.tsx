import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ClearStoredAccountStep, clearStoredAccount } from 'src/account/actions'
import { walletRemovalStatus } from 'src/account/walletRemovalStatus'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SettingsEvents } from 'src/analytics/Events'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import KeyboardAwareScrollView from 'src/components/KeyboardAwareScrollView'
import KeyboardSpacer from 'src/components/KeyboardSpacer'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextInput from 'src/components/TextInput'
import { emptyHeader } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { restartApp } from 'src/utils/AppRestart'
import Logger from 'src/utils/Logger'
import useBackHandler from 'src/utils/useBackHandler'
import { walletAddressSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.WalletRemovalConfirm>

type RemovalState =
  | { kind: 'confirm' }
  | { kind: 'removing' }
  | { kind: 'done' }
  | { kind: 'failed'; step: ClearStoredAccountStep }

const MIN_CHARS_FOR_ERROR = 4
const TAG = 'account/WalletRemovalConfirm'

/** Step 4 of 4: type the confirm word, then remove the wallet from this phone. */
function WalletRemovalConfirm({ navigation }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  // Read once: CLEAR_STORED_ACCOUNT resets redux, so the address is gone after the first try.
  const currentAccount = useSelector(walletAddressSelector)
  const [account] = useState(currentAccount ?? '')
  const [state, setState] = useState<RemovalState>({ kind: 'confirm' })
  const [typed, setTyped] = useState('')
  const [blurred, setBlurred] = useState(false)
  // Once CLEAR_STORED_ACCOUNT is dispatched redux is empty, so leaving must restart the app.
  const dispatchedRef = useRef(false)

  const confirmWord = t('walletRemoval.confirm.word')
  const normalized = typed.trim().toLocaleUpperCase()
  const matches = normalized === confirmWord.toLocaleUpperCase()
  const showWrong =
    !matches && typed.trim().length > 0 && (blurred || typed.trim().length >= MIN_CHARS_FOR_ERROR)
  const locked = state.kind !== 'confirm'

  useEffect(
    () =>
      walletRemovalStatus.subscribe((result) => {
        if (result.status === 'succeeded') {
          setState({ kind: 'done' })
        } else {
          setState({ kind: 'failed', step: result.step })
        }
      }),
    []
  )

  useLayoutEffect(() => {
    navigation.setOptions({
      gestureEnabled: !locked,
      headerLeft: () => (state.kind === 'confirm' ? <BackButton /> : null),
    })
  }, [navigation, locked, state.kind])

  const leaveAfterFailure = () => {
    if (dispatchedRef.current) {
      restartApp()
    } else {
      navigate(Screens.SecuritySubmenu)
    }
  }

  useBackHandler(() => {
    if (state.kind === 'failed') {
      leaveAfterFailure()
    }
    return locked
  }, [locked, state.kind])

  const remove = () => {
    if (!account) {
      Logger.warn(TAG, 'No wallet address to remove')
      setState({ kind: 'failed', step: 'removeAccountLocally' })
      return
    }
    AppAnalytics.track(SettingsEvents.completed_account_removal)
    setState({ kind: 'removing' })
    dispatchedRef.current = true
    dispatch(clearStoredAccount(account))
  }

  const cancel = () => navigate(Screens.SecuritySubmenu)

  if (state.kind === 'removing') {
    return (
      <SafeAreaView style={styles.centered} edges={['bottom']}>
        <StateCard
          variant="loading"
          title={t('walletRemoval.progress.title')}
          subtitle={t('walletRemoval.progress.body')}
          testID="WalletRemovalConfirm/Removing"
        />
      </SafeAreaView>
    )
  }

  if (state.kind === 'done') {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <View style={styles.centeredContent}>
          <StateCard
            variant="success"
            title={t('walletRemoval.done.title')}
            subtitle={t('walletRemoval.done.body')}
            testID="WalletRemovalConfirm/Done"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={restartApp}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            testID="WalletRemovalConfirm/Restart"
          />
        </StickyCtaBottom>
      </SafeAreaView>
    )
  }

  if (state.kind === 'failed') {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <View style={styles.centeredContent}>
          <StateCard
            variant="error"
            title={t('walletRemoval.failed.title')}
            subtitle={
              // After a dispatch, keys may be partly removed, so only promise that the money is safe.
              dispatchedRef.current
                ? t('walletRemoval.failed.bodyPartial')
                : t('walletRemoval.failed.body')
            }
            testID="WalletRemovalConfirm/Failed"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('common.retry')}
            onPress={remove}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            testID="WalletRemovalConfirm/Retry"
          />
          <Button
            text={t('cancel')}
            onPress={leaveAfterFailure}
            size={BtnSizes.FULL}
            type={BtnTypes.TERTIARY}
            testID="WalletRemovalConfirm/CancelFailed"
          />
        </StickyCtaBottom>
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <KeyboardAwareScrollView contentContainerStyle={styles.content}>
        <StepProgress step={4} totalSteps={4} />
        <Text style={styles.title}>{t('walletRemoval.confirm.title')}</Text>
        <Text style={styles.subtitle}>{t('walletRemoval.confirm.subtitle')}</Text>
        <Text style={styles.label}>{t('walletRemoval.confirm.label')}</Text>
        <View style={[styles.inputContainer, showWrong && styles.inputError]}>
          <TextInput
            value={typed}
            onChangeText={setTyped}
            onBlur={() => setBlurred(true)}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder={confirmWord}
            accessibilityLabel={t('walletRemoval.confirm.label') ?? undefined}
            testID="WalletRemovalConfirm/Input"
          />
        </View>
        {showWrong ? (
          <Text style={styles.errorText} testID="WalletRemovalConfirm/Wrong">
            {t('walletRemoval.confirm.wrong')}
          </Text>
        ) : (
          <Text style={styles.hint}>{t('walletRemoval.confirm.hint')}</Text>
        )}
      </KeyboardAwareScrollView>
      <StickyCtaBottom>
        <Button
          text={t('walletRemoval.confirm.cta')}
          onPress={remove}
          disabled={!matches}
          size={BtnSizes.FULL}
          type={BtnTypes.DANGER}
          testID="WalletRemovalConfirm/Remove"
        />
        <Button
          text={t('cancel')}
          onPress={cancel}
          size={BtnSizes.FULL}
          type={BtnTypes.TERTIARY}
          testID="WalletRemovalConfirm/Cancel"
        />
      </StickyCtaBottom>
      <KeyboardSpacer />
    </SafeAreaView>
  )
}

WalletRemovalConfirm.navigationOptions = {
  ...emptyHeader,
  headerLeft: () => <BackButton />,
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
    backgroundColor: Colors.white,
  },
  centeredContent: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
    gap: Spacing.Small12,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    marginBottom: Spacing.Smallest8,
  },
  label: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
  },
  inputContainer: {
    height: Spacing.XLarge48,
    paddingHorizontal: Spacing.Small12,
    borderWidth: 1,
    borderRadius: Spacing.Smallest8,
    borderColor: Colors.gray2,
    justifyContent: 'center',
  },
  inputError: {
    borderColor: Colors.errorDark,
  },
  errorText: {
    ...typeScale.bodyXSmall,
    color: Colors.errorDark,
  },
  hint: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
})

export default WalletRemovalConfirm
