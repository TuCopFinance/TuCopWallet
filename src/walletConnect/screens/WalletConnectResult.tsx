import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import useBackHandler from 'src/utils/useBackHandler'

type Props = NativeStackScreenProps<StackParamList, Screens.WalletConnectResult>

function WalletConnectResult({ route }: Props) {
  const { t } = useTranslation()
  const { status, dappName, amountLabel } = route.params

  useBackHandler(() => {
    navigateBack()
    return true
  }, [])

  if (status === 'failed') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.content}>
          <StateCard
            variant="error"
            title={t('dappRequest.failed.title')}
            subtitle={t('dappRequest.failed.body', { dappName })}
            testID="WalletConnectResult/Failed"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('close')}
            onPress={navigateBack}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            testID="WalletConnectResult/Close"
          />
        </StickyCtaBottom>
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.content}>
        <StateCard
          variant="success"
          title={
            amountLabel
              ? t('dappRequest.sent.title', { amount: amountLabel })
              : t('dappRequest.sent.titleNoAmount')
          }
          subtitle={t('dappRequest.sent.body', { dappName })}
          testID="WalletConnectResult/Sent"
        />
      </View>
      <StickyCtaBottom>
        <Button
          text={t('done')}
          onPress={navigateBack}
          size={BtnSizes.FULL}
          type={BtnTypes.PRIMARY}
          testID="WalletConnectResult/Done"
        />
        <Button
          text={t('dappRequest.sent.seeActivity')}
          onPress={() => navigate(Screens.TabActivity)}
          size={BtnSizes.FULL}
          type={BtnTypes.SECONDARY}
          style={styles.secondButton}
          testID="WalletConnectResult/SeeActivity"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: variables.contentPadding,
  },
  secondButton: {
    marginTop: Spacing.Smallest8,
  },
})

export default WalletConnectResult
