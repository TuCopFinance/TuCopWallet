import BigNumber from 'bignumber.js'
import type { TFunction } from 'i18next'
import { useNavigation } from '@react-navigation/native'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Share, StyleSheet, Text, TextInput, View } from 'react-native'
import { v4 as uuidv4 } from 'uuid'
import { partyCanTransact } from 'src/bridgeramp/api'
import { PartySection, Row, withSupportCode } from 'src/bridgeramp/BridgeRampWithdraw'
import { dollarsLabel, pesosLabel } from 'src/bridgeramp/display'
import { ClientLimitsContext, UsdcRange, usdcInRange, useUsdcRange } from 'src/bridgeramp/limits'
import { PayQuote, paymentOutcome, quoteUsdcToSend } from 'src/bridgeramp/pay/api'
import {
  isValidOwnerName,
  payAbandon,
  payConfirmRecipient,
  payPoll,
  payResume,
  payRegisterRecipient,
  payRequestQuote,
  paySend,
} from 'src/bridgeramp/pay/saga'
import { getPayState, PayError, updatePayState, usePayState } from 'src/bridgeramp/pay/store'
import { fetchBridgeRampParty } from 'src/bridgeramp/saga'
import { bridgeRampPartySelector, bridgeRampPendingPaymentSelector } from 'src/bridgeramp/selectors'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StepLabel from 'src/components/StepLabel'
import { headerWithBackButton } from 'src/navigator/Headers'
import { navigateBack } from 'src/navigator/NavigationService'
import useBackHandler from 'src/utils/useBackHandler'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { clientLimitErrorMessage, useClientLimitsState } from 'src/tucopramp/clientLimits'
import { CLIENT_LIMIT_EXCEEDED } from 'src/tucopramp/clientLimitErrors'
import { useTokenInfo } from 'src/tokens/hooks'
import networkConfig from 'src/web3/networkConfig'
import RampPinCancelled from 'src/fiatExchanges/RampPinCancelled'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import {
  formatSecondsLeft,
  useQuoteDeadline,
  useSecondsLeft,
} from 'src/fiatExchanges/quoteDeadline'
import { payStep } from 'src/fiatExchanges/rampSteps'
import useMoneyFlowLeaving from 'src/navigator/useMoneyFlowLeaving'

// Pay someone else's Bre-B key with the user's dollars (USDC on Celo):
//   recipient (key + name) -> directory check -> the payer confirms the holder
//   -> amount in dollars with a pesos estimate -> review with a 2-minute quote
//   -> USDC sent to the payment's address -> status until pesos arrive.
// Same party and session as the ramp. Gated like the USDC withdraw, which
// is the same money movement with the user's own key.
// Lookup answers that mean "ask again later", not "wrong key or name".
const NO_RESPONSE_CODES = new Set([
  'verification_timeout',
  'directory_unavailable',
  'provider_error',
  'provider_unavailable',
  'destination_create_failed',
])

