import BigNumber from 'bignumber.js'
import { rampLossMoneyLabel } from 'src/bridgeramp/priceRefusal'
import { DetailLine, lossRowLabel, ReviewDetails } from 'src/swap/ReviewDetails'
import { LossCheck, LossNotice } from 'src/swap/LossAcceptance'
import { SWAP_LOSS_TIERS } from 'src/swap/priceLimits'
import { LossOffer, offerAtQuoteCost, showsPriceCost } from 'src/swap/quoteGuards'
import type { TFunction } from 'i18next'
import Clipboard from '@react-native-clipboard/clipboard'
import { useNavigation } from '@react-navigation/native'
import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { v4 as uuidv4 } from 'uuid'
import { partyCanTransact } from 'src/bridgeramp/api'
import { PartySection, Row, withSupportCode } from 'src/bridgeramp/BridgeRampWithdraw'
import { copLabel, usdBalanceLabel, usdLabel } from 'src/bridgeramp/display'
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
import {
  getPayState,
  PayError,
  PayFunding,
  PayProblem,
  PayStep,
  resetPayState,
  updatePayState,
  usePayState,
} from 'src/bridgeramp/pay/store'
import { fetchBridgeRampParty } from 'src/bridgeramp/saga'
import {
  bridgeRampPartySelector,
  bridgeRampPendingPaymentSelector,
  bridgeRampSavedPayeesSelector,
} from 'src/bridgeramp/selectors'
import { BridgeRampSavedPayee } from 'src/bridgeramp/slice'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InfoBottomSheet from 'src/components/InfoBottomSheet'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import NumberedSteps from 'src/components/NumberedSteps'
import {
  COPM_SWAP_FEE_BUFFER_USDC,
  COPM_TO_USDC_SLIPPAGE_PERCENTAGE,
} from 'src/swap/copmToExactUsdc'
import AmountKeypad from 'src/components/AmountKeypad'
import { SMALL_SCREEN_HEIGHT } from 'src/components/NumberKeypad'
import Screen from 'src/components/Screen'
import { showToast } from 'src/components/showToast'
import StateCard from 'src/components/StateCard'
import StatusTimeline from 'src/components/StatusTimeline'
import TextButton from 'src/components/TextButton'
import Touchable from 'src/components/Touchable'
import CopyIcon from 'src/icons/actions/CopyIcon'
import Help from 'src/icons/settings/Help'
import InfoIcon from 'src/icons/status/InfoIcon'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { formatHourMinute, formatShortDayMonth } from 'src/utils/time'
import { walletAddressSelector } from 'src/web3/selectors'
import StepProgress from 'src/components/StepProgress'
import MaxAmountButton from 'src/components/MaxAmountButton'
import { unformatNumberForProcessing } from 'src/components/TokenEnterAmount'
import EnterAmountOptions from 'src/send/EnterAmountOptions'
import { ExchangeTokenRow } from 'src/swap/ExchangeTokenSheet'
import { getTokenDisplayName } from 'src/tokens/utils'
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
import { isIdentityRateLimited, useIdentityLimitLock } from 'src/tucopramp/identityLimit'
import IdentityLimitNotice from 'src/tucopramp/IdentityLimitNotice'
import { serviceErrorCopy } from 'src/tucopramp/serviceErrors'
import { CLIENT_LIMIT_EXCEEDED } from 'src/tucopramp/clientLimitErrors'
import { useTokenInfo } from 'src/tokens/hooks'
import ClientLevelCard from 'src/tucopramp/ClientLevelCard'
import networkConfig from 'src/web3/networkConfig'
import RampPinCancelled from 'src/fiatExchanges/RampPinCancelled'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import {
  formatSecondsLeft,
  useQuoteDeadline,
  useSecondsLeft,
} from 'src/fiatExchanges/quoteDeadline'
import { payStep } from 'src/fiatExchanges/rampSteps'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { isValidBreBKey } from 'src/tucopramp/validation'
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

// Steps before any money moved: with the pay gate off none of them opens.
const NEW_PAYMENT_STEPS = new Set<PayStep>([
  'recipient',
  'name',
  'verifying',
  'confirm_recipient',
  'funding',
  'amount',
  'review',
])

function BridgeRampPayScreen() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  const partyReady = party.status === 'loaded' && !!party.value && partyCanTransact(party.value)
  const pay = usePayState()
  useMoneyFlowLeaving({
    sending: pay.step === 'sending',
    moved: pay.step === 'tracking' || pay.step === 'done',
  })
  const pending = useSelector(bridgeRampPendingPaymentSelector)
  const started = useRef(false)
  // The gate stops new payments only: one already made is resumed (`started` is still false
  // then) and keeps its status on screen.
  const enabled =
    getFeatureGate(StatsigFeatureGates.SHOW_BREB_PAYMENTS) ||
    !NEW_PAYMENT_STEPS.has(pay.step) ||
    (!!pending && !started.current)
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  const copmToken = useTokenInfo(networkConfig.copmTokenId)
  // Only on a fresh start: a payment being resumed or tracked never stops here.
  // Pesos can pay too, so only a wallet with neither stops.
  const needsUsdc =
    pay.step === 'recipient' &&
    !pending &&
    !!usdcToken &&
    usdcToken.balance.isZero() &&
    !copmToken?.balance.gt(0)
  // Every entry (Enviar, Mis ordenes, deep links) lands here: the wallet is unlocked before
  // any signed read (party, limits, resume, poll).
  const { status: unlockStatus, retry: retryUnlock } = useRampUnlock('rampProviders.pinReason.pay')
  const unlocked = unlockStatus === 'unlocked'
  const clientLimits = useClientLimitsState('direct', enabled && unlocked).limits
  const unlockedRef = useRef(false)
  unlockedRef.current = unlocked

  useEffect(() => {
    // With the pay gate off and no payment under way nothing is fetched or polled.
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

  // Back goes one step back on every step, keeping what was typed.
  const navigation = useNavigation()
  const hasBack = !!stepBack(pay)
  const goBack = () => {
    const target = stepBack(getPayState())
    if (!target) return false
    updatePayState({ ...target, error: null })
    return true
  }
  useBackHandler(goBack, [])
  useLayoutEffect(() => {
    if (!hasBack) return
    navigation.setOptions({
      gestureEnabled: false,
      headerLeft: () => <BackButton onPress={goBack} testID={`bridgeramppay-${pay.step}-back`} />,
    })
    return () => {
      navigation.setOptions({ gestureEnabled: true, headerLeft: headerWithBackButton.headerLeft })
    }
  }, [navigation, hasBack, pay.step])

  const recipientError =
    pay.step === 'recipient' && pay.error?.scope === 'recipient' ? pay.error.code : null
  const stateCard =
    recipientError === 'directory_no_match' ||
    (!!recipientError && NO_RESPONSE_CODES.has(recipientError))

  let content: React.ReactNode
  if (!enabled || pay.unavailable) {
    content = <UnavailableState />
  } else if (!unlocked) {
    content = (
      <ActivityIndicator size="large" color={Colors.primary} testID="bridgeramppay-unlocking" />
    )
  } else if (!partyReady) {
    content = <IdentityGate />
  } else if (needsUsdc) {
    content = <NoUsdcState />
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
      case 'funding':
        content = <FundingStep />
        break
      case 'amount':
        content = <AmountStep />
        break
      case 'review':
        content = <ReviewStep />
        break
      case 'problem':
        content = <ProblemStep />
        break
      default:
        content = <StatusStep />
    }
  }

  const step =
    enabled && !pay.unavailable && unlocked && partyReady && !stateCard && !needsUsdc
      ? payStep(pay.step, pay.fundingSkipped)
      : null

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
      padding="Regular16"
      keyboardAware={pay.step !== 'amount' && pay.step !== 'review'}
      scroll={pay.step !== 'amount' && pay.step !== 'review'}
      contentContainerStyle={
        pay.step === 'amount' || pay.step === 'problem' || pay.step === 'review'
          ? styles.contentTight
          : styles.content
      }
    >
      {!!step && <StepProgress step={step.step} totalSteps={step.total} />}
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
  const serviceCopy = serviceErrorCopy(t, error.code)
  if (serviceCopy) return withSupportCode(t, serviceCopy, error.requestId)
  const message = t(`bridgeRampPay.errors.${error.code}`, {
    defaultValue: t('bridgeRampPay.errors.generic', { code: error.code }),
    min: usdLabel(range.min),
    max: usdLabel(range.max),
    limit: error.limit ?? '',
  })
  const limitDetail =
    error.code === 'pay_limit_exceeded' && error.check
      ? `\n${t(`bridgeRampPay.limitChecks.${error.check}`, { defaultValue: '' })}`
      : ''
  return withSupportCode(t, `${message}${limitDetail}`.trim(), error.requestId)
}

