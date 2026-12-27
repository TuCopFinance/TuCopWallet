import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { PincodeType } from 'src/account/reducer'
import { pincodeTypeSelector } from 'src/account/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import FullAddress from 'src/components/FullAddress'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import {
  importPhraseCheck,
  importPhraseCheckResult,
  importPhraseCommit,
  importPhraseReset,
} from 'src/import/actions'
import { pendingImport } from 'src/import/pendingImport'
import { checkedAddressSelector, importStatusSelector } from 'src/import/selectors'
import { getLocalCurrencySymbol } from 'src/localCurrency/selectors'
import { noHeaderGestureDisabled } from 'src/navigator/Headers'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import useBackHandler from 'src/utils/useBackHandler'

type Props = NativeStackScreenProps<StackParamList, Screens.ImportWalletProgress>

/**
 * Looks up the wallet of the typed phrase (checking) and then saves it on this phone
 * (restoring). The phrase itself only lives in pendingImport.
 */
function ImportWalletProgress({ navigation, route }: Props) {
  const { phase } = route.params
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const status = useSelector(importStatusSelector)
  const checkedAddress = useSelector(checkedAddressSelector)
  const pincodeType = useSelector(pincodeTypeSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  // Set when this screen hands the phrase on, so unmounting keeps it.
  const movingForward = useRef(false)

  useEffect(() => {
    return () => {
      if (!movingForward.current) {
        pendingImport.clear()
      }
    }
  }, [])

  useEffect(() => {
    if (phase !== 'restoring' || status === 'restoring') {
      return
    }
    if (!pendingImport.get()) {
      // The app was closed after the PIN was set: the phrase has to be typed again.
      movingForward.current = true
      navigation.replace(Screens.ImportWallet)
      return
    }
    dispatch(importPhraseCommit())
  }, [phase])

  useEffect(() => {
    if (phase !== 'checking') {
      return
    }
    if (status === 'found') {
      movingForward.current = true
      if (pincodeType === PincodeType.Unset) {
        navigation.replace(Screens.PincodeSet, { importFlow: true })
      } else {
        navigation.setParams({ phase: 'restoring' })
      }
    } else if (status === 'missingPhrase') {
      movingForward.current = true
      navigateBack()
    }
  }, [status, phase])

  const onPressBackToPhrase = () => {
    pendingImport.clear()
    dispatch(importPhraseReset())
    navigateBack()
  }

  // Back is blocked while working; on a stop where going back is offered it returns to
  // the phrase screen.
  useBackHandler(() => {
    if (
      status === 'checkFailed' ||
      status === 'zeroBalance' ||
      status === 'wrongWallet' ||
      status === 'invalidPhrase'
    ) {
      onPressBackToPhrase()
    }
    return true
  }, [status])

  const renderBody = () => {
    switch (status) {
      case 'checkFailed':
        return (
          <StateCard
            variant="error"
            title={t('importExistingKey.v5.checkFailedTitle')}
            subtitle={t('importExistingKey.v5.checkFailedBody')}
            testID="ImportWalletProgress/CheckFailed"
          />
        )
      case 'invalidPhrase':
        return (
          <StateCard
            variant="error"
            title={t('importExistingKey.v5.invalidPhraseTitle')}
            subtitle={t('importExistingKey.v5.invalidPhraseBody')}
            testID="ImportWalletProgress/InvalidPhrase"
          />
        )
      case 'wrongWallet':
        return (
          <StateCard
            variant="error"
            title={t('importExistingKey.v5.wrongWalletTitle')}
            subtitle={t('importExistingKey.v5.wrongWalletBody')}
            testID="ImportWalletProgress/WrongWallet"
          />
        )
      case 'zeroBalance':
        return (
          <>
            <StateCard
              variant="info"
              title={t('importExistingKey.v5.emptyTitle')}
              subtitle={t('importExistingKey.v5.emptyBody', {
                amount: `${localCurrencySymbol}0`,
              })}
              testID="ImportWalletProgress/ZeroBalance"
            />
            {!!checkedAddress && (
              <View style={styles.addressBlock}>
                <Text style={styles.addressLabel}>{t('importExistingKey.v5.addressLabel')}</Text>
                <FullAddress address={checkedAddress} testID="ImportWalletProgress/Address" />
              </View>
            )}
          </>
        )
      case 'restoreFailed':
        return (
          <StateCard
            variant="error"
            title={t('importExistingKey.v5.restoreFailedTitle')}
            subtitle={t('importExistingKey.v5.restoreFailedBody')}
            testID="ImportWalletProgress/RestoreFailed"
          />
        )
      default:
        return phase === 'restoring' ? (
          <StateCard
            variant="loading"
            title={t('importExistingKey.v5.restoringTitle')}
            subtitle={t('common.doNotCloseAppV5')}
            testID="ImportWalletProgress/Restoring"
          />
        ) : (
          <StateCard
            variant="loading"
            title={t('importExistingKey.v5.checkingTitle')}
            subtitle={t('importExistingKey.v5.checkingBody')}
            testID="ImportWalletProgress/Checking"
          />
        )
    }
  }

  const renderActions = () => {
    switch (status) {
      case 'checkFailed':
        return (
          <>
            <Button
              text={t('common.retry')}
              onPress={() => dispatch(importPhraseCheck())}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="ImportWalletProgress/Retry"
            />
            <Button
              text={t('importExistingKey.v5.backToPhrase')}
              onPress={onPressBackToPhrase}
              type={BtnTypes.TERTIARY}
              size={BtnSizes.FULL}
              style={styles.secondButton}
              testID="ImportWalletProgress/BackToPhrase"
            />
          </>
        )
      case 'wrongWallet':
      case 'invalidPhrase':
        return (
          <Button
            text={t('importExistingKey.v5.backToPhrase')}
            onPress={onPressBackToPhrase}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="ImportWalletProgress/BackToPhrase"
          />
        )
      case 'zeroBalance':
        return (
          <>
            <Button
              text={t('importExistingKey.v5.useWallet')}
              onPress={() =>
                dispatch(importPhraseCheckResult({ status: 'found', address: checkedAddress }))
              }
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="ImportWalletProgress/UseWallet"
            />
            <Button
              text={t('importExistingKey.v5.reviewPhrase')}
              onPress={onPressBackToPhrase}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              style={styles.secondButton}
              testID="ImportWalletProgress/ReviewPhrase"
            />
          </>
        )
      case 'restoreFailed':
        return (
          <>
            <Button
              text={t('common.retry')}
              onPress={() => dispatch(importPhraseCommit())}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="ImportWalletProgress/RetryRestore"
            />
            <Button
              text={t('help')}
              onPress={() => navigate(Screens.SupportContact)}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              style={styles.secondButton}
              testID="ImportWalletProgress/Help"
            />
          </>
        )
      default:
        return null
    }
  }

  const actions = renderActions()
  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>{renderBody()}</ScrollView>
      {actions && <StickyCtaBottom showDivider={false}>{actions}</StickyCtaBottom>}
    </SafeAreaView>
  )
}

ImportWalletProgress.navigationOptions = noHeaderGestureDisabled

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
  addressBlock: {
    marginTop: Spacing.Thick24,
    gap: Spacing.Tiny4,
  },
  addressLabel: {
    ...typeScale.labelSmall,
    color: Colors.gray4,
  },
  secondButton: {
    marginTop: Spacing.Small12,
  },
})

export default ImportWalletProgress