function BridgeRampPayScreen() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const enabled = getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)
  const party = useSelector(bridgeRampPartySelector)
  const partyReady = party.status === 'loaded' && !!party.value && partyCanTransact(party.value)
  const pay = usePayState()
  useMoneyFlowLeaving({
    sending: pay.step === 'sending',
    moved: pay.step === 'tracking' || pay.step === 'done',
  })
  const pending = useSelector(bridgeRampPendingPaymentSelector)
  // Every entry (Enviar, Mis ordenes, deep links) lands here: the wallet is unlocked before
  // any signed read (party, limits, resume, poll).
  const { status: unlockStatus, retry: retryUnlock } = useRampUnlock('rampProviders.pinReason.pay')
  const unlocked = unlockStatus === 'unlocked'
  const clientLimits = useClientLimitsState('direct', enabled && unlocked).limits
  const started = useRef(false)
  const unlockedRef = useRef(false)
  unlockedRef.current = unlocked

  useEffect(() => {
    // With the pay gate off nothing is fetched, polled or resumed.
    if (!enabled || !unlocked || started.current) return
    started.current = true
    dispatch(fetchBridgeRampParty())
    if (pay.step === 'tracking' && pay.payment) {
      dispatch(payPoll({ paymentId: pay.payment.id, createdAt: pending?.createdAt }))
    } else if (pay.step === 'recipient') {
      dispatch(payResume())
    }
  }, [unlocked])

  // Leaving before anything was sent drops the flow (and cancels an unfunded
  // payment); a payment on its way keeps its state. Leaving while locked (PIN
  // cancelled) signs nothing: an unfunded payment expires upstream.
  useEffect(
    () => () => {
      if (unlockedRef.current) dispatch(payAbandon())
    },
    []
  )

  // Back on the name step returns to the key step with the key kept.
  const navigation = useNavigation()
  const onNameStep = pay.step === 'name'
  useBackHandler(() => {
    if (getPayState().step !== 'name') return false
    updatePayState({ step: 'recipient', error: null })
    return true
  }, [])
  useLayoutEffect(() => {
    if (!onNameStep) return
    navigation.setOptions({
      gestureEnabled: false,
      headerLeft: () => (
        <BackButton
          onPress={() => updatePayState({ step: 'recipient', error: null })}
          testID="bridgeramppay-name-back"
        />
      ),
    })
    return () => {
      navigation.setOptions({ gestureEnabled: true, headerLeft: headerWithBackButton.headerLeft })
    }
  }, [navigation, onNameStep])

  const recipientError =
    pay.step === 'recipient' && pay.error?.scope === 'recipient' ? pay.error.code : null
  const stateCard =
    recipientError === 'directory_no_match' ||
    (!!recipientError && NO_RESPONSE_CODES.has(recipientError))

  let content: React.ReactNode
  if (!enabled || pay.unavailable) {
    content = (
      <InLineNotification
        variant={NotificationVariant.Info}
        title={t('bridgeRampPay.unavailable.title')}
        description={t('bridgeRampPay.unavailable.body')}
        testID="bridgeramppay-unavailable"
      />
    )
  } else if (!unlocked) {
    content = (
      <ActivityIndicator size="large" color={Colors.primary} testID="bridgeramppay-unlocking" />
    )
  } else if (!partyReady) {
    content = <PartySection />
  } else {
    switch (pay.step) {
      case 'recipient':
        if (recipientError === 'directory_no_match') {
          content = <NotFoundState />
        } else if (stateCard) {
          content = <NoResponseState />
        } else {
          content = <KeyStep />
        }
        break
      case 'name':
        content = <NameStep />
        break
      case 'verifying':
        content = <VerifyingState />
        break
      case 'confirm_recipient':
        content = <ConfirmRecipientStep />
        break
      case 'amount':
        content = <AmountStep />
        break
      case 'review':
        content = <ReviewStep />
        break
      default:
        content = <StatusStep />
    }
  }

  const step =
    enabled && !pay.unavailable && unlocked && partyReady && !stateCard ? payStep(pay.step) : null

  if (enabled && !pay.unavailable && unlockStatus === 'cancelled') {
    return (
      <RampPinCancelled
        title={t('bridgeRampPay.pinCancelled.title')}
        body={t('bridgeRampPay.pinCancelled.body')}
        onRetry={retryUnlock}
        testID="bridgeramppay-pin-cancelled"
      />
    )
  }

  return (
    <Screen
      edges={['bottom']}
      padding="Thick24"
      keyboardAware
      scroll
      contentContainerStyle={styles.content}
    >
      {!!step && <StepLabel step={step.step} total={step.total} />}
      <ClientLimitsContext.Provider value={clientLimits}>{content}</ClientLimitsContext.Provider>
    </Screen>
  )
}

// Every message is keyed by the server's `code`; unknown codes fall back to a
// generic line with the code for support.
export function payErrorMessage(t: TFunction, error: PayError, range: UsdcRange): string {
  if (error.code === CLIENT_LIMIT_EXCEEDED) {
    const message = error.clientLimit
      ? clientLimitErrorMessage(t, error.clientLimit)
      : t('bridgeRampPay.errors.client_limit_exceeded')
    return withSupportCode(t, message, error.requestId)
  }
  const message = t(`bridgeRampPay.errors.${error.code}`, {
    defaultValue: t('bridgeRampPay.errors.generic', { code: error.code }),
    min: range.min,
    max: range.max,
    limit: error.limit ?? '',
  })
  const limitDetail =
    error.code === 'pay_limit_exceeded' && error.check
      ? `\n${t(`bridgeRampPay.limitChecks.${error.check}`, { defaultValue: '' })}`
      : ''
  return withSupportCode(t, `${message}${limitDetail}`.trim(), error.requestId)
}

