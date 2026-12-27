import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SendEvents } from 'src/analytics/Events'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import FullAddress from 'src/components/FullAddress'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import StepProgress from 'src/components/StepProgress'
import CustomHeader from 'src/components/header/CustomHeader'
import { customTabHeader, noHeader } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { navigateToSendAmountStep } from 'src/send/sendFlowNavigation'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'

type Props = NativeStackScreenProps<StackParamList, Screens.SendConfirmAddress>

// "Es la direccion correcta?" (s2-06) and the lookalike warning (s2-25).
export default function SendConfirmAddress({ route }: Props) {
  const { t } = useTranslation()
  const { address, lookalike, isFromScan, forceTokenId, defaultTokenIdOverride, confirmation } =
    route.params

  useEffect(() => {
    if (!lookalike) {
      AppAnalytics.track(SendEvents.check_account_alert_shown)
    }
  }, [])

  const goNext = (to: string, name?: string | null) => {
    // The code's amount only applies to the address the code named.
    if (confirmation && to.toLowerCase() === address.toLowerCase()) {
      navigate(Screens.SendConfirmation, confirmation)
      return
    }
    navigateToSendAmountStep({
      address: to,
      name,
      isFromScan,
      forceTokenId,
      defaultTokenIdOverride,
    })
  }

  const lookalikeName = lookalike?.name ?? t('sendFlow.recipient.unnamed')
  // A recent has no name, so its copy talks about "an address you already sent to".
  const lookalikeIsRecent = lookalike?.source === 'recent'

  return (
    <SafeAreaView style={styles.body} edges={['top', 'bottom']}>
      <CustomHeader
        style={{ paddingHorizontal: variables.contentPadding }}
        left={customTabHeader.headerLeft()}
        title={t('sendSelectRecipient.header')}
      />
      <View style={styles.stepProgress}>
        <StepProgress step={1} totalSteps={4} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {lookalike ? (
          <>
            <Text style={styles.title}>{t('sendFlow.lookalike.title')}</Text>
            <Text style={styles.text}>
              {lookalikeIsRecent
                ? t('sendFlow.lookalike.recentBody')
                : t('sendFlow.lookalike.body', { name: lookalikeName })}
            </Text>
            <View style={styles.box}>
              <Text style={styles.boxLabel}>{t('sendFlow.lookalike.pasted')}</Text>
              <FullAddress address={address} emphasizeEnds testID="SendConfirmAddress/New" />
            </View>
            <View style={styles.box}>
              <Text style={styles.boxLabel}>
                {lookalikeIsRecent
                  ? t('sendFlow.lookalike.recentLabel')
                  : t('sendFlow.lookalike.saved', { name: lookalikeName })}
              </Text>
              <FullAddress
                address={lookalike.address}
                emphasizeEnds
                testID="SendConfirmAddress/Known"
              />
            </View>
            <InLineNotification
              variant={NotificationVariant.Info}
              description={
                lookalikeIsRecent
                  ? t('sendFlow.lookalike.recentHint')
                  : t('sendFlow.lookalike.hint', { name: lookalikeName })
              }
            />
          </>
        ) : (
          <>
            <Text style={styles.title}>{t('sendFlow.confirmAddress.title')}</Text>
            <Text style={styles.text}>{t('sendFlow.confirmAddress.body')}</Text>
            <View style={styles.box}>
              <FullAddress address={address} emphasizeEnds testID="SendConfirmAddress/Address" />
            </View>
            <InLineNotification
              variant={NotificationVariant.Info}
              description={t('sendFlow.confirmAddress.network')}
            />
          </>
        )}
      </ScrollView>
      <View style={styles.footer}>
        {lookalike ? (
          <>
            <Button
              text={
                lookalikeIsRecent
                  ? t('sendFlow.lookalike.useRecent')
                  : t('sendFlow.lookalike.useSaved', { name: lookalikeName })
              }
              onPress={() => {
                AppAnalytics.track(SendEvents.send_lookalike_shown, {
                  choice: lookalikeIsRecent ? 'recent' : 'saved',
                })
                goNext(lookalike.address, lookalike.name)
              }}
              size={BtnSizes.FULL}
              testID="SendConfirmAddress/UseSaved"
            />
            <Button
              text={t('sendFlow.lookalike.useNew')}
              onPress={() => {
                AppAnalytics.track(SendEvents.send_lookalike_shown, { choice: 'new' })
                goNext(address)
              }}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID="SendConfirmAddress/UseNew"
            />
          </>
        ) : (
          <>
            <Button
              text={t('sendFlow.confirmAddress.yes')}
              onPress={() => {
                AppAnalytics.track(SendEvents.check_account_alerts_continue)
                goNext(address)
              }}
              size={BtnSizes.FULL}
              testID="SendConfirmAddress/Continue"
            />
            <Button
              text={t('sendFlow.confirmAddress.change')}
              onPress={() => {
                AppAnalytics.track(SendEvents.check_account_alert_back)
                navigate(Screens.SendEnterAddress, {
                  prefillAddress: address,
                  forceTokenId,
                  defaultTokenIdOverride,
                })
              }}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID="SendConfirmAddress/Change"
            />
          </>
        )}
      </View>
    </SafeAreaView>
  )
}

SendConfirmAddress.navigationOptions = noHeader

const styles = StyleSheet.create({
  stepProgress: {
    paddingHorizontal: Spacing.Regular16,
  },
  body: {
    flex: 1,
  },
  content: {
    padding: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
  },
  text: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  box: {
    backgroundColor: Colors.gray1,
    borderRadius: 16,
    padding: Spacing.Regular16,
    gap: 4,
  },
  boxLabel: {
    ...typeScale.labelSmall,
    color: Colors.gray4,
  },
  footer: {
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
})
