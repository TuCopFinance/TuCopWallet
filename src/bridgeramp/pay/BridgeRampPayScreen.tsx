import BigNumber from 'bignumber.js'
import type { TFunction } from 'i18next'
import React, { useEffect, useRef, useState } from 'react'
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
import { PayError, usePayState } from 'src/bridgeramp/pay/store'
import { fetchBridgeRampParty } from 'src/bridgeramp/saga'
import { bridgeRampPartySelector, bridgeRampPendingPaymentSelector } from 'src/bridgeramp/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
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
import RampStepBadge, { RampTitle } from 'src/fiatExchanges/RampStepBadge'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import { navigateBack } from 'src/navigator/NavigationService'
import { payStep } from 'src/fiatExchanges/rampSteps'

// Pay someone else's Bre-B key with the user's dollars (USDC on Celo):
//   recipient (key + name) -> directory check -> the payer confirms the holder
//   -> amount in dollars with a pesos estimate -> review with a 2-minute quote
//   -> USDC sent to the payment's address -> status until pesos arrive.
// Same party and session as the ramp. Gated like the USDC withdraw, which
// is the same money movement with the user's own key.
function BridgeRampPayScreen() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const enabled = getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)
  const party = useSelector(bridgeRampPartySelector)
  const partyReady = party.status === 'loaded' && !!party.value && partyCanTransact(party.value)
  const pay = usePayState()
  const pending = useSelector(bridgeRampPendingPaymentSelector)
  // Every entry (Enviar, Mis ordenes, deep links) lands here: the wallet is unlocked before
  // any signed read (party, limits, resume, poll).
  const { status: unlockStatus, retry: retryUnlock } = useRampUnlock('rampProviders.pinReason.pay')
  const unlocked = unlockStatus === 'unlocked'
  const clientLimits = useClientLimitsState('direct', enabled && unlocked).limits
  const started = useRef(false)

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
  // payment); a payment on its way keeps its state.
  useEffect(
    () => () => {
      dispatch(payAbandon())
    },
    []
  )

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
  } else if (unlockStatus === 'cancelled') {
    content = (
      <View style={styles.pinCancelled} testID="bridgeramppay-pin-cancelled">
        <InLineNotification
          variant={NotificationVariant.Info}
          title={t('bridgeRampPay.pinCancelled.title')}
          description={t('bridgeRampPay.pinCancelled.body')}
        />
        <Button
          text={t('rampOrders.pinRequired.cta')}
          onPress={retryUnlock}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="bridgeramppay-pin-cancelled/EnterPin"
        />
        <Button
          text={t('goBack')}
          onPress={navigateBack}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          testID="bridgeramppay-pin-cancelled/Back"
        />
      </View>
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
      case 'verifying':
        content = <RecipientStep />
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

  return (
    <Screen
      edges={['bottom']}
      padding="Thick24"
      keyboardAware
      scroll
      contentContainerStyle={styles.content}
    >
      <RampTitle action="pay" style={styles.title} />
      <RampStepBadge
        action="pay"
        step={enabled && !pay.unavailable && unlocked && partyReady ? payStep(pay.step) : null}
      />
      <Text style={styles.body}>{t('bridgeRampPay.explainer')}</Text>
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

function RecipientStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const [key, setKey] = useState('')
  const [name, setName] = useState('')
  const verifying = pay.step === 'verifying'
  const nameOk = isValidOwnerName(name)
  const canContinue = key.trim().length > 0 && nameOk && !verifying

  return (
    <View testID="bridgeramppay-recipient">
      <Text style={styles.stepTitle}>{t('bridgeRampPay.recipient.title')}</Text>
      <Text style={styles.label}>{t('bridgeRampPay.recipient.keyLabel')}</Text>
      <TextInput
        style={styles.input}
        value={key}
        onChangeText={setKey}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!verifying}
        placeholder={t('bridgeRampPay.recipient.keyPlaceholder')}
        placeholderTextColor={Colors.gray3}
        testID="bridgeramppay-key-input"
      />
      <Text style={[styles.label, styles.fieldGap]}>{t('bridgeRampPay.recipient.nameLabel')}</Text>
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        autoCapitalize="words"
        editable={!verifying}
        placeholder={t('bridgeRampPay.recipient.namePlaceholder')}
        placeholderTextColor={Colors.gray3}
        testID="bridgeramppay-name-input"
      />
      <Text style={styles.helper}>{t('bridgeRampPay.recipient.nameHelper')}</Text>
      {verifying && (
        <View style={styles.inlineStatus}>
          <ActivityIndicator color={Colors.primary} />
          <Text style={styles.helper}>{t('bridgeRampPay.recipient.verifying')}</Text>
        </View>
      )}
      <ErrorNotice scopes={['recipient', 'tracking']} />
      <Button
        text={t('bridgeRampPay.continue')}
        onPress={() =>
          dispatch(
            payRegisterRecipient({ breBKey: key, ownerName: name, idempotencyKey: uuidv4() })
          )
        }
        disabled={!canContinue}
        showLoading={verifying}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-recipient-continue"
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

function useSecondsLeft(quote: PayQuote | null): number {
  const compute = () =>
    quote ? Math.max(0, Math.floor((new Date(quote.expires_at).getTime() - Date.now()) / 1000)) : 0
  const [seconds, setSeconds] = useState(compute)
  useEffect(() => {
    setSeconds(compute())
    const timer = setInterval(() => setSeconds(compute()), 1000)
    return () => clearInterval(timer)
  }, [quote?.id])
  return seconds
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
  const secondsLeft = useSecondsLeft(quote)
  const expired = secondsLeft <= 0
  const fees = sumFees(quote)
  const mm = Math.floor(secondsLeft / 60)
  const ss = String(secondsLeft % 60).padStart(2, '0')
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
          : t('bridgeRampPay.review.expiresIn', { time: `${mm}:${ss}` })}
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
  pinCancelled: { gap: Spacing.Regular16 },
  title: { ...typeScale.titleMedium, color: Colors.black, marginBottom: Spacing.Small12 },
  body: { ...typeScale.bodyMedium, color: Colors.gray4, marginBottom: Spacing.Regular16 },
  stepTitle: { ...typeScale.titleSmall, color: Colors.black, marginBottom: Spacing.Small12 },
  label: { ...typeScale.labelSmall, color: Colors.gray4, marginBottom: Spacing.Smallest8 },
  fieldGap: { marginTop: Spacing.Regular16 },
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
  inlineStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
    marginTop: Spacing.Regular16,
  },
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