function ErrorNotice({ scopes }: { scopes: PayError['scope'][] }) {
  const { t } = useTranslation()
  const { error } = usePayState()
  const range = useUsdcRange('pay')
  if (!error || !scopes.includes(error.scope)) return null
  return (
    <InLineNotification
      variant={NotificationVariant.Error}
      description={payErrorMessage(t, error, range)}
      style={styles.notice}
      testID={`bridgeramppay-error-${error.code}`}
    />
  )
}

// ---------------------------------------------------------------------------

function verifyKey(dispatch: ReturnType<typeof useDispatch>) {
  const { breBKey, ownerName } = getPayState()
  dispatch(payRegisterRecipient({ breBKey, ownerName, idempotencyKey: uuidv4() }))
}

function KeyStep() {
  const { t } = useTranslation()
  const pay = usePayState()
  const range = useUsdcRange('pay')
  const keyError = pay.error?.scope === 'recipient' ? pay.error : null
  const canContinue = pay.breBKey.trim().length > 0

  return (
    <View testID="bridgeramppay-recipient">
      <Text style={styles.stepTitle}>{t('bridgeRampPay.key.title')}</Text>
      <Text style={styles.body}>{t('bridgeRampPay.key.body')}</Text>
      <Text style={styles.label}>{t('bridgeRampPay.recipient.keyLabel')}</Text>
      <TextInput
        style={[styles.input, !!keyError && styles.inputError]}
        value={pay.breBKey}
        onChangeText={(breBKey) => updatePayState({ breBKey, error: null })}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={t('bridgeRampPay.recipient.keyPlaceholder')}
        placeholderTextColor={Colors.gray3}
        testID="bridgeramppay-key-input"
      />
      <Text style={styles.helper}>{t('bridgeRampPay.recipient.keyHelper')}</Text>
      {!!keyError && (
        <Text style={styles.fieldError} testID={`bridgeramppay-key-error-${keyError.code}`}>
          {payErrorMessage(t, keyError, range)}
        </Text>
      )}
      <ErrorNotice scopes={['tracking']} />
      <Button
        text={t('bridgeRampPay.continue')}
        onPress={() => updatePayState({ step: 'name', error: null })}
        disabled={!canContinue}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-recipient-continue"
      />
    </View>
  )
}

function NameStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const nameOk = isValidOwnerName(pay.ownerName)

  return (
    <View testID="bridgeramppay-name">
      <Text style={styles.stepTitle}>{t('bridgeRampPay.name.title')}</Text>
      <Text style={styles.body}>{t('bridgeRampPay.name.body')}</Text>
      <Text style={styles.label}>{t('bridgeRampPay.recipient.nameLabel')}</Text>
      <TextInput
        style={styles.input}
        value={pay.ownerName}
        onChangeText={(ownerName) => updatePayState({ ownerName, error: null })}
        autoCapitalize="words"
        placeholder={t('bridgeRampPay.recipient.namePlaceholder')}
        placeholderTextColor={Colors.gray3}
        testID="bridgeramppay-name-input"
      />
      <View style={styles.box}>
        <Row label={t('bridgeRampPay.confirm.key')} value={pay.breBKey.trim()} />
      </View>
      <ErrorNotice scopes={['recipient']} />
      <Button
        text={t('bridgeRampPay.name.cta')}
        onPress={() => verifyKey(dispatch)}
        disabled={!nameOk}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-verify"
      />
    </View>
  )
}

function VerifyingState() {
  const { t } = useTranslation()
  return (
    <StateCard
      variant="loading"
      title={t('bridgeRampPay.verifying.title')}
      subtitle={t('sendFlow.status.dontClose')}
      testID="bridgeramppay-verifying"
    />
  )
}

function NotFoundState() {
  const { t } = useTranslation()
  return (
    <View testID="bridgeramppay-not-found">
      <StateCard
        variant="error"
        title={t('bridgeRampPay.notFound.title')}
        subtitle={t('bridgeRampPay.errors.directory_no_match')}
      />
      <Button
        text={t('bridgeRampPay.notFound.changeKey')}
        onPress={() => updatePayState({ step: 'recipient', error: null })}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-change-key"
      />
      <Button
        text={t('bridgeRampPay.notFound.changeName')}
        onPress={() => updatePayState({ step: 'name', error: null })}
        type={BtnTypes.SECONDARY}
        size={BtnSizes.FULL}
        style={styles.ctaSecondary}
        testID="bridgeramppay-change-name"
      />
    </View>
  )
}