// With Pesos unavailable, what the Dolares held can pay alone, in pesos at the last rate
// (after fees), within the range and rounded down to thousands. Null when the offer would
// fall below the minimum.
const DOLLARS_ONLY_MARGIN = 0.99

export function dollarsOnlyMaxCop(
  usdcBalance: BigNumber,
  effectiveRate: string | null | undefined,
  range: UsdcRange
): BigNumber | null {
  if (!effectiveRate || !new BigNumber(effectiveRate).gt(0)) return null
  const usdc = BigNumber.min(usdcBalance, range.max)
  if (usdc.lt(range.min)) return null
  // The rate comes from a quote for another amount; 1% off keeps a fixed fee from making
  // this offer a few Pesos more than the Dollars can really pay.
  const cop = usdc
    .times(effectiveRate)
    .times(DOLLARS_ONLY_MARGIN)
    .div(1000)
    .integerValue(BigNumber.ROUND_FLOOR)
    .times(1000)
  // Just above the minimum, the margin and rounding can push the offer under it.
  return cop.div(effectiveRate).lt(range.min) ? null : cop
}

// Refused for the price of the Pesos: what the Dolares held can pay is offered too.
const PRICE_REFUSAL_PAY_CODES: readonly string[] = [
  'copm_too_large',
  'copm_loss_too_large',
  'copm_no_good_price',
]

function usePayLossTokens() {
  return {
    copmToken: useTokenInfo(networkConfig.copmTokenId),
    usdcToken: useTokenInfo(networkConfig.usdcTokenId),
  }
}

// Over 5% with Pesos: the notice and the checkbox; accepting asks for the quote again.
function PayLossAccept({ onAccept }: { onAccept(offer: LossOffer): void }) {
  const { copmLossOffer, copmLossChanged } = usePayState()
  const { copmToken, usdcToken } = usePayLossTokens()
  if (!copmLossOffer) return null
  return (
    <View style={styles.lossBlock}>
      <LossNotice
        offer={copmLossOffer}
        changed={copmLossChanged}
        sellToken={copmToken}
        buyToken={usdcToken}
        testID="bridgeramppay-loss-notice"
      />
      <LossCheck
        offer={copmLossOffer}
        accepted={false}
        sellToken={copmToken}
        buyToken={usdcToken}
        onAccept={onAccept}
        onUnaccept={() => undefined}
        testID="bridgeramppay-loss"
      />
    </View>
  )
}

// The review keeps the box ticked on the figure of this quote. Unticking goes back to the amount.
function AcceptedLossCheck({ accepted }: { accepted: LossOffer }) {
  const { copmPriceCost } = usePayState()
  const { copmToken, usdcToken } = usePayLossTokens()
  return (
    <View style={styles.lossBlock}>
      <LossCheck
        offer={offerAtQuoteCost(accepted, copmPriceCost)}
        accepted
        sellToken={copmToken}
        buyToken={usdcToken}
        onAccept={(next) => updatePayState({ copmAcceptedLoss: next })}
        onUnaccept={() =>
          updatePayState({ copmAcceptedLoss: null, step: 'amount', quote: null, error: null })
        }
        testID="bridgeramppay-loss"
      />
    </View>
  )
}

function ErrorNotice({ scopes }: { scopes: PayError['scope'][] }) {
  const { t } = useTranslation()
  const { error, effectiveRate } = usePayState()
  const range = useUsdcRange('pay')
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  if (!error || !scopes.includes(error.scope)) return null
  const dollarsMax =
    error.code === 'copm_unavailable' || PRICE_REFUSAL_PAY_CODES.includes(error.code)
      ? dollarsOnlyMaxCop(usdcToken?.balance ?? new BigNumber(0), effectiveRate, range)
      : null
  const message = payErrorMessage(t, error, range)
  return (
    <InLineNotification
      variant={
        isIdentityRateLimited(error.code) ? NotificationVariant.Warning : NotificationVariant.Error
      }
      description={
        dollarsMax
          ? `${message}\n${t('bridgeRampPay.errors.copm_unavailable_dollars', { amount: copLabel(dollarsMax) })}`
          : message
      }
      style={styles.notice}
      testID={`bridgeramppay-error-${error.code}`}
    />
  )
}

// ---------------------------------------------------------------------------
// Pre-checks before the steps (unavailable > identity > no USDC). They only read state
// that is already loaded; none of them signs anything.

function UnavailableState() {
  const { t } = useTranslation()
  return (
    <View testID="bridgeramppay-unavailable">
      <StateCard
        variant="info"
        title={t('bridgeRampPay.unavailable.title')}
        subtitle={t('bridgeRampPay.unavailable.body')}
      />
      <Button
        text={t('bridgeRampPay.done')}
        onPress={navigateBack}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-unavailable-done"
      />
    </View>
  )
}

function IdentityGate() {
  const { t } = useTranslation()
  const party = useSelector(bridgeRampPartySelector)
  const [started, setStarted] = useState(false)
  const needsIdentity = party.status === 'loaded' && (party.needsOnboarding || !party.value)
  // Loading, load errors and pending or rejected checks keep today's party section.
  if (!needsIdentity || started) return <PartySection />
  return (
    <View testID="bridgeramppay-identity">
      <Text style={styles.stepTitle}>{t('bridgeRampPay.identity.title')}</Text>
      <Text style={styles.body}>{t('bridgeRampPay.identity.body')}</Text>
      <NumberedSteps
        steps={[
          t('bridgeRampPay.identity.step1'),
          t('bridgeRampPay.identity.step2'),
          t('bridgeRampPay.identity.step3'),
        ]}
        testID="bridgeramppay-identity-steps"
      />
      <Button
        text={t('bridgeRampPay.identity.cta')}
        onPress={() => setStarted(true)}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-identity-start"
      />
      <Button
        text={t('bridgeRampPay.notNow')}
        onPress={navigateBack}
        type={BtnTypes.SECONDARY}
        size={BtnSizes.FULL}
        style={styles.ctaSecondary}
        testID="bridgeramppay-identity-later"
      />
    </View>
  )
}

