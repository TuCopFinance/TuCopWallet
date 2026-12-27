import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import DeviceInfo from 'react-native-device-info'
import { SafeAreaView } from 'react-native-safe-area-context'
import { e164NumberSelector, nameSelector } from 'src/account/selectors'
import { sendSupportRequest } from 'src/account/zendesk'
import {
  multichainBetaStatusSelector,
  phoneNumberVerifiedSelector,
  sessionIdSelector,
} from 'src/app/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import KeyboardSpacer from 'src/components/KeyboardSpacer'
import OfflineState from 'src/components/OfflineState'
import { SettingsItemSwitch } from 'src/components/SettingsItem'
import StateCard from 'src/components/StateCard'
import StatusPill from 'src/components/StatusPill'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextInput from 'src/components/TextInput'
import { APP_NAME } from 'src/config'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { networkConnectedSelector, userLocationDataSelector } from 'src/networkInfo/selectors'
import { hooksPreviewApiUrlSelector } from 'src/positions/selectors'
import { useSelector } from 'src/redux/hooks'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'
import { anonymizedPhone } from 'src/utils/phoneNumbers'
import { currentAccountSelector } from 'src/web3/selectors'
type Props = NativeStackScreenProps<StackParamList, Screens.SupportContact>

type Step = 'message' | 'email' | 'sent'