function NoResponseState() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  return (
    <View testID="bridgeramppay-no-response">
      <StateCard
        variant="warning"
        title={t('bridgeRampPay.noResponse.title')}
        subtitle={t('bridgeRampPay.noResponse.body')}
      />
      <Button
        text={t('sendFlow.retry')}
        onPress={() => verifyKey(dispatch)}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-retry-verify"
      />
      <Button
        text={t('cancel')}
        onPress={() => {
          dispatch(payAbandon())
          navigateBack()
        }}
        type={BtnTypes.SECONDARY}
        size={BtnSizes.FULL}
        style={styles.ctaSecondary}
        testID="bridgeramppay-cancel-verify"
      />
    </View>
  )
}

function ConfirmRecipientStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const destination = pay.destination!
  const holder = destination.holder

  return (
    <View testID="bridgeramppay-confirm">
      <Text style={styles.stepTitle}>{t('bridgeRampPay.confirm.title')}</Text>
      <Text style={styles.body}>{t('bridgeRampPay.confirm.body')}</Text>
      <View style={styles.box}>
        <Row
          label={t('bridgeRampPay.confirm.name')}
          value={holder?.name ?? destination.owner_name ?? '-'}
        />
        {!!holder?.bank && <Row label={t('bridgeRampPay.confirm.bank')} value={holder.bank} />}
        {!!holder?.document_last4 && (
          <Row
            label={t('bridgeRampPay.confirm.document')}
            value={t('bridgeRampPay.confirm.documentValue', { last4: holder.document_last4 })}
          />
        )}
        <Row label={t('bridgeRampPay.confirm.key')} value={destination.key_masked} />
      </View>
      <ErrorNotice scopes={['recipient', 'tracking']} />
      <Button
        text={t('bridgeRampPay.confirm.yes')}
        onPress={() => dispatch(payConfirmRecipient({ idempotencyKey: uuidv4() }))}
        disabled={pay.busy}
        showLoading={pay.busy}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-confirm-yes"
      />
      <Button
        text={t('bridgeRampPay.confirm.no')}
        onPress={() => dispatch(payAbandon())}
        disabled={pay.busy}
        type={BtnTypes.SECONDARY}
        size={BtnSizes.FULL}
        style={styles.ctaSecondary}
        testID="bridgeramppay-confirm-no"
      />
    </View>
  )
}

// Whole dollars typed by the user, or null when it is not a positive amount
// with at most 6 decimals.
function parseDollars(input: string): string | null {
  const normalized = input.trim().replace(',', '.')
  if (!/^\d+(\.\d{0,6})?$/.test(normalized)) return null
  const value = new BigNumber(normalized)
  return value.isFinite() && value.gt(0) ? value.toFixed() : null
}

function AmountStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  const [amount, setAmount] = useState(pay.usdc ?? '')
  const usdc = parseDollars(amount)
  const balance = usdcToken?.balance ?? new BigNumber(0)
  const range = useUsdcRange('pay')
  const inRange = !!usdc && usdcInRange(usdc, range)
  const exceedsBalance = !!usdc && new BigNumber(usdc).gt(balance)
  const estimate =
    usdc && pay.effectiveRate
      ? new BigNumber(usdc).times(pay.effectiveRate).integerValue(BigNumber.ROUND_FLOOR)
      : null
  const canContinue = inRange && !exceedsBalance && !pay.busy

  return (
    <View testID="bridgeramppay-amount">
      <Text style={styles.stepTitle}>
        {t('bridgeRampPay.amount.title', {
          name: pay.destination?.holder?.name ?? pay.destination?.owner_name ?? '',
        })}
      </Text>
      <Text style={styles.label}>{t('bridgeRampPay.amount.label')}</Text>
      <TextInput
        style={[styles.input, styles.amountInput]}
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        placeholder="0.00"
        placeholderTextColor={Colors.gray3}
        testID="bridgeramppay-amount-input"
      />
      <Text style={styles.helper}>
        {t('bridgeRampPay.amount.balance', { amount: dollarsLabel(t, balance) })}
      </Text>
      <Text style={styles.helper}>
        {t('bridgeRampPay.amount.limits', { min: range.min, max: range.max })}
      </Text>
      {!!usdc && !inRange && (
        <Text style={styles.helperError} testID="bridgeramppay-out-of-range">
          {t('bridgeRampPay.errors.out_of_range', { min: range.min, max: range.max })}
        </Text>
      )}
      {exceedsBalance && (
        <Text style={styles.helperError} testID="bridgeramppay-exceeds-balance">
          {t('bridgeRampPay.amount.exceedsBalance')}
        </Text>
      )}
      {estimate && inRange && (
        <View style={styles.box} testID="bridgeramppay-estimate">
          <Row label={t('bridgeRampPay.amount.estimate')} value={pesosLabel(t, estimate)} />
          <Text style={styles.helper}>{t('bridgeRampPay.amount.estimateNote')}</Text>
        </View>
      )}
      <ErrorNotice scopes={['estimate', 'quote', 'payment', 'send']} />
      <Button
        text={t('bridgeRampPay.amount.cta')}
        onPress={() => usdc && dispatch(payRequestQuote({ usdc, idempotencyKey: uuidv4() }))}
        disabled={!canContinue}
        showLoading={pay.busy}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-amount-continue"
      />
    </View>
  )
}