function NoUsdcState() {
  const { t } = useTranslation()
  const canSwap = getFeatureGate(StatsigFeatureGates.SHOW_SWAP)
  const usdt = useTokenInfo(networkConfig.usdtTokenId)
  const usdm = useTokenInfo(networkConfig.usdmTokenId)
  // Another dollar coin with balance goes first; otherwise the user changes Pesos.
  const fromToken = [usdt, usdm]
    .filter((token) => !!token && token.balance.gt(0))
    .sort((a, b) => b!.balance.comparedTo(a!.balance))[0]
  const fromTokenId = fromToken?.tokenId ?? networkConfig.copmTokenId
  const from = fromToken
    ? t('bridgeRampPay.noUsdc.fromDollars', {
        name: getTokenDisplayName(fromToken.symbol),
        symbol: fromToken.symbol,
      })
    : t('bridgeRampPay.noUsdc.fromPesos')
  return (
    <View testID="bridgeramppay-no-usdc">
      <Text style={styles.stepTitle}>{t('bridgeRampPay.noUsdc.title')}</Text>
      <Text style={styles.body}>{t('bridgeRampPay.noUsdc.body')}</Text>
      {canSwap && (
        <NumberedSteps
          steps={[t('bridgeRampPay.noUsdc.step1', { from }), t('bridgeRampPay.noUsdc.step2')]}
          testID="bridgeramppay-no-usdc-steps"
        />
      )}
      {fromToken && canSwap ? (
        <Button
          text={t('bridgeRampPay.noUsdc.cta', { from })}
          onPress={() =>
            navigate(Screens.SwapScreenWithBack, {
              fromTokenId,
              toTokenId: networkConfig.usdcTokenId,
              returnTo: Screens.BridgeRampPay,
            })
          }
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="bridgeramppay-no-usdc-swap"
        />
      ) : (
        <Button
          text={t('bridgeRampPay.noUsdc.topUp')}
          onPress={navigateToDeposit}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="bridgeramppay-no-usdc-topup"
        />
      )}
      <Button
        text={t('bridgeRampPay.notNow')}
        onPress={navigateBack}
        type={BtnTypes.SECONDARY}
        size={BtnSizes.FULL}
        style={styles.ctaSecondary}
        testID="bridgeramppay-no-usdc-later"
      />
    </View>
  )
}

// ---------------------------------------------------------------------------

function verifyKey(dispatch: ReturnType<typeof useDispatch>) {
  const { breBKey, ownerName } = getPayState()
  dispatch(payRegisterRecipient({ breBKey, ownerName, idempotencyKey: uuidv4() }))
}

function KeyStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const walletAddress = useSelector(walletAddressSelector)
  const savedPayees = useSelector(bridgeRampSavedPayeesSelector)
  const payees = useMemo(
    () => savedPayees.filter((payee) => payee.walletAddress === walletAddress?.toLowerCase()),
    [savedPayees, walletAddress]
  )
  const range = useUsdcRange('pay')
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? payees : payees.slice(0, SAVED_PAYEES_SHOWN)
  const keyError = pay.error?.scope === 'recipient' ? pay.error : null
  const canContinue = pay.breBKey.trim().length > 0
  const onContinue = () => {
    if (!isValidBreBKey(pay.breBKey)) {
      updatePayState({ error: { scope: 'recipient', code: 'invalid_bre_b_key' } })
      return
    }
    updatePayState({ step: 'name', error: null })
  }

  return (
    <View testID="bridgeramppay-recipient">
      <Text style={styles.stepTitle}>{t('bridgeRampPay.key.title')}</Text>
      {payees.length > 0 && (
        <View style={styles.saved} testID="bridgeramppay-saved">
          <Text style={styles.sectionLabel}>{t('sendFlow.recipient.saved')}</Text>
          {shown.map((payee) => (
            <PayeeRow
              key={`${payee.walletAddress}:${payee.key}`}
              payee={payee}
              onPress={() => {
                // A saved payee skips the name step, never the verification.
                updatePayState({ breBKey: payee.key, ownerName: payee.name, error: null })
                verifyKey(dispatch)
              }}
            />
          ))}
          {payees.length > SAVED_PAYEES_SHOWN && (
            <Text
              style={styles.link}
              onPress={() => setShowAll((all) => !all)}
              testID="bridgeramppay-saved-all"
            >
              {t(showAll ? 'bridgeRampPay.key.showLess' : 'bridgeRampPay.key.showAll')}
            </Text>
          )}
        </View>
      )}
      <Text style={styles.label}>
        {payees.length > 0
          ? t('bridgeRampPay.key.otherLabel')
          : t('bridgeRampPay.recipient.keyLabel')}
      </Text>
      <TextInput
        style={[styles.input, !!keyError && styles.inputError]}
        value={pay.breBKey}
        onChangeText={(breBKey) => updatePayState({ breBKey, error: null })}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={
          payees.length > 0
            ? t('bridgeRampPay.key.placeholder')
            : t('bridgeRampPay.recipient.keyPlaceholder')
        }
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
        onPress={onContinue}
        disabled={!canContinue}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-recipient-continue"
      />
    </View>
  )
}

const SAVED_PAYEES_SHOWN = 3

// Lists never show the full key.
function maskedKey(payee: BridgeRampSavedPayee): string {
  if (payee.keyMasked) return payee.keyMasked
  return payee.key.length > 4 ? `***${payee.key.slice(-4)}` : '***'
}