// Language agnostic loose regex for email validation
const tester =
  /^[-!#$%&'*+/0-9=?A-Z^_a-z`{|}~\u0E00-\u0E7F](\.?[-!#$%&'*+/0-9=?A-Z^_a-z`{|}~\u0E00-\u0E7F])*@[A-Za-z0-9\u0E00-\u0E7F](-*\.?[A-Za-z0-9\u0E00-\u0E7F])*\.[A-Za-z\u0E00-\u0E7F](-?[A-Za-z0-9\u0E00-\u0E7F])+$/
// Validate email function - https://github.com/manishsaraan/email-validator
export function validateEmail(email: string) {
  if (!email) return false
  if (email.length > 360) return false
  const emailParts = email.split('@')
  if (emailParts.length !== 2) return false
  const account = emailParts[0]
  const address = emailParts[1]
  if (account.length > 64) return false
  else if (address.length > 255) return false
  const domainParts = address.split('.')
  if (!domainParts[1] || domainParts[1].length < 2) return false
  if (
    domainParts.some((part) => {
      return part.length > 63
    })
  ) {
    return false
  }

  return tester.test(email)
}

/** Error key for an email that does not validate, or null when it is valid. */
export function emailErrorKey(email: string): string | null {
  if (validateEmail(email)) {
    return null
  }
  const [, domain] = email.split('@')
  if (email.includes('@') && domain && !domain.includes('.')) {
    return 'supportFlow.emailNoTld'
  }
  return 'tucopramp.emailInvalid'
}

function SupportContact({ route, navigation }: Props) {
  const { t } = useTranslation()
  const cachedName = useSelector(nameSelector)

  const [step, setStep] = useState<Step>('message')
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [emailTouched, setEmailTouched] = useState(false)
  const [attachLogs, setAttachLogs] = useState(true)
  const [inProgress, setInProgress] = useState(false)
  const [failed, setFailed] = useState(false)

  const e164PhoneNumber = useSelector(e164NumberSelector)
  const currentAccount = useSelector(currentAccountSelector)
  const sessionId = useSelector(sessionIdSelector)
  const numberVerifiedCentralized = useSelector(phoneNumberVerifiedSelector)
  const multichainBetaStatus = useSelector(multichainBetaStatusSelector)
  const { countryCodeAlpha2: country, region } = useSelector(userLocationDataSelector)
  const hooksPreviewApiUrl = useSelector(hooksPreviewApiUrlSelector)
  const isConnected = useSelector(networkConnectedSelector)

  const prefilledText = route.params?.prefilledText
  const order = route.params?.order
  useEffect(() => {
    if (prefilledText) {
      setMessage(prefilledText)
    }
  }, [prefilledText])

  // The header back arrow and the hardware back return from step 2 to step 1, keeping the text.
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (event) => {
        if (step !== 'email' || inProgress) {
          return
        }
        event.preventDefault()
        setFailed(false)
        setStep('message')
      }),
    [navigation, step, inProgress]
  )

  const emailError = emailTouched ? emailErrorKey(email) : null

  const onPressSendEmail = useCallback(async () => {
    setEmailTouched(true)
    if (emailErrorKey(email)) {
      return
    }
    setInProgress(true)
    setFailed(false)
    const userProperties = {
      appName: APP_NAME,
      version: DeviceInfo.getVersion(),
      systemVersion: DeviceInfo.getSystemVersion(),
      buildNumber: DeviceInfo.getBuildNumber(),
      apiLevel: DeviceInfo.getApiLevelSync(),
      os: Platform.OS,
      country,
      region,
      deviceId: DeviceInfo.getDeviceId(),
      deviceBrand: DeviceInfo.getBrand(),
      deviceModel: DeviceInfo.getModel(),
      address: currentAccount,
      sessionId,
      numberVerifiedCentralized,
      multichainBetaStatus,
      hooksPreviewEnabled: !!hooksPreviewApiUrl,
      network: 'mainnet',
    }
    const userId = e164PhoneNumber ? anonymizedPhone(e164PhoneNumber) : t('unknown')
    try {
      const attachments = attachLogs ? await Logger.getLogsToAttach() : []
      await sendSupportRequest({
        message: order
          ? `${t('supportFlow.orderPrefix', { id: order.id })}\n\n${message}`
          : message,
        userProperties,
        logFiles: attachments,
        userEmail: email,
        userName: cachedName || t('unknown'),
        subject: t('supportEmailSubject', { appName: APP_NAME, user: userId }),
      })
      setStep('sent')
    } catch (error) {
      Logger.error('SupportContact', 'Error while sending logs to support', error)
      setFailed(true)
    } finally {
      setInProgress(false)
    }
  }, [message, attachLogs, e164PhoneNumber, email, cachedName, order])

  if (!isConnected && step !== 'sent') {
    return <OfflineState testID="SupportContact/Offline" />
  }

  if (step === 'sent') {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <View style={styles.sentContainer}>
          <StateCard
            variant="success"
            title={t('supportFlow.sentTitle')}
            subtitle={t('supportFlow.sentBody', { email })}
            testID="SupportContact/Sent"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={() => navigation.goBack()}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="SupportContact/Done"
          />
          <Button
            text={t('supportFlow.changeEmail')}
            onPress={() => setStep('email')}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.secondaryButton}
            testID="SupportContact/ChangeEmail"
          />
        </StickyCtaBottom>
      </SafeAreaView>
    )
  }

  if (step === 'email') {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <ScrollView contentContainerStyle={styles.innerContainer}>
          <StepProgress step={2} totalSteps={2} />
          <Text style={styles.title} testID="ContactTitle">
            {t('supportFlow.emailTitle')}
          </Text>
          <Text style={styles.headerText}>{t('supportFlow.emailLabel')}</Text>
          <TextInput
            textContentType="emailAddress"
            keyboardType="email-address"
            autoComplete="email"
            autoCapitalize="none"
            onChangeText={setEmail}
            onBlur={() => setEmailTouched(!!email)}
            multiline={false}
            value={email}
            style={[styles.singleLineTextInput, !!emailError && styles.inputError]}
            placeholderTextColor={colors.gray4}
            placeholder={t('Email') ?? undefined}
            showClearButton={false}
            testID="EmailEntry"
          />
          {!!emailError && (
            <Text style={styles.errorText} testID="SupportContact/EmailError">
              {t(emailError)}
            </Text>
          )}
          <SettingsItemSwitch
            title={t('supportFlow.attach')}
            details={t('supportFlow.attachDetails')}
            value={attachLogs}
            onValueChange={setAttachLogs}
            testID="SwitchLogs"
          />
          <Text testID="Legal" style={styles.disclaimerText}>
            {t('supportLegalCheckbox')}
          </Text>
          {failed && (
            <InLineNotification
              variant={NotificationVariant.Error}
              title={t('supportFlow.failedTitle')}
              description={t('supportFlow.failedBody')}
              style={styles.notification}
              testID="SupportContact/Failed"
            />
          )}
        </ScrollView>
        <StickyCtaBottom>
          <Button
            disabled={!email || inProgress}
            showLoading={inProgress}
            onPress={onPressSendEmail}
            text={t('submit')}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="SubmitContactForm"
          />
        </StickyCtaBottom>
        <KeyboardSpacer />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.innerContainer}>
        <StepProgress step={1} totalSteps={2} />
        <Text style={styles.title} testID="ContactTitle">
          {t('supportFlow.messageTitle')}
        </Text>
        <Text style={styles.subtitle}>{t('supportFlow.messageSubtitle')}</Text>
        {order && (
          <View style={styles.orderCard} testID="SupportContact/Order">
            <Text style={styles.orderLabel}>{t('supportFlow.orderLabel')}</Text>
            <Text
              style={styles.orderId}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.5}
            >
              {order.id}
            </Text>
            {!!order.summary && <Text style={styles.orderSummary}>{order.summary}</Text>}
            {!!order.status && (
              <View style={styles.orderStatus}>
                <StatusPill label={order.status.label} variant={order.status.variant} />
              </View>
            )}
          </View>
        )}
        <Text style={styles.headerText}>{t('supportFlow.messageLabel')}</Text>
        <TextInput
          onChangeText={setMessage}
          value={message}
          multiline={true}
          style={styles.messageTextInput}
          placeholderTextColor={colors.gray4}
          underlineColorAndroid="transparent"
          numberOfLines={10}
          placeholder={t('contactMessagePlaceholder') ?? undefined}
          showClearButton={false}
          testID="MessageEntry"
        />
      </ScrollView>
      <StickyCtaBottom>
        <Button
          disabled={!message.trim()}
          onPress={() => setStep('email')}
          text={t('continue')}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="SupportContact/Continue"
        />
      </StickyCtaBottom>
      <KeyboardSpacer />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  innerContainer: {
    flexGrow: 1,
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
  },
  sentContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
  title: {
    ...typeScale.titleMedium,
    color: colors.black,
    marginTop: Spacing.Thick24,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: colors.gray4,
    marginTop: Spacing.Smallest8,
    marginBottom: Spacing.Thick24,
  },
  headerText: {
    ...typeScale.labelSemiBoldSmall,
    color: colors.black,
    marginTop: Spacing.Regular16,
  },
  messageTextInput: {
    ...typeScale.bodyMedium,
    paddingHorizontal: Spacing.Small12,
    paddingVertical: Spacing.Tiny4,
    marginTop: Spacing.Smallest8,
    alignItems: 'flex-start',
    borderColor: colors.gray2,
    borderRadius: Spacing.Smallest8,
    borderWidth: 1,
    marginBottom: Spacing.Regular16,
    color: colors.black,
    minHeight: 120,
    maxHeight: 240,
  },
  singleLineTextInput: {
    ...typeScale.bodyMedium,
    paddingHorizontal: Spacing.Small12,
    marginTop: Spacing.Smallest8,
    alignItems: 'flex-start',
    borderColor: colors.gray2,
    borderRadius: Spacing.Smallest8,
    borderWidth: 1,
    color: colors.black,
    maxHeight: 50,
  },
  inputError: {
    borderColor: colors.errorDark,
  },
  errorText: {
    ...typeScale.bodySmall,
    color: colors.errorDark,
    marginTop: Spacing.Tiny4,
  },
  disclaimerText: {
    ...typeScale.bodyXSmall,
    color: colors.gray4,
    marginBottom: Spacing.Regular16,
  },
  notification: {
    marginBottom: Spacing.Regular16,
  },
  orderCard: {
    backgroundColor: colors.gray1,
    borderRadius: Spacing.Regular16,
    padding: Spacing.Regular16,
    marginBottom: Spacing.Smallest8,
  },
  orderLabel: {
    ...typeScale.labelXSmall,
    color: colors.gray4,
  },
  orderId: {
    ...typeScale.labelSemiBoldSmall,
    color: colors.black,
    marginTop: Spacing.Tiny4,
  },
  orderSummary: {
    ...typeScale.bodySmall,
    color: colors.black,
    marginTop: Spacing.Tiny4,
  },
  orderStatus: {
    flexDirection: 'row',
    marginTop: Spacing.Smallest8,
  },
  secondaryButton: {
    marginTop: Spacing.Smallest8,
  },
})

export default SupportContact