function sumFees(quote: PayQuote): BigNumber {
  return [quote.fees.tucop, quote.fees.consumer, quote.fees.fx_buffer].reduce(
    (acc, fee) => (fee && fee.asset === 'USDC' ? acc.plus(fee.amount) : acc),
    new BigNumber(0)
  )
}

function ReviewStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const quote = pay.quote!
  const destination = pay.destination!
  // Counted on this device from the quote's arrival with the server's TTL, so a phone clock
  // that runs ahead never shows a fresh quote as expired.
  const deadline = useQuoteDeadline({
    id: quote.id,
    expiresAt: quote.expires_at,
    createdAt: quote.created_at,
  })
  const secondsLeft = useSecondsLeft(deadline)
  const expired = secondsLeft === 0
  const fees = sumFees(quote)
  const window = quote.settlement_time

  return (
    <View testID="bridgeramppay-review">
      <Text style={styles.stepTitle}>{t('bridgeRampPay.review.title')}</Text>
      <View style={styles.box}>
        <Row
          label={t('bridgeRampPay.review.recipient')}
          value={destination.holder?.name ?? destination.owner_name ?? '-'}
        />
        <Row label={t('bridgeRampPay.review.key')} value={destination.key_masked} />
        <Row
          label={t('bridgeRampPay.review.youSend')}
          value={dollarsLabel(t, quoteUsdcToSend(quote))}
        />
        {fees.gt(0) && <Row label={t('bridgeRampPay.review.fee')} value={dollarsLabel(t, fees)} />}
        <Row
          label={t('bridgeRampPay.review.theyReceive')}
          value={pesosLabel(t, quote.destination_amount.amount)}
        />
        <Row
          label={t('bridgeRampPay.review.rate')}
          value={t('bridgeRampPay.review.rateValue', {
            rate: new BigNumber(quote.rate.value).toFormat(0),
          })}
        />
      </View>
      <Text style={styles.helper}>
        {window
          ? t('bridgeRampPay.review.window', { min: window.min_minutes, max: window.max_minutes })
          : t('bridgeRampPay.review.windowDefault')}
      </Text>
      <Text
        style={[styles.countdown, expired && styles.countdownExpired]}
        testID="bridgeramppay-countdown"
      >
        {expired
          ? t('bridgeRampPay.review.expired')
          : secondsLeft !== null &&
            t('bridgeRampPay.review.expiresIn', { time: formatSecondsLeft(secondsLeft) })}
      </Text>
      <ErrorNotice scopes={['quote', 'payment']} />
      {expired ? (
        <Button
          text={t('bridgeRampPay.review.requote')}
          onPress={() =>
            pay.usdc && dispatch(payRequestQuote({ usdc: pay.usdc, idempotencyKey: uuidv4() }))
          }
          disabled={pay.busy}
          showLoading={pay.busy}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="bridgeramppay-requote"
        />
      ) : (
        <Button
          text={t('bridgeRampPay.review.cta')}
          onPress={() => dispatch(paySend({ idempotencyKey: uuidv4() }))}
          disabled={pay.busy}
          showLoading={pay.busy}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="bridgeramppay-send"
        />
      )}
    </View>
  )
}

function StatusStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const payment = pay.payment
  const pendingPayment = useSelector(bridgeRampPendingPaymentSelector)
  const outcome = pay.step === 'done' && payment ? paymentOutcome(payment) : null
  const state = pay.step === 'sending' ? 'sending' : (outcome ?? 'processing')
  const pending = state === 'sending' || state === 'processing'
  const cop = payment?.destination_amount?.amount ?? pay.quote?.destination_amount.amount
  const reason = state === 'canceled' && payment?.error_code ? payment.error_code : null

  return (
    <View testID={`bridgeramppay-status-${state}`}>
      <Text style={styles.stepTitle}>{t(`bridgeRampPay.status.${state}.title`)}</Text>
      <Text style={styles.body}>
        {t(`bridgeRampPay.status.${state}.body`, {
          amount: cop ? pesosLabel(t, cop) : '',
          name: pay.destination?.holder?.name ?? pay.destination?.owner_name ?? '',
        })}
      </Text>
      {!!reason && (
        <Text style={styles.body}>
          {t(`bridgeRampPay.cancelReasons.${reason}`, {
            defaultValue: t('bridgeRampPay.cancelReasons.generic'),
          })}
        </Text>
      )}
      {pending && <ActivityIndicator style={styles.spinner} color={Colors.primary} />}
      <ErrorNotice scopes={pay.error?.code === 'poll_timeout' ? ['send'] : ['send', 'tracking']} />
      {pay.error?.scope === 'tracking' && pay.error.code === 'poll_timeout' && payment && (
        <InLineNotification
          variant={NotificationVariant.Info}
          description={t('bridgeRampPay.status.pollTimeout')}
          ctaLabel={t('bridgeRampPay.status.refresh')}
          onPressCta={() =>
            dispatch(payPoll({ paymentId: payment.id, createdAt: pendingPayment?.createdAt }))
          }
          style={styles.notice}
          testID="bridgeramppay-poll-timeout"
        />
      )}
      {!!pay.txHash && (
        <View style={styles.hashBlock}>
          <Text style={styles.label}>{t('bridgeRampPay.status.tx')}</Text>
          <Text style={styles.hash} selectable>
            {pay.txHash}
          </Text>
        </View>
      )}
      {!!payment && <Row label={t('bridgeRampPay.status.operationId')} value={payment.id} />}
      {state === 'completed' && !!payment && (
        <Button
          text={t('bridgeRampPay.shareReceipt')}
          onPress={() =>
            Share.share({
              message: t('bridgeRampPay.receipt', {
                amount: cop ? pesosLabel(t, cop) : '',
                name: pay.destination?.holder?.name ?? pay.destination?.owner_name ?? '',
                key: pay.destination?.key_masked ?? '',
                id: payment.id,
              }),
            }).catch(() => undefined)
          }
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="bridgeramppay-share"
        />
      )}
      {!pending && (
        <Button
          text={t('bridgeRampPay.done')}
          onPress={() => dispatch(payAbandon())}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="bridgeramppay-done"
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  content: { paddingVertical: Spacing.Thick24 },
  body: { ...typeScale.bodyMedium, color: Colors.gray4, marginBottom: Spacing.Regular16 },
  stepTitle: { ...typeScale.titleSmall, color: Colors.black, marginBottom: Spacing.Small12 },
  label: { ...typeScale.labelSmall, color: Colors.gray4, marginBottom: Spacing.Smallest8 },
  input: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: Spacing.Smallest8,
    padding: Spacing.Small12,
  },
  amountInput: { ...typeScale.titleSmall },
  helper: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  helperError: { ...typeScale.bodySmall, color: Colors.error, marginTop: Spacing.Smallest8 },
  inputError: { borderColor: Colors.error },
  fieldError: { ...typeScale.bodySmall, color: Colors.errorDark, marginTop: Spacing.Smallest8 },
  box: {
    marginTop: Spacing.Regular16,
    padding: Spacing.Regular16,
    borderRadius: Spacing.Small12,
    backgroundColor: Colors.gray1,
  },
  countdown: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
    marginTop: Spacing.Regular16,
  },
  countdownExpired: { color: Colors.error },
  notice: { marginTop: Spacing.Regular16 },
  spinner: { marginVertical: Spacing.Regular16 },
  hashBlock: { marginTop: Spacing.Regular16, marginBottom: Spacing.Smallest8 },
  hash: { ...typeScale.bodyXSmall, color: Colors.gray4 },
  cta: { marginTop: Spacing.Thick24 },
  ctaSecondary: { marginTop: Spacing.Small12 },
})

export default BridgeRampPayScreen
