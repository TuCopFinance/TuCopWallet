import Clipboard from '@react-native-clipboard/clipboard'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { partyCanTransact } from 'src/bridgeramp/api'
import { bridgeRampDestinationsSelector, bridgeRampPartySelector } from 'src/bridgeramp/selectors'
import { registerBridgeRampDestination } from 'src/bridgeramp/saga'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import KeyboardAwareScrollView from 'src/components/KeyboardAwareScrollView'
import KeyboardSpacer from 'src/components/KeyboardSpacer'
import Touchable from 'src/components/Touchable'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import { WithdrawDestinationChoice } from 'src/fiatExchanges/withdrawDraft'
import PasteIcon from 'src/icons/ui/Clipboard'
import { popToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { userProfileSelector } from 'src/tucopramp/selectors'
import { MAX_BREB_KEY_LENGTH, isValidBreBKey } from 'src/tucopramp/validation'
import { v4 as uuidv4 } from 'uuid'

type Props = NativeStackScreenProps<StackParamList, Screens.WithdrawAddBreBKey>

const MISMATCH = new Set(['holder_name_mismatch', 'holder_document_mismatch'])

// Retirar v5, step 2 of 4: add the user's own Bre-B key (s3-28 / s3-28b / s3-28c / s3-28d).
// With a verified TuCOP Ramp identity the key is registered and checked with the bank;
// without one it is only kept in the draft (TuCOP Ramp P2P stores it with the order).
export default function WithdrawAddBreBKey({ route }: Props) {
  const { draft } = route.params
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  const destinations = useSelector(bridgeRampDestinationsSelector)
  const profile = useSelector(userProfileSelector)
  const bridgeShown = getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP)
  const verifiable = bridgeShown && !!party.value && partyCanTransact(party.value)

  const [key, setKey] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [formatError, setFormatError] = useState(false)
  const done = useRef(false)

  const registering = destinations.registering
  // The outcome in the store belongs to this attempt only once it went pending after the
  // submit: before that (PIN prompt, or PIN cancelled) it still shows the previous key.
  const [started, setStarted] = useState(false)
  useEffect(() => {
    if (submitted && registering.status === 'pending') setStarted(true)
  }, [submitted, registering.status])
  const current = submitted && started
  const destination = current
    ? destinations.items.find((d) => d.id === registering.destinationId)
    : undefined
  const pending = submitted && registering.status === 'pending'
  const rejection = destination?.status === 'rejected' ? destination.rejection_reason : null
  const failed = current && registering.status === 'error'

  const goBackWith = (choice: WithdrawDestinationChoice) => {
    if (done.current) return
    done.current = true
    popToScreen(Screens.WithdrawDestination, { draft, added: choice, addNew: false })
  }

  useEffect(() => {
    if (current && registering.status === 'idle' && destination?.status === 'verified') {
      goBackWith({
        kind: 'direct_key',
        destinationId: destination.id,
        keyMasked: destination.key_masked,
        bankName: destination.holder?.bank ?? null,
      })
    }
  }, [current, registering.status, destination?.status])

  const onPaste = async () => {
    const text = await Clipboard.getString()
    if (text) {
      setKey(text.trim().slice(0, MAX_BREB_KEY_LENGTH))
      setFormatError(false)
    }
  }

  const onSubmit = () => {
    const value = key.trim()
    if (!isValidBreBKey(value)) {
      setFormatError(true)
      return
    }
    if (verifiable) {
      setStarted(false)
      setSubmitted(true)
      dispatch(registerBridgeRampDestination({ breBKey: value, idempotencyKey: uuidv4() }))
    } else {
      goBackWith({ kind: 'p2p_key', key: value, bankName: null })
    }
  }

  if (pending) {
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.state}>
          <StateCard
            variant="loading"
            title={t('rampWithdraw.key.verifyingTitle')}
            subtitle={t('rampWithdraw.key.verifyingBody')}
            testID="WithdrawAddBreBKey/Verifying"
          />
        </View>
      </Screen>
    )
  }

  let errorText: string | null = null
  if (formatError) {
    errorText = t('tucopramp.breBKeyInvalid')
  } else if (rejection) {
    errorText = MISMATCH.has(rejection)
      ? profile?.full_name
        ? t('rampWithdraw.key.notYoursNamed', { name: profile.full_name })
        : t('rampWithdraw.key.notYours')
      : t(`bridgeramp.destination.rejected.${rejection}`, {
          defaultValue: t('bridgeramp.destination.rejected.other'),
        })
  } else if (failed) {
    errorText =
      destinations.errorCode === 'destination_already_registered'
        ? t('bridgeramp.destination.alreadyRegistered')
        : t('bridgeramp.destination.registerFailed', { code: destinations.errorCode ?? '' })
  }

  return (
    <Screen edges={['bottom']} padding={0}>
      <KeyboardAwareScrollView contentContainerStyle={styles.content} keepEndInView>
        <RampStepBadge action="withdraw" step={{ step: 2, total: 4 }} />
        <Text style={styles.title}>{t('rampWithdraw.key.title')}</Text>
        <Text style={styles.subtitle}>{t('rampWithdraw.key.subtitle')}</Text>
        <Text style={styles.label}>{t('rampWithdraw.key.label')}</Text>
        <View style={[styles.inputRow, !!errorText && styles.inputRowError]}>
          <TextInput
            value={key}
            onChangeText={(text) => {
              setKey(text.slice(0, MAX_BREB_KEY_LENGTH))
              setFormatError(false)
              setSubmitted(false)
            }}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
            accessibilityLabel={t('rampWithdraw.key.label')}
            testID="WithdrawAddBreBKey/Input"
          />
          <Touchable
            onPress={onPaste}
            accessibilityRole="button"
            accessibilityLabel={t('rampWithdraw.key.paste')}
            style={styles.paste}
            testID="WithdrawAddBreBKey/Paste"
          >
            <PasteIcon color={Colors.primary} />
          </Touchable>
        </View>
        {errorText ? (
          <Text
            style={styles.error}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            testID="WithdrawAddBreBKey/Error"
          >
            {errorText}
          </Text>
        ) : verifiable ? (
          <Text style={styles.helper}>{t('rampWithdraw.key.helper')}</Text>
        ) : (
          <Text style={styles.warning} testID="WithdrawAddBreBKey/Unverified">
            {t('rampWithdraw.key.unverifiedWarning')}
          </Text>
        )}
      </KeyboardAwareScrollView>
      <StickyCtaBottom>
        <Button
          text={verifiable ? t('rampWithdraw.key.verify') : t('rampWithdraw.key.save')}
          onPress={onSubmit}
          disabled={!key.trim()}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="WithdrawAddBreBKey/Submit"
        />
      </StickyCtaBottom>
      <KeyboardSpacer />
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
  },
  state: { flex: 1, justifyContent: 'center', padding: Spacing.Regular16 },
  title: { ...typeScale.titleMedium, color: Colors.black },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    marginTop: Spacing.Smallest8,
    marginBottom: Spacing.Thick24,
  },
  label: { ...typeScale.labelSemiBoldSmall, color: Colors.black, marginBottom: Spacing.Tiny4 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: Spacing.Small12,
    paddingLeft: Spacing.Regular16,
  },
  inputRowError: { borderColor: Colors.error },
  input: { ...typeScale.bodyMedium, color: Colors.black, flex: 1, minHeight: 48 },
  paste: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  helper: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  warning: { ...typeScale.bodySmall, color: Colors.warningDark, marginTop: Spacing.Smallest8 },
  error: { ...typeScale.bodySmall, color: Colors.errorDark, marginTop: Spacing.Smallest8 },
})