function PayeeRow({ payee, onPress }: { payee: BridgeRampSavedPayee; onPress: () => void }) {
  const { t, i18n } = useTranslation()
  const detail = payee.lastPaidUsdc
    ? t('bridgeRampPay.key.lastPaid', {
        amount: usdLabel(payee.lastPaidUsdc),
        date: formatShortDayMonth(payee.lastPaidAt, i18n),
      })
    : null
  const key = maskedKey(payee)
  return (
    <Touchable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${payee.name}, ${key}`}
      testID={`bridgeramppay-payee-${key}`}
    >
      <View style={styles.payeeRow}>
        <View style={styles.payeeInitial}>
          <Text style={styles.payeeInitialText}>{payee.name.charAt(0).toUpperCase()}</Text>
        </View>
        <View style={styles.payeeText}>
          <Text style={styles.payeeName} numberOfLines={1}>
            {payee.name}
          </Text>
          <Text style={styles.payeeDetail} numberOfLines={1}>
            {key}
          </Text>
          {!!detail && (
            <Text style={styles.payeeDetail} numberOfLines={1}>
              {detail}
            </Text>
          )}
        </View>
      </View>
    </Touchable>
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
        onPress={() => updatePayState({ step: 'recipient', destination: null, error: null })}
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

// First word of the holder's name, so titles stay on one line.
function firstName(pay: ReturnType<typeof usePayState>): string {
  const name = pay.destination?.holder?.name ?? pay.destination?.owner_name ?? ''
  return name.trim().split(/\s+/)[0] ?? ''
}

type LimitLine = { text: string; fix: { label: string; amount: string } | null }

// Limits are not shown before; they come back as a line after "Revisar" (client range check
// or the server's answer). The values are never hardcoded: server limit, else the live range.
function limitLine(
  t: TFunction,
  error: PayError | null,
  rangeError: 'min' | 'max' | null,
  range: UsdcRange
): LimitLine | null {
  // The amount is typed in dollars: only a dollar limit can fill it in.
  const inPesos = (asset?: string) => asset === 'COP'
  const label = (value: string | number, asset?: string) =>
    inPesos(asset) ? copLabel(value) : usdLabel(value)
  const min = (value: string | number, asset?: string) => ({
    text: t('bridgeRampPay.limit.min', { amount: label(value, asset) }),
    fix: inPesos(asset)
      ? null
      : { label: t('bridgeRampPay.limit.useMin'), amount: new BigNumber(value).toFixed() },
  })
  const max = (value: string | number, asset?: string) => ({
    text: t('bridgeRampPay.limit.max', { amount: label(value, asset) }),
    fix: inPesos(asset)
      ? null
      : { label: t('bridgeRampPay.limit.useMax'), amount: new BigNumber(value).toFixed() },
  })
  if (rangeError === 'min') return min(range.min)
  if (rangeError === 'max') return max(range.max)
  if (!error) return null
  if (error.code === 'amount_below_minimum') {
    return error.limit ? min(error.limit, error.limitAsset) : min(range.min)
  }
  if (error.code === 'pay_limit_exceeded' && error.check === 'per_operation') {
    return error.limit ? max(error.limit, error.limitAsset) : max(range.max)
  }
  if (error.code === 'pay_limit_exceeded' && error.check === 'integrator_day' && error.limit) {
    return {
      text: t('bridgeRampPay.limit.day', { amount: label(error.limit, error.limitAsset) }),
      fix: null,
    }
  }
  return null
}

const PERCENT_DECIMALS = 6

export function stepBack(
  pay: ReturnType<typeof getPayState>
): Parameters<typeof updatePayState>[0] | null {
  if (pay.busy) return null
  switch (pay.step) {
    case 'name':
      return { step: 'recipient' }
    case 'confirm_recipient':
      return { step: 'name', destination: null }
    case 'funding':
      return { step: 'confirm_recipient' }
    case 'amount':
      return { step: pay.fundingSkipped ? 'confirm_recipient' : 'funding' }
    case 'review':
      return { step: 'amount', quote: null }
    default:
      return null
  }
}

function FundingStep() {
  const { t } = useTranslation()
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  const copmToken = useTokenInfo(networkConfig.copmTokenId)
  const [howOpen, setHowOpen] = useState(false)
  const pick = (funding: PayFunding) =>
    updatePayState({
      funding,
      step: 'amount',
      error: null,
      copmLossOffer: null,
      copmAcceptedLoss: null,
      copmLossChanged: false,
    })
  return (
    <View testID="bridgeramppay-funding">
      <Text style={styles.stepTitle}>{t('bridgeRampPay.funding.title')}</Text>
      {!!copmToken && (
        <ExchangeTokenRow
          token={copmToken}
          sub={t('available')}
          onPress={() => pick('copm')}
          disabled={!copmToken.balance.gt(0) || !copmToken.priceUsd?.gt(0)}
          boxed
          testID="bridgeramppay-funding-pesos"
        />
      )}
      {!!usdcToken && (
        <ExchangeTokenRow
          token={usdcToken}
          sub={t('available')}
          onPress={() => pick('usdc')}
          disabled={!usdcToken.balance.gt(0)}
          boxed
          testID="bridgeramppay-funding-dollars"
        />
      )}
      <Touchable
        onPress={() => setHowOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={t('bridgeRampPay.funding.howItWorks')}
        style={styles.howLink}
        testID="bridgeramppay-funding-how"
      >
        <View style={styles.howLinkRow}>
          <Help size={16} color={Colors.primary} />
          <Text style={styles.howLinkText}>{t('bridgeRampPay.funding.howItWorks')}</Text>
        </View>
      </Touchable>
      <InfoBottomSheet
        isVisible={howOpen}
        onDismiss={() => setHowOpen(false)}
        title={t('bridgeRampPay.funding.howItWorks')}
        body={t('bridgeRampPay.funding.body')}
        testID="bridgeramppay-funding-how-sheet"
      />
    </View>
  )
}

// Pesos the swap will take for the USDC the wallet lacks, with the swap's
// slippage on top. An estimate: the exact COPm is sized when paying.
export function pesosForMissingUsdc(
  usdc: BigNumber.Value,
  usdcBalance: BigNumber,
  copmPriceUsd: BigNumber | null | undefined
): { missing: BigNumber; pesos: BigNumber | null } {
  const missing = BigNumber.max(new BigNumber(usdc).minus(usdcBalance), 0)
  if (missing.isZero()) return { missing, pesos: new BigNumber(0) }
  if (!copmPriceUsd || !copmPriceUsd.gt(0)) return { missing, pesos: null }
  const slippage = new BigNumber(COPM_TO_USDC_SLIPPAGE_PERCENTAGE).div(100).plus(1)
  return {
    missing,
    pesos: missing
      .plus(COPM_SWAP_FEE_BUFFER_USDC)
      .div(copmPriceUsd)
      .times(slippage)
      .integerValue(BigNumber.ROUND_CEIL),
  }
}

function PesosLine({ usdc, testID }: { usdc: BigNumber.Value; testID: string }) {
  const { t } = useTranslation()
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  const copmToken = useTokenInfo(networkConfig.copmTokenId)
  const usdcBalance = usdcToken?.balance ?? new BigNumber(0)
  const { missing, pesos } = pesosForMissingUsdc(usdc, usdcBalance, copmToken?.priceUsd)
  if (!pesos || missing.isZero()) return null
  const fromDollars = BigNumber.min(usdcBalance, usdc)
  return (
    <Text style={styles.helper} testID={testID}>
      {fromDollars.gt(0)
        ? t('bridgeRampPay.amount.pesosMixedLine', {
            dollars: usdLabel(fromDollars),
            pesos: copLabel(pesos),
          })
        : t('bridgeRampPay.amount.pesosLine', { pesos: copLabel(pesos) })}
    </Text>
  )
}

function AmountStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  // Processing format ("1234.5"), as the keypad works with it.
  const [amount, setAmount] = useState(pay.usdc ?? '')
  const [selected, setSelected] = useState<number | null>(null)
  const [rangeError, setRangeError] = useState<'min' | 'max' | null>(null)
  const copmToken = useTokenInfo(networkConfig.copmTokenId)
  const hasPesos = !!copmToken?.balance.gt(0)
  const funding: PayFunding = hasPesos ? pay.funding : 'usdc'
  const withPesos = funding === 'copm'
  const usdc = parseDollars(amount)
  const usdcBalance = usdcToken?.balance ?? new BigNumber(0)
  // With pesos the reach is the dollars held plus what the pesos buy after slippage.
  const pesosInDollars =
    withPesos && copmToken?.priceUsd?.gt(0)
      ? copmToken.balance
          .times(copmToken.priceUsd)
          .div(new BigNumber(COPM_TO_USDC_SLIPPAGE_PERCENTAGE).div(100).plus(1))
      : new BigNumber(0)
  const balance = usdcBalance.plus(
    BigNumber.max(pesosInDollars.minus(withPesos ? COPM_SWAP_FEE_BUFFER_USDC : 0), 0)
  )
  const range = useUsdcRange('pay')
  const exceedsBalance = !!usdc && new BigNumber(usdc).gt(balance)
  const estimate =
    usdc && pay.effectiveRate
      ? new BigNumber(usdc).times(pay.effectiveRate).integerValue(BigNumber.ROUND_FLOOR)
      : null
  const name = firstName(pay)
  const limit = limitLine(t, pay.error, rangeError, range)
  // Over 5% with an offer: the person may accept the loss instead of the refusal.
  const lossOffered =
    withPesos && pay.error?.code === 'copm_too_large' && !!pay.copmLossOffer && !pay.busy
  const pesosUnavailable =
    pay.error?.code === 'copm_unavailable' ||
    (!!pay.error && PRICE_REFUSAL_PAY_CODES.includes(pay.error.code))
  // "Ver limites" only with client levels active and a limit line or level refusal shown.
  const clientLimits = useContext(ClientLimitsContext)
  const [showLevel, setShowLevel] = useState(false)
  const canViewLimits = !!clientLimits && (!!limit || pay.error?.code === CLIENT_LIMIT_EXCEEDED)
  const reviewLocked = useIdentityLimitLock('direct')
  const canContinue = !!usdc && !exceedsBalance && !limit && !pay.busy && !reviewLocked
  // Small phones: the amount and its error stay visible above the keypad and Revisar.
  const small = useWindowDimensions().height < SMALL_SCREEN_HEIGHT
  // Pagar spends only USDC (plus Pesos when chosen), so the line says what can be paid, not
  // the user's whole Dolares.
  const availableText = withPesos
    ? small
      ? t('bridgeRampPay.amount.availableWithPesosShort', { amount: usdBalanceLabel(balance) })
      : t('bridgeRampPay.amount.availableWithPesos', { amount: usdBalanceLabel(balance) })
    : t('bridgeRampPay.amount.available', { amount: usdBalanceLabel(balance) })

  const changeAmount = (next: string) => {
    setAmount(next)
    setRangeError(null)
    setShowLevel(false)
    if (pay.error || pay.copmAcceptedLoss || pay.copmLossOffer) {
      updatePayState({
        error: null,
        copmLossOffer: null,
        copmAcceptedLoss: null,
        copmLossChanged: false,
      })
    }
  }

  const topScrollRef = useRef<ScrollView>(null)
  const amountText = (
    <Text
      style={[
        styles.amount,
        small && styles.amountSmall,
        (!!limit || exceedsBalance) && styles.amountError,
      ]}
      testID="bridgeramppay-amount-value"
    >
      {usdLabel(usdc ?? 0)}
    </Text>
  )
  // Short phones: while a message needs reading, the question and balance give their room to it.
  const hasMessage = exceedsBalance || !!limit || lossOffered || !!pay.error
  const estimateLines = (
    <>
      {!!estimate && !limit && !(small && exceedsBalance) && (
        <Text style={styles.helper} testID="bridgeramppay-estimate">
          {t('bridgeRampPay.amount.estimateLine', { name, amount: copLabel(estimate) })}
        </Text>
      )}
      {withPesos && !!usdc && !exceedsBalance && !limit && !pesosUnavailable && (
        <PesosLine usdc={usdc} testID="bridgeramppay-pesos-estimate" />
      )}
    </>
  )
  const levelCard = canViewLimits && showLevel && (
    <View
      onLayout={(event) => {
        if (small) topScrollRef.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: true })
      }}
    >
      <ClientLevelCard limits={clientLimits} services={['pay']} testID="bridgeramppay-level" />
    </View>
  )

  const selectPercentage = (percentage: number) => {
    setSelected(percentage)
    changeAmount(
      balance.times(percentage).decimalPlaces(PERCENT_DECIMALS, BigNumber.ROUND_DOWN).toFixed()
    )
  }

  const onReview = () => {
    if (!usdc) return
    if (!usdcInRange(usdc, range)) {
      setRangeError(new BigNumber(usdc).lt(range.min) ? 'min' : 'max')
      return
    }
    dispatch(payRequestQuote({ usdc, idempotencyKey: uuidv4() }))
  }

  return (
    <View style={styles.amountStep} testID="bridgeramppay-amount">
      {/* On short phones the question, balance and Max stay fixed: inside the top scroll
          they got squeezed out of view. */}
      {small && !hasMessage && (
        <Text style={styles.stepTitle} numberOfLines={2} testID="bridgeramppay-amount-title">
          {t('bridgeRampPay.amount.title', { name })}
        </Text>
      )}
      {small && !hasMessage && (
        <Text style={styles.helper} testID="bridgeramppay-available">
          {availableText}
        </Text>
      )}
      {small && (
        <View style={styles.availableRow}>
          <View style={styles.availableText}>{amountText}</View>
          <MaxAmountButton onPress={() => selectPercentage(1)} testID="bridgeramppay-max" />
        </View>
      )}
      {/* Short phones: the amount stays fixed and its messages scroll right under it, so a
          new error, limit or loss offer shows at the top of the scroll. */}
      <ScrollView
        ref={topScrollRef}
        style={styles.amountTop}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={small}
      >
        {!small && (
          <Text style={styles.stepTitle}>{t('bridgeRampPay.amount.title', { name })}</Text>
        )}
        {!small && (
          <>
            <Text style={styles.helper} testID="bridgeramppay-available">
              {availableText}
            </Text>
          </>
        )}
        {!small && levelCard}
        <View>
          {!small && amountText}
          {!small && estimateLines}
          {exceedsBalance && (
            <View style={styles.errorLine} testID="bridgeramppay-exceeds-balance">
              <Text style={[styles.fieldError, styles.errorLineText]}>
                {withPesos
                  ? t('bridgeRampPay.amount.overBalanceWithPesos', {
                      amount: usdBalanceLabel(balance),
                    })
                  : t('bridgeRampPay.amount.overBalance', { amount: usdBalanceLabel(balance) })}
              </Text>
              <Text
                style={[styles.link, styles.noShrink]}
                numberOfLines={1}
                onPress={() =>
                  changeAmount(
                    balance.decimalPlaces(PERCENT_DECIMALS, BigNumber.ROUND_DOWN).toFixed()
                  )
                }
                testID="bridgeramppay-use-balance"
              >
                {t('sendFlow.amount.useMax')}
              </Text>
            </View>
          )}
          {!!limit && (
            <View style={styles.limitRow} testID="bridgeramppay-limit">
              <Text style={styles.fieldError}>{limit.text}</Text>
            </View>
          )}
        </View>
        <View>
          {!limit && lossOffered && (
            <PayLossAccept
              onAccept={(offer) => {
                updatePayState({ copmAcceptedLoss: offer, copmLossOffer: null, error: null })
                if (usdc) dispatch(payRequestQuote({ usdc, idempotencyKey: uuidv4() }))
              }}
            />
          )}
          {!limit && !lossOffered && (
            <ErrorNotice scopes={['estimate', 'quote', 'payment', 'send']} />
          )}
          <IdentityLimitNotice
            group="direct"
            hidden={!limit && isIdentityRateLimited(pay.error?.code)}
            style={styles.notice}
          />
          {(!!limit?.fix || canViewLimits) && (
            <View style={styles.limitActions}>
              {!!limit?.fix && (
                <Touchable
                  style={styles.viewLimits}
                  onPress={() => limit.fix && changeAmount(limit.fix.amount)}
                  accessibilityRole="button"
                  testID="bridgeramppay-limit-fix"
                >
                  <Text style={styles.viewLimitsText}>{limit.fix.label}</Text>
                </Touchable>
              )}
              {canViewLimits && (
                <Touchable
                  style={styles.viewLimits}
                  onPress={() => setShowLevel((shown) => !shown)}
                  accessibilityRole="button"
                  testID="bridgeramppay-view-limits"
                >
                  <Text style={styles.viewLimitsText}>{t('bridgeRampPay.limit.viewLimits')}</Text>
                </Touchable>
              )}
            </View>
          )}
          {small && estimateLines}
        </View>
        {small && levelCard}
      </ScrollView>
      <View style={styles.amountSpacer} />
      {!small && (
        <EnterAmountOptions
          inline
          onPressAmount={selectPercentage}
          selectedAmount={selected}
          flow="pay"
          testID="bridgeramppay-amount-options"
        />
      )}
      <AmountKeypad
        amount={amount}
        onChange={(formatted) => {
          setSelected(null)
          changeAmount(unformatNumberForProcessing(formatted))
        }}
        allowDecimal
        compact
        testID="bridgeramppay-keypad"
      />
      <Button
        text={t('review')}
        onPress={onReview}
        disabled={!canContinue}
        showLoading={pay.busy}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.amountCta}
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

function ReviewRow({
  label,
  value,
  detail,
  muted,
  onInfo,
  infoLabel,
  valueFirst,
  testID,
}: {
  label: string
  value: string
  detail?: string | null
  muted?: boolean
  // When label and value do not fit on one line, the value goes under the label whole.
  valueFirst?: boolean
  onInfo?: () => void
  infoLabel?: string
  testID: string
}) {
  return (
    <View style={[styles.reviewRow, valueFirst && styles.reviewRowWrap]} testID={testID}>
      {onInfo ? (
        <Touchable
          onPress={onInfo}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={infoLabel}
          testID={`${testID}-info`}
        >
          <View style={styles.reviewLabelRow}>
            <Text style={styles.reviewLabel}>{label}</Text>
            <InfoIcon size={16} color={Colors.gray4} />
          </View>
        </Touchable>
      ) : (
        <Text style={styles.reviewLabel}>{label}</Text>
      )}
      <View style={valueFirst ? styles.reviewValueFirst : styles.reviewValue}>
        <Text style={[styles.reviewValueText, muted && styles.muted]}>{value}</Text>
        {!!detail && <Text style={styles.reviewDetail}>{detail}</Text>}
      </View>
    </View>
  )
}

function PayWithRow({ usdc }: { usdc: string }) {
  const { t } = useTranslation()
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  const copmToken = useTokenInfo(networkConfig.copmTokenId)
  const usdcBalance = usdcToken?.balance ?? new BigNumber(0)
  const { missing, pesos } = pesosForMissingUsdc(usdc, usdcBalance, copmToken?.priceUsd)
  if (missing.isZero()) return null
  return (
    <ReviewRow
      label={t('bridgeRampPay.review.payWith')}
      value={
        pesos
          ? t('bridgeRampPay.review.payWithPesos', { pesos: copLabel(pesos) })
          : t('bridgeRampPay.noUsdc.fromPesos')
      }
      detail={t('bridgeRampPay.review.payWithPesosDetail')}
      testID="bridgeramppay-review-paywith"
    />
  )
}

function ReviewStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const sendLocked = useIdentityLimitLock('direct')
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
  const [showRate, setShowRate] = useState(false)
  const window = quote.settlement_time
  const toSend = quoteUsdcToSend(quote)
  const keyAndBank = [destination.key_masked, destination.holder?.bank]
    .filter(Boolean)
    .join(' \u00b7 ')
  // Under 740 pt what the person receives moves to the fixed footer, so it is never
  // scrolled away; the rest scrolls with the page above it.
  const small = useWindowDimensions().height < SMALL_SCREEN_HEIGHT
  const receiveRow = (testID: string) => (
    <ReviewRow
      label={t('bridgeRampPay.review.theyReceive')}
      onInfo={() => setShowRate(true)}
      infoLabel={t('bridgeRampPay.review.rate')}
      value={copLabel(quote.destination_amount.amount)}
      muted={expired}
      testID={testID}
    />
  )

  const copmCost =
    pay.funding === 'copm' && showsPriceCost(pay.copmPriceCost) ? pay.copmPriceCost : null
  const costRow = !!copmCost && (
    <ReviewRow
      label={t('swapFlow.review.loss')}
      value={lossRowLabel(t, copmCost)}
      testID="bridgeramppay-review-price-cost"
    />
  )

  return (
    <View style={styles.reviewStep} testID="bridgeramppay-review">
      {/* Pagar stays in a fixed footer; the details scroll above it on small phones. */}
      <ScrollView style={styles.reviewScroll} showsVerticalScrollIndicator={false}>
        <Text style={styles.stepTitle}>{t('bridgeRampPay.review.title')}</Text>
        <Text style={styles.body}>{t('sendFlow.review.irreversible')}</Text>
        {/* Above the details, so the fixed footer does not grow on small phones. */}
        <IdentityLimitNotice
          group="direct"
          hidden={isIdentityRateLimited(pay.error?.code)}
          style={styles.notice}
        />
        {expired && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('bridgeRampPay.review.expiredTitle')}
            description={t('bridgeRampPay.review.expired')}
            style={styles.notice}
            testID="bridgeramppay-expired"
          />
        )}
        {pay.funding === 'copm' &&
          !!pay.copmAcceptedLoss &&
          !!pay.copmPriceCost &&
          new BigNumber(pay.copmPriceCost.percent).gt(SWAP_LOSS_TIERS.acceptPercent) && (
            <AcceptedLossCheck accepted={pay.copmAcceptedLoss} />
          )}
        <View style={styles.box}>
          <ReviewRow
            label={t('bridgeRampPay.review.youSend')}
            value={usdLabel(toSend)}
            testID="bridgeramppay-review-send"
          />
          {/* On small phones the cost goes above the longer Pesos row so it shows without scrolling. */}
          {small && costRow}
          {pay.funding === 'copm' && <PayWithRow usdc={toSend} />}
          {!small && costRow}
          <ReviewRow
            label={t('bridgeRampPay.review.recipient')}
            value={destination.holder?.name ?? destination.owner_name ?? '-'}
            detail={keyAndBank}
            testID="bridgeramppay-review-recipient"
          />
          {!small && receiveRow('bridgeramppay-review-receive')}
          {/* No invented times: the row only shows when the quote brings the window. */}
          {window && (
            <ReviewRow
              label={t('bridgeRampPay.review.arrives')}
              value={t('bridgeRampPay.review.windowShort', {
                min: window.min_minutes,
                max: window.max_minutes,
              })}
              testID="bridgeramppay-review-arrives"
            />
          )}
          <ReviewDetails
            unmeasured={pay.funding === 'copm' && !copmCost}
            testID="bridgeramppay-review-details"
          >
            {!!copmCost && (
              <DetailLine
                label={t('swapFlow.review.lossAmount')}
                value={rampLossMoneyLabel(t, copmCost)}
                testID="bridgeramppay-review-loss-amount"
              />
            )}
            {fees.gt(0) && (
              <DetailLine
                label={t('swapFlow.review.rampCosts')}
                value={usdLabel(fees)}
                testID="bridgeramppay-review-fee"
              />
            )}
          </ReviewDetails>
        </View>
        <InfoBottomSheet
          isVisible={showRate}
          onDismiss={() => setShowRate(false)}
          title={t('bridgeRampPay.review.rate')}
          body={t('bridgeRampPay.review.rateValue', {
            rate: new BigNumber(quote.rate.value).toFormat(0),
          })}
          testID="bridgeramppay-review-rate"
        />
      </ScrollView>
      <View style={styles.reviewFooter}>
        {small && receiveRow('bridgeramppay-footer-receive')}
        {!expired && secondsLeft !== null && (
          <Text style={styles.countdown} testID="bridgeramppay-countdown">
            {t('bridgeRampPay.review.expiresIn', { time: formatSecondsLeft(secondsLeft) })}
          </Text>
        )}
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
            text={t('bridgeRampPay.review.cta', { amount: usdLabel(toSend) })}
            onPress={() => dispatch(paySend({ idempotencyKey: uuidv4() }))}
            disabled={pay.busy || sendLocked}
            showLoading={pay.busy}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            style={styles.cta}
            testID="bridgeramppay-send"
          />
        )}
        {small ? (
          <TextButton
            onPress={() => {
              dispatch(payAbandon())
              navigateBack()
            }}
            disabled={pay.busy}
            style={styles.cancelLink}
            containerStyle={styles.cancelLinkContainer}
            testID="bridgeramppay-review-cancel"
          >
            {t('cancel')}
          </TextButton>
        ) : (
          <Button
            text={t('cancel')}
            onPress={() => {
              dispatch(payAbandon())
              navigateBack()
            }}
            disabled={pay.busy}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.ctaSecondary}
            testID="bridgeramppay-review-cancel"
          />
        )}
      </View>
    </View>
  )
}

function StatusStep() {
  const { t, i18n } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const payment = pay.payment
  const pendingPayment = useSelector(bridgeRampPendingPaymentSelector)
  const outcome = pay.step === 'done' && payment ? paymentOutcome(payment) : null
  const state = pay.step === 'sending' ? 'sending' : (outcome ?? 'processing')
  const cop = payment?.destination_amount?.amount ?? pay.quote?.destination_amount.amount
  const reason = state === 'canceled' && payment?.error_code ? payment.error_code : null
  const usdcSent = pay.quote ? quoteUsdcToSend(pay.quote) : (pay.usdc ?? pendingPayment?.usdc)
  const amount = usdcSent ? usdLabel(usdcSent) : ''
  const name = firstName(pay)
  const fullName = pay.destination?.holder?.name ?? pay.destination?.owner_name ?? ''
  const createdAt = pendingPayment?.createdAt
  const window = pay.quote?.settlement_time ?? payment?.settlement_time

  const finish = () => {
    dispatch(payAbandon())
    navigateBack()
  }
  const doneButton = (primary: boolean) => (
    <Button
      text={t('bridgeRampPay.done')}
      onPress={finish}
      type={primary ? BtnTypes.PRIMARY : BtnTypes.SECONDARY}
      size={BtnSizes.FULL}
      style={primary ? styles.cta : styles.ctaSecondary}
      testID="bridgeramppay-done"
    />
  )

  if (state === 'sending') {
    const title = name
      ? t('bridgeRampPay.status.sending.title', { amount, name })
      : t('bridgeRampPay.status.sending.resumeTitle')
    if (pay.funding !== 'copm' || !pay.sendPhase) {
      return (
        <StateCard
          variant="loading"
          title={title}
          subtitle={t('bridgeRampPay.status.sending.body')}
          testID="bridgeramppay-status-sending"
        />
      )
    }
    const swapping = pay.sendPhase === 'swap'
    return (
      <View testID="bridgeramppay-status-sending">
        <StateCard
          variant="loading"
          title={name ? t('bridgeRampPay.status.sending.pesosTitle', { name }) : title}
          subtitle={t('bridgeRampPay.status.sending.body')}
        />
        <StatusTimeline
          steps={[
            {
              title: t('bridgeRampPay.status.sending.swapStep'),
              subtitle: null,
              state: swapping ? 'current' : 'done',
            },
            {
              title: t('bridgeRampPay.status.sending.sendStep', { amount }),
              subtitle: null,
              state: swapping ? 'pending' : 'current',
            },
          ]}
          testID="bridgeramppay-sending-timeline"
        />
      </View>
    )
  }

  if (state === 'processing') {
    const keyAndBank = [pay.destination?.key_masked, pay.destination?.holder?.bank]
      .filter(Boolean)
      .join(' \u00b7 ')
    return (
      <View testID="bridgeramppay-status-processing">
        <View style={styles.pillRow}>
          <Text style={styles.pill}>{t('bridgeRampPay.status.processing.pill')}</Text>
          {!!createdAt && (
            <Text style={styles.helperInline}>{formatHourMinute(createdAt, i18n)}</Text>
          )}
        </View>
        <Text style={styles.stepTitle}>{t('bridgeRampPay.status.processing.title')}</Text>
        <Text style={styles.body}>
          {t('bridgeRampPay.status.processing.body', { name, amount: cop ? copLabel(cop) : '' })}
        </Text>
        <StatusTimeline
          steps={[
            {
              title: t('bridgeRampPay.status.timeline.paid', { amount }),
              subtitle: createdAt ? formatHourMinute(createdAt, i18n) : null,
              state: 'done',
            },
            {
              title: t('bridgeRampPay.status.timeline.toBank'),
              subtitle: keyAndBank || null,
              state: 'current',
            },
            {
              title: t('bridgeRampPay.status.timeline.received'),
              subtitle: window
                ? t('bridgeRampPay.review.windowShort', {
                    min: window.min_minutes,
                    max: window.max_minutes,
                  })
                : null,
              state: 'pending',
            },
          ]}
          testID="bridgeramppay-timeline"
        />
        <ErrorNotice
          scopes={pay.error?.code === 'poll_timeout' ? ['send'] : ['send', 'tracking']}
        />
        {pay.error?.scope === 'tracking' && pay.error.code === 'poll_timeout' && (
          <InLineNotification
            variant={NotificationVariant.Info}
            description={t('bridgeRampPay.status.pollTimeout')}
            style={styles.notice}
            testID="bridgeramppay-poll-timeout"
          />
        )}
        {!!payment && (
          <Button
            text={t('bridgeRampPay.status.refresh')}
            onPress={() => dispatch(payPoll({ paymentId: payment.id, createdAt }))}
            disabled={pay.busy}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            style={styles.cta}
            testID="bridgeramppay-refresh"
          />
        )}
        <Button
          text={t('bridgeRampPay.done')}
          onPress={navigateBack}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.ctaSecondary}
          testID="bridgeramppay-leave"
        />
      </View>
    )
  }

  if (state === 'completed') {
    return (
      <View testID="bridgeramppay-status-completed">
        <StateCard
          variant="success"
          title={t('bridgeRampPay.status.completed.title', { amount })}
          subtitle={t('bridgeRampPay.status.completed.body', {
            name,
            amount: cop ? copLabel(cop) : '',
          })}
        />
        {doneButton(true)}
        {!!payment && (
          <Button
            text={t('sendFlow.success.viewTx')}
            onPress={() =>
              navigate(Screens.DirectOrderDetailScreen, { kind: 'pay', paymentId: payment.id })
            }
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.ctaSecondary}
            testID="bridgeramppay-view-order"
          />
        )}
      </View>
    )
  }

  if (state === 'refunded' || state === 'canceled') {
    const { breBKey, ownerName } = pay
    const canRetry = state === 'refunded' && !!breBKey.trim() && isValidOwnerName(ownerName)
    return (
      <View testID={`bridgeramppay-status-${state}`}>
        <StateCard
          variant="warning"
          title={t(`bridgeRampPay.status.${state}.title`)}
          subtitle={t(`bridgeRampPay.status.${state}.body`, {
            amount,
            when: createdAt ? formatShortDayMonth(createdAt, i18n) : '',
            name: fullName,
            key: pay.destination?.key_masked ?? '',
          })}
        >
          {!!reason && (
            <Text style={styles.cardNote}>
              {t(`bridgeRampPay.cancelReasons.${reason}`, {
                defaultValue: t('bridgeRampPay.cancelReasons.generic'),
              })}
            </Text>
          )}
        </StateCard>
        {canRetry && (
          <Button
            text={t('sendFlow.retry')}
            onPress={() => {
              // Back to the check of the same key and name; nothing is reused from the
              // refunded payment.
              dispatch(payAbandon())
              updatePayState({ breBKey, ownerName })
              verifyKey(dispatch)
            }}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            style={styles.cta}
            testID="bridgeramppay-retry-pay"
          />
        )}
        {doneButton(!canRetry)}
      </View>
    )
  }

  // failed
  return (
    <View testID="bridgeramppay-status-failed">
      <StateCard
        variant="error"
        title={t('bridgeRampPay.status.failed.title')}
        subtitle={t('bridgeRampPay.status.failed.body')}
      >
        {!!payment && (
          <View style={styles.orderBox}>
            <Text style={styles.label}>{t('bridgeRampPay.status.orderNumber')}</Text>
            <View style={styles.orderRow}>
              <Text
                style={styles.orderId}
                numberOfLines={1}
                adjustsFontSizeToFit
                selectable
                testID="bridgeramppay-order-id"
              >
                {payment.id}
              </Text>
              <Touchable
                onPress={() => {
                  Clipboard.setString(payment.id)
                  showToast({ message: t('bridgeRampPay.status.orderCopied') })
                }}
                accessibilityRole="button"
                accessibilityLabel={t('bridgeRampPay.status.copyOrder')}
                style={styles.copyButton}
                testID="bridgeramppay-copy-order"
              >
                <CopyIcon color={Colors.primary} />
              </Touchable>
            </View>
          </View>
        )}
      </StateCard>
      <Button
        text={t('help')}
        onPress={() =>
          navigate(Screens.SupportContact, payment ? { prefilledText: payment.id } : undefined)
        }
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramppay-help"
      />
      {doneButton(false)}
    </View>
  )
}

const PROBLEM_VARIANT: Record<PayProblem, 'error' | 'warning' | 'info'> = {
  swap_failed: 'error',
  in_dollars: 'warning',
  swap_pending: 'info',
  send_failed: 'error',
  lost: 'warning',
}

// One screen per way a payment can stop once money may move. It shows where
// the user is, also after a resume, with the server's code as the detail.
function ProblemStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const pay = usePayState()
  const range = useUsdcRange('pay')
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  const problem: PayProblem = pay.problem ?? 'send_failed'
  // A payment picked up after a restart has no recipient on this screen: it starts over.
  const resumed = !pay.destination
  const detail = pay.error ? payErrorMessage(t, pay.error, range) : null
  const leave = () => {
    dispatch(payAbandon())
    navigateBack()
  }
  const startOver = () => resetPayState()
  const toAmount = (funding?: PayFunding) =>
    resumed
      ? startOver()
      : updatePayState({
          step: 'amount',
          problem: null,
          error: null,
          ...(funding ? { funding } : {}),
        })
  const button = (text: string, onPress: () => void, primary: boolean, id: string) => (
    <Button
      key={id}
      text={text}
      onPress={onPress}
      type={primary ? BtnTypes.PRIMARY : BtnTypes.SECONDARY}
      size={BtnSizes.FULL}
      style={primary ? styles.problemCta : styles.ctaSecondary}
      testID={`bridgeramppay-problem-${id}`}
    />
  )
  const home = button(t('bridgeRampPay.problem.home'), leave, false, 'home')
  let buttons: React.ReactNode[]
  switch (problem) {
    case 'swap_failed':
      buttons = [
        button(t('sendFlow.retry'), () => toAmount(), true, 'retry'),
        !resumed && usdcToken?.balance.gt(0)
          ? button(
              t('bridgeRampPay.problem.payWithDollars'),
              () => toAmount('usdc'),
              false,
              'dollars'
            )
          : home,
      ]
      break
    case 'in_dollars':
      buttons = [
        button(
          t('bridgeRampPay.problem.payAgainWithDollars'),
          () => toAmount('usdc'),
          true,
          'again'
        ),
        button(t('bridgeRampPay.done'), leave, false, 'done'),
      ]
      break
    case 'swap_pending':
      buttons = [button(t('bridgeRampPay.problem.home'), leave, true, 'home')]
      break
    case 'lost':
      buttons = [
        button(
          t('bridgeRampPay.problem.help'),
          () =>
            navigate(
              Screens.SupportContact,
              pay.error?.requestId ? { order: { id: pay.error.requestId } } : undefined
            ),
          true,
          'help'
        ),
        button(t('bridgeRampPay.problem.newPayment'), startOver, false, 'new'),
      ]
      break
    default:
      buttons = [button(t('sendFlow.retry'), () => toAmount(), true, 'retry'), home]
  }
  return (
    <View testID={`bridgeramppay-problem-${problem}`}>
      <StateCard
        compact
        variant={PROBLEM_VARIANT[problem]}
        title={t(`bridgeRampPay.problem.${problem}.title`)}
        subtitle={detail ?? t(`bridgeRampPay.problem.${problem}.body`)}
      />
      {buttons}
    </View>
  )
}

const styles = StyleSheet.create({
  content: { paddingVertical: Spacing.Thick24 },
  contentTight: { paddingTop: Spacing.Small12, paddingBottom: Spacing.Small12 },
  body: { ...typeScale.bodyMedium, color: Colors.gray4, marginBottom: Spacing.Regular16 },
  howLink: { alignSelf: 'flex-start', marginTop: Spacing.Regular16 },
  howLinkRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Smallest8 },
  howLinkText: { ...typeScale.labelSemiBoldSmall, color: Colors.primary },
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
  amountStep: { flex: 1 },
  reviewStep: { flex: 1 },
  reviewScroll: { flex: 1 },
  reviewFooter: { paddingTop: Spacing.Smallest8 },
  amountTop: { flexGrow: 0, flexShrink: 1 },
  amountSpacer: { flexGrow: 1, minHeight: Spacing.Smallest8 },
  amount: { ...typeScale.titleLarge, color: Colors.black, marginTop: Spacing.Smallest8 },
  amountSmall: { ...typeScale.titleMedium, marginTop: Spacing.Tiny4 },
  amountError: { color: Colors.errorDark },
  limitRow: { marginTop: Spacing.Smallest8, gap: Spacing.Tiny4 },
  errorLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
    marginTop: Spacing.Tiny4,
  },
  errorLineText: { flexShrink: 1, marginTop: 0 },
  noShrink: { flexShrink: 0 },
  limitActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.Regular16 },
  link: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
    minHeight: 44,
    textAlignVertical: 'center',
  },
  viewLimits: {
    alignSelf: 'flex-start',
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Smallest8,
  },
  viewLimitsText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  reviewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.Regular16,
    paddingVertical: Spacing.Smallest8,
  },
  reviewLabel: { ...typeScale.bodyMedium, color: Colors.gray4 },
  reviewLabelRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Tiny4 },
  reviewValue: { flex: 1, alignItems: 'flex-end' },
  reviewRowWrap: { flexWrap: 'wrap', rowGap: 0 },
  reviewValueFirst: { flexShrink: 1, marginLeft: 'auto', alignItems: 'flex-end' },
  reviewValueText: { ...typeScale.labelSemiBoldMedium, color: Colors.black, textAlign: 'right' },
  reviewDetail: { ...typeScale.bodySmall, color: Colors.gray4, textAlign: 'right' },
  muted: { color: Colors.gray4 },
  saved: { marginTop: Spacing.Thick24 },
  sectionLabel: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.gray4,
    marginBottom: Spacing.Smallest8,
  },
  payeeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 56,
    paddingVertical: Spacing.Smallest8,
  },
  payeeInitial: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Colors.primary10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  payeeInitialText: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  payeeText: { flex: 1 },
  payeeName: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  payeeDetail: { ...typeScale.bodySmall, color: Colors.gray4 },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
    marginBottom: Spacing.Small12,
  },
  pill: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
    backgroundColor: Colors.gray1,
    borderRadius: Spacing.Regular16,
    paddingHorizontal: Spacing.Small12,
    paddingVertical: Spacing.Tiny4,
    overflow: 'hidden',
  },
  helperInline: { ...typeScale.bodySmall, color: Colors.gray4 },
  cardNote: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  orderBox: { marginTop: Spacing.Regular16, alignSelf: 'stretch' },
  orderRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Smallest8 },
  orderId: { ...typeScale.labelSemiBoldSmall, color: Colors.black, flex: 1 },
  copyButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  helper: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  availableRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.Smallest8 },
  availableText: { flex: 1 },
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
  notice: { marginTop: Spacing.Regular16 },
  lossBlock: { gap: Spacing.Small12, marginTop: Spacing.Regular16 },
  cta: { marginTop: Spacing.Thick24 },
  amountCta: { marginTop: Spacing.Small12 },
  problemCta: { marginTop: Spacing.Regular16 },
  ctaSecondary: { marginTop: Spacing.Small12 },
  cancelLink: { textAlign: 'center' },
  cancelLinkContainer: { alignSelf: 'center', paddingVertical: Spacing.Smallest8 },
})

export default BridgeRampPayScreen
