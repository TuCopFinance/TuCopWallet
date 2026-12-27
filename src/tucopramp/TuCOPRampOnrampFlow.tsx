import Clipboard from '@react-native-clipboard/clipboard'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { i18n as i18nType } from 'i18next'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  AppState,
  Linking,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { navigateToURI } from 'src/utils/linking'
import Dialog from 'src/components/Dialog'
import NumberKeypad, { SMALL_SCREEN_HEIGHT } from 'src/components/NumberKeypad'
import { AMOUNT_AREA_HEIGHT } from 'src/tucopramp/amountArea'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import KeyboardAwareScrollView from 'src/components/KeyboardAwareScrollView'
import KeyboardSpacer from 'src/components/KeyboardSpacer'
import TextButton from 'src/components/TextButton'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import { launchImageLibrary } from 'react-native-image-picker'
import type { ImagePickerResponse } from 'react-native-image-picker'
import DownArrowIcon from 'src/icons/navigation/DownArrowIcon'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import {
  AccountOwner,
  EMPTY_HOLDER,
  HolderFooter,
  HolderForm,
  HolderStep,
  orderSide,
  OwnerChoiceStep,
} from 'src/tucopramp/AccountOwnerSteps'
import { addConsentBreadcrumb } from 'src/tucopramp/consentBreadcrumb'
import {
  formatSecondsLeft,
  isPastDeadline,
  useQuoteDeadline,
  useSecondsLeft,
} from 'src/fiatExchanges/quoteDeadline'
import { clientLimitCopyForCode, useClientLimits } from 'src/tucopramp/clientLimits'
import ErrorFooter from 'src/tucopramp/ErrorFooter'
import IdentityLimitNotice from 'src/tucopramp/IdentityLimitNotice'
import { useIdentityLimitLock } from 'src/tucopramp/identityLimit'
import { errorMessageKey, isPersonLimitCode } from 'src/tucopramp/errorCopy'
import { p2pFeeSplit } from 'src/tucopramp/fee'
import { formatCop } from 'src/tucopramp/format'
import { LATE_PROOF_WINDOW_MS, rejectedReasonText } from 'src/tucopramp/orderStatus'
import {
  DOCUMENT_TYPES,
  DocumentType,
  MAX_DOCUMENT_LENGTH,
  getDocumentAutoCapitalize,
  getDocumentKeyboardType,
  isValidDocument,
  sanitizeDocument,
} from 'src/tucopramp/limits'
import OrderCheckFailed from 'src/tucopramp/OrderCheckFailed'
import { PickerModal } from 'src/tucopramp/PickerModal'
import { toTitleCase } from 'src/tucopramp/nameFormat'
import { prefillProfile, savedDocumentFor } from 'src/tucopramp/profile'
import { isAmountInBounds, p2pAmountBounds, useStepBack } from 'src/tucopramp/formSteps'
import {
  MAX_FULL_NAME_LENGTH,
  formatAmountDigits,
  isValidEmail,
  isValidFullName,
  normalizeFullName,
  parseAmountDigits,
  readPesosAmount,
  sanitizeAmountDigits,
  sanitizeFullName,
} from 'src/tucopramp/validation'
import { ReviewCard, ReviewDivider, ReviewRow } from 'src/fiatExchanges/ReviewCard'
import {
  cancelOnrampOrder,
  checkActiveOnrampOrder,
  fetchReceivingAccount,
  fetchUserProfile,
  pollOnrampOrder,
  requestOnrampQuote,
  stopOnrampPolling,
  submitOnrampOrder,
  uploadOnrampProof,
} from 'src/tucopramp/saga'
import {
  effectiveLimitsSelector,
  offrampSavedPayoutProfilesSelector,
  onrampActiveCheckStatusSelector,
  onrampCurrentOrderSelector,
  onrampErrorCodeSelector,
  onrampErrorRequestIdSelector,
  onrampErrorRetryAfterSecondsSelector,
  onrampLastQuoteSelector,
  onrampProofRejectedForRetrySelector,
  onrampProofRejectedReasonSelector,
  onrampProofUploadErrorCodeSelector,
  onrampStatusSelector,
  sharedWalletProfileSelector,
  userProfileSelector,
} from 'src/tucopramp/selectors'
import {
  onrampEditRequest,
  onrampProofUploadFailed,
  onrampReset,
  onrampRetryAfterError,
} from 'src/tucopramp/slice'
import Logger from 'src/utils/Logger'
import { formatHourMinute, formatShortDayMonth, getDatetimeDisplayString } from 'src/utils/time'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import { p2pBuyStep } from 'src/fiatExchanges/rampSteps'

type Props = NativeStackScreenProps<StackParamList, Screens.TuCOPRampOnrampFlow>

// Legal terms URL (see TuCOPRampOfframpFlow for context). Kept as separate
// constants per file to keep the flows self-contained; if Legal publishes
// a TuCOPRamp-specific URL, update both in the same commit.
const TUCOPRAMP_TERMS_URL = 'https://tucop.xyz/terminos-y-condiciones/'

const TAG = 'tucopramp/OnrampFlow'

// react-native-image-picker MIME whitelist for the Bre-B receipt. The server
// also accepts PDF (proof_invalid_type otherwise), but the wallet has no
// document picker dependency, so receipts are PNG / JPEG images only and the
// proof_invalid_type copy says so.
const ALLOWED_PROOF_MIME = ['image/png', 'image/jpeg', 'image/jpg']
// Server cap (proof_too_large). Checked before uploading to save the trip.
const MAX_PROOF_BYTES = 10 * 1024 * 1024

// Statuses with an open order the poller follows (also during the upload
// step, so an order that expires or is cancelled by an operator is noticed
// before a late upload).
// refund-owed is open (it transitions to refunded), so the poller must keep
// following it; see isOnrampTerminal in saga.ts.
const POLLED_STATUSES = [
  'awaiting-proof-upload',
  'uploading-proof',
  'awaiting-review',
  'verifying',
  'refund-owed',
]

function formatPayBy(expiresAt: string | undefined, i18n: i18nType): string | null {
  const ms = Date.parse(expiresAt ?? '')
  if (!Number.isFinite(ms)) return null
  return `${formatShortDayMonth(ms, i18n)}, ${formatHourMinute(ms, i18n)}`
}

function proofFileName(uri: string, type: string): string {
  const fromUri = uri.split('?')[0].split('/').pop()
  if (fromUri && /\.[a-z0-9]+$/i.test(fromUri)) return fromUri
  return `comprobante.${type === 'image/png' ? 'png' : 'jpg'}`
}

// Answers after which another late upload would only fail again.
const SUPPORT_MAIL = 'mailto:support@tucop.org'
const LATE_PROOF_REFUSED_CODES = ['late_proof_window_closed', 'late_proof_not_accepted']

// One question per screen before the quote. 'saved' replaces document, name and email when
// the profile and an earlier sale already hold all three.
type BuyStep =
  | 'amount'
  | 'document'
  | 'name'
  | 'email'
  | 'saved'
  | 'origin'
  | 'holder'
  | 'holderReason'
const PREVIOUS_BUY_STEP: Record<Exclude<BuyStep, 'amount'>, BuyStep> = {
  document: 'amount',
  name: 'document',
  email: 'name',
  saved: 'amount',
  origin: 'email',
  holder: 'origin',
  holderReason: 'holder',
}
const EDIT_LINK_HIT_SLOP = { left: 16, right: 16, bottom: 12 }

function TuCOPRampOnrampFlow({ route }: Props) {
  // An order opened from Mis ordenes: the flow loads that order, never another open one.
  const requestedOrderId = route.params?.orderId ?? route.params?.lateProofOrderId
  const requestedOrder = requestedOrderId ? { orderId: requestedOrderId } : undefined
  const { t, i18n } = useTranslation()
  const dispatch = useDispatch()

  const status = useSelector(onrampStatusSelector)
  const sharedWallet = useSelector(sharedWalletProfileSelector)
  const userProfile = useSelector(userProfileSelector)
  const savedPayoutProfiles = useSelector(offrampSavedPayoutProfilesSelector)
  const quote = useSelector(onrampLastQuoteSelector)
  const quoteDeadlineMs = useQuoteDeadline(
    quote ? { id: quote.quote_id, expiresAt: quote.expires_at } : null
  )
  const order = useSelector(onrampCurrentOrderSelector)
  const errorCode = useSelector(onrampErrorCodeSelector)
  const clientLimits = useClientLimits('p2p')
  const errorRetryAfterSeconds = useSelector(onrampErrorRetryAfterSecondsSelector)
  const errorRequestId = useSelector(onrampErrorRequestIdSelector)
  const proofRejectedForRetry = useSelector(onrampProofRejectedForRetrySelector)
  const proofRejectedReason = rejectedReasonText(useSelector(onrampProofRejectedReasonSelector))
  const proofUploadErrorCode = useSelector(onrampProofUploadErrorCodeSelector)
  const activeCheckStatus = useSelector(onrampActiveCheckStatusSelector)
  const limits = useSelector(effectiveLimitsSelector)

  // `amount` holds digits only; the input renders it with es-CO dots.
  const [amount, setAmount] = useState('')
  const [documentType, setDocumentType] = useState<DocumentType>('CC')
  const [cedula, setCedula] = useState('')
  const [email, setEmail] = useState('')
  const [fullName, setFullName] = useState('')
  const [buyStep, setBuyStep] = useState<BuyStep>('amount')
  // Whose bank account pays: only what the user picked, never assumed.
  const [originOwner, setOriginOwner] = useState<AccountOwner | null>(null)
  const [originHolder, setOriginHolder] = useState<HolderForm>(EMPTY_HOLDER)
  // The user said they transferred: the upload step replaces the payment details.
  const [paid, setPaid] = useState(false)
  const [keyCopied, setKeyCopied] = useState(false)
  const [consentAccepted, setConsentAccepted] = useState<boolean>(false)
  const [docTypePickerOpen, setDocTypePickerOpen] = useState<boolean>(false)
  const [cancelConfirmVisible, setCancelConfirmVisible] = useState<boolean>(false)

  const buyEnabled = getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP)
  const orderId = order?.order_id ?? null
  const pollActive = POLLED_STATUSES.includes(status)
  // The pay-and-upload window comes from the order's expires_at, never a fixed length.
  // Passing it on this device only warns and asks the server: a phone clock that runs
  // ahead must not lock a live order, and the server keeps accepting a proof for a few
  // minutes after expires_at. The upload goes away only when the server says EXPIRED.
  const paymentDeadlineMs = useQuoteDeadline(
    order ? { id: `${order.order_id}:${order.expires_at}`, expiresAt: order.expires_at } : null
  )
  const paymentSecondsLeft = useSecondsLeft(
    status === 'awaiting-proof-upload' ? paymentDeadlineMs : null
  )
  const paymentWindowClosed = paymentSecondsLeft === 0
  const quoteSecondsLeft = useSecondsLeft(status === 'quote-ready' ? quoteDeadlineMs : null)
  const quoteExpired = quoteSecondsLeft === 0
  const smallScreen = useWindowDimensions().height < SMALL_SCREEN_HEIGHT
  const expiresMs = Date.parse(order?.expires_at ?? '')
  const lateProofUntil = Number.isFinite(expiresMs)
    ? getDatetimeDisplayString(expiresMs + LATE_PROOF_WINDOW_MS, i18n)
    : null

  useEffect(() => {
    // With the gate off no new purchase starts, but an order the user already
    // has stays reachable: they may have paid and still owe the receipt.
    if (!buyEnabled && !requestedOrderId && !order) {
      navigateBack()
      return
    }
    dispatch(fetchReceivingAccount())
    dispatch(fetchUserProfile())
    // Resume an open on-ramp order (the user may have paid already) instead
    // of offering a fresh form.
    dispatch(checkActiveOnrampOrder(requestedOrder))
    return () => {
      dispatch(stopOnrampPolling())
      dispatch(onrampReset())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // With the gate off this screen only follows an order. Without one (none open, or the
  // user is done with it) it would offer the form of a new purchase, so it closes.
  // A failed check proves nothing about the order, so it offers a retry instead.
  const onlyNewPurchaseLeft = status === 'idle' && activeCheckStatus === 'done'
  const orderCheckFailed = !buyEnabled && status === 'idle' && activeCheckStatus === 'failed'
  const mounted = useRef(false)
  useEffect(() => {
    // On mount the check has not run yet: what the store says is from an earlier visit.
    if (mounted.current && !buyEnabled && onlyNewPurchaseLeft) navigateBack()
    mounted.current = true
  }, [buyEnabled, onlyNewPurchaseLeft])

  // One poller per open order, keyed on the order id + "is open" so moving
  // between open statuses does not restart it (rejection detection relies on
  // the poller seeing consecutive server statuses). Stopped on close.
  useEffect(() => {
    if (pollActive && orderId) {
      dispatch(pollOnrampOrder({ orderId }))
    }
  }, [pollActive, orderId, dispatch])

  // Once the window closes on this device, ask the server for the order's real state.
  useEffect(() => {
    if (paymentWindowClosed && orderId) {
      dispatch(pollOnrampOrder({ orderId }))
    }
  }, [paymentWindowClosed, orderId, dispatch])

  // Re-poll right away when the app returns to the foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active' && orderId && (pollActive || status === 'poll-timeout')) {
        dispatch(pollOnrampOrder({ orderId }))
      }
    })
    return () => subscription.remove()
  }, [pollActive, status, orderId, dispatch])

  // The saved profile fills the form so a second purchase needs no retyping. A shared
  // wallet fills nothing, and takes back what it filled before /me said so.
  const prefilledRef = useRef<{
    email?: string
    fullName?: string
    cedula?: string
  }>({})
  useEffect(() => {
    if (sharedWallet) {
      const prefilled = prefilledRef.current
      if (prefilled.email !== undefined && email === prefilled.email) setEmail('')
      if (prefilled.fullName !== undefined && fullName === prefilled.fullName) setFullName('')
      if (prefilled.cedula !== undefined && cedula === prefilled.cedula) setCedula('')
      prefilledRef.current = {}
      return
    }
    const profile = prefillProfile(userProfile)
    if (!profile) return
    if (profile.primary_email && !email) {
      setEmail(profile.primary_email)
      prefilledRef.current.email = profile.primary_email
    }
    if (profile.full_name && !fullName) {
      const name = normalizeFullName(profile.full_name)
      setFullName(name)
      prefilledRef.current.fullName = name
    }
    const profileDocType = DOCUMENT_TYPES.find((v) => v === profile.document_type)
    if (profileDocType && !cedula) {
      const savedDocument = savedDocumentFor(profile, savedPayoutProfiles)
      setDocumentType(profileDocType)
      if (savedDocument && isValidDocument(profileDocType, savedDocument)) {
        setCedula(savedDocument)
        prefilledRef.current.cedula = savedDocument
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userProfile?.primary_email, userProfile?.full_name, userProfile?.document_type, sharedWallet])

  const amountNum = useMemo(() => parseAmountDigits(amount), [amount])
  const bounds = p2pAmountBounds(limits, clientLimits, clientLimits?.services.p2p_onramp)
  const amountValid = isAmountInBounds(amountNum, bounds)
  const nameValid = isValidFullName(fullName)
  const cedulaValid = isValidDocument(documentType, cedula)
  const emailValid = isValidEmail(email)
  const formValid = amountValid && cedulaValid && emailValid && nameValid
  // Everything the order needs came from the profile and an earlier sale, untouched.
  const prefilled = prefilledRef.current
  const savedDataComplete =
    !sharedWallet &&
    cedulaValid &&
    emailValid &&
    nameValid &&
    prefilled.cedula === cedula &&
    prefilled.email === email &&
    prefilled.fullName === fullName

  const onRequestQuote = () => {
    if (!formValid) return
    dispatch(
      requestOnrampQuote({ gross_amount_cop: amountNum, cedula, document_type: documentType })
    )
  }

  const orderLocked = useIdentityLimitLock('p2p')
  const onSubmitOrder = () => {
    if (!quote || !consentAccepted || !originOwner) return
    // The create prices the order again: an expired value is refreshed on
    // screen first, so the order never differs from what the user saw.
    if (isPastDeadline(quoteDeadlineMs)) {
      onRequestQuote()
      return
    }
    addConsentBreadcrumb('onramp')
    dispatch(
      submitOnrampOrder({
        body: {
          gross_amount_cop: amountNum,
          document_type: documentType,
          cedula,
          full_name: normalizeFullName(fullName),
          email: email.trim(),
          consent_accepted: true,
          origin: orderSide(originOwner, originHolder),
        },
      })
    )
  }

  // Every failure here stays on the upload step as an inline error: the
  // order is open and the user may have paid already.
  const onUploadProof = async () => {
    if (!order?.order_id) return
    let response: ImagePickerResponse
    try {
      response = await launchImageLibrary({
        mediaType: 'photo',
        includeBase64: false,
        selectionLimit: 1,
        // presentationStyle is iOS-only; leaves default on Android.
        presentationStyle: 'formSheet',
      })
    } catch (err) {
      Logger.warn(TAG, 'launchImageLibrary threw', err)
      dispatch(onrampProofUploadFailed({ code: 'proof_picker_failed' }))
      return
    }
    if (response.didCancel) return
    if (response.errorCode) {
      Logger.warn(TAG, `image picker failed: ${response.errorCode}`)
      dispatch(
        onrampProofUploadFailed({
          code:
            response.errorCode === 'permission' ? 'proof_picker_permission' : 'proof_picker_failed',
        })
      )
      return
    }
    const asset = response.assets?.[0]
    if (!asset?.uri || !asset.type) {
      Logger.warn(TAG, 'image picker returned incomplete asset')
      dispatch(onrampProofUploadFailed({ code: 'proof_picker_failed' }))
      return
    }
    if (!ALLOWED_PROOF_MIME.includes(asset.type)) {
      // Server would also reject with proof_invalid_type; this saves the trip.
      dispatch(onrampProofUploadFailed({ code: 'proof_invalid_type' }))
      return
    }
    if (asset.fileSize !== undefined && asset.fileSize > MAX_PROOF_BYTES) {
      dispatch(onrampProofUploadFailed({ code: 'proof_too_large' }))
      return
    }
    dispatch(
      uploadOnrampProof({
        orderId: order.order_id,
        file: {
          uri: asset.uri,
          // Some Android pickers omit fileName; derive one from the uri.
          name: asset.fileName ?? proofFileName(asset.uri, asset.type),
          type: asset.type,
        },
      })
    )
  }

  const onCloseAndExit = () => {
    dispatch(stopOnrampPolling())
    dispatch(onrampReset())
    navigateBack()
  }

  // Retry from the error view; also re-checks the server for an open order
  // an earlier (timed-out) attempt may have created.
  const onRetryAfterError = () => {
    dispatch(onrampRetryAfterError())
    dispatch(checkActiveOnrampOrder(requestedOrder))
  }

  const onEditRequest = () => {
    setConsentAccepted(false)
    dispatch(onrampEditRequest())
  }

  const onAmountContinue = () => {
    if (!amountValid) return
    setBuyStep(savedDataComplete ? 'saved' : 'document')
  }

  const formStepsOpen = buyEnabled && status === 'idle' && activeCheckStatus !== 'checking'
  const amountFits = formStepsOpen && buyStep === 'amount' && !bounds.blocked
  useStepBack(
    formStepsOpen && buyStep !== 'amount'
      ? () =>
          setBuyStep(
            buyStep === 'origin' && savedDataComplete
              ? 'saved'
              : PREVIOUS_BUY_STEP[buyStep as Exclude<BuyStep, 'amount'>]
          )
      : status === 'quote-ready'
        ? onEditRequest
        : status === 'awaiting-proof-upload' && paid && !proofRejectedForRetry
          ? () => setPaid(false)
          : null
  )

  const onCopyKey = (key: string) => {
    Clipboard.setString(key)
    setKeyCopied(true)
  }

  const onRefreshOrder = () => {
    if (orderId) {
      dispatch(pollOnrampOrder({ orderId }))
    }
  }

  const documentTypeOptions = useMemo(
    () =>
      DOCUMENT_TYPES.map((v) => ({
        value: v,
        label: t(`tucopramp.documentType.${v}`),
      })),
    [t]
  )

  const showUpload =
    paid || proofRejectedForRetry || !!proofUploadErrorCode || status === 'uploading-proof'
  const payKey = order?.receiving_account?.bre_b_key ?? null
  // One line for the deadline, the countdown under it.
  const renderDeadline = (labelKey: string, testID: string) => {
    const payBy = order ? formatPayBy(order.expires_at, i18n) : null
    if (!payBy) return null
    return (
      <View style={styles.deadline}>
        <Text style={styles.helper}>
          {`${t(labelKey)} `}
          <Text testID={testID}>{payBy}</Text>
        </Text>
        {!!paymentSecondsLeft && (
          <Text style={styles.helper} testID="tucopramp-onramp-time-left">
            {t('tucopramp.payTimeLeft', { time: formatSecondsLeft(paymentSecondsLeft) })}
          </Text>
        )}
      </View>
    )
  }
  const documentLast4 = cedula.slice(-4)

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <KeyboardAwareScrollView
        // On the amount step the amount follows the content; the extra room goes above the keypad.
        // A blocked level has no amount or keypad, so Continuar stays at the bottom.
        style={amountFits ? styles.scrollFit : undefined}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <RampStepBadge
          action="buy"
          label={t('rampProviders.tucopramp.name')}
          step={
            formStepsOpen && buyStep === 'amount' && bounds.blocked
              ? null
              : p2pBuyStep(status, buyStep === 'amount')
          }
        />

        {status === 'idle' && activeCheckStatus === 'checking' && (
          <View style={styles.centered}>
            <ActivityIndicator />
            <Text style={styles.helper}>{t('tucopramp.checkingActiveOrder')}</Text>
          </View>
        )}

        {orderCheckFailed && (
          <OrderCheckFailed
            onRetry={() => dispatch(checkActiveOnrampOrder(requestedOrder))}
            testID="tucopramp-onramp-check-failed"
          />
        )}

        {formStepsOpen && buyStep === 'amount' && (
          <View testID="tucopramp-onramp-step-amount">
            {!bounds.blocked && (
              <Text style={styles.stepTitle}>{t('tucopramp.steps.buyAmountTitle')}</Text>
            )}
            {bounds.blocked ? (
              <InLineNotification
                variant={NotificationVariant.Warning}
                description={t('clientLimits.blocked')}
                style={styles.amountAlert}
                testID="tucopramp-onramp-level-blocked"
              />
            ) : null}
            {/* The level link only shows with a limit error, not on the normal form. */}
            {!!clientLimits &&
              (amountNum > bounds.max ||
                (bounds.remaining !== null && amountNum > bounds.remaining)) && (
                <Text
                  style={styles.consentLink}
                  onPress={() => navigate(Screens.RampLevelScreen)}
                  accessibilityRole="link"
                  testID="tucopramp-onramp-level-link"
                >
                  {t('rampCommon.limits.viewLevel')}
                </Text>
              )}
          </View>
        )}

        {formStepsOpen && buyStep === 'document' && (
          <View testID="tucopramp-onramp-step-document">
            <Text style={styles.stepTitle}>{t('tucopramp.steps.buyDocumentTitle')}</Text>
            {sharedWallet && (
              <InLineNotification
                variant={NotificationVariant.Info}
                description={t('tucopramp.sharedWallet.onrampBody')}
                style={styles.amountAlert}
                testID="tucopramp-onramp-shared-wallet"
              />
            )}
            <Text style={styles.label}>{t('tucopramp.documentTypeLabel')}</Text>
            <TouchableOpacity
              style={styles.pickerTouchable}
              onPress={() => setDocTypePickerOpen(true)}
              testID="tucopramp-onramp-doc-type-picker"
              accessibilityRole="button"
            >
              <Text style={styles.pickerValue}>{t(`tucopramp.documentType.${documentType}`)}</Text>
              <DownArrowIcon color={Colors.accent} strokeWidth={2} />
            </TouchableOpacity>
            <Text style={styles.label}>{t('tucopramp.documentValueLabel')}</Text>
            <TextInput
              style={styles.input}
              keyboardType={getDocumentKeyboardType(documentType)}
              autoCapitalize={getDocumentAutoCapitalize(documentType)}
              autoCorrect={false}
              value={cedula}
              onChangeText={(v) => setCedula(sanitizeDocument(documentType, v))}
              maxLength={MAX_DOCUMENT_LENGTH}
              testID="tucopramp-onramp-cedula"
            />
            {cedula.length > 0 && !cedulaValid ? (
              <Text style={styles.helperError}>
                {t(`tucopramp.documentInvalid.${documentType}`)}
              </Text>
            ) : (
              <Text style={styles.helper}>{t('tucopramp.steps.adultsOnly')}</Text>
            )}
            {!sharedWallet && !!userProfile?.cedula_last_4 && (
              <Text
                style={styles.consentLink}
                onPress={() => navigate(Screens.TuCOPRampUpdateCedulaScreen)}
                accessibilityRole="link"
                testID="tucopramp-onramp-update-document"
              >
                {t('tucopramp.updateDocumentLink')}
              </Text>
            )}
          </View>
        )}

        {formStepsOpen && buyStep === 'name' && (
          <View testID="tucopramp-onramp-step-name">
            <Text style={styles.stepTitle}>{t('tucopramp.steps.nameTitle')}</Text>
            <Text style={styles.helper}>{t('tucopramp.steps.nameHelp')}</Text>
            <TextInput
              style={[styles.input, styles.stepInput]}
              placeholder={t('tucopramp.steps.namePlaceholder') ?? ''}
              autoCapitalize="words"
              autoCorrect={false}
              value={fullName}
              onChangeText={(v) => setFullName(toTitleCase(sanitizeFullName(v)))}
              maxLength={MAX_FULL_NAME_LENGTH}
              testID="tucopramp-onramp-fullname"
            />
            {fullName.trim().length > 0 && !nameValid && (
              <Text style={styles.helperError} testID="tucopramp-onramp-fullname-incomplete">
                {t('tucopramp.steps.nameIncomplete')}
              </Text>
            )}
          </View>
        )}

        {formStepsOpen && buyStep === 'email' && (
          <View testID="tucopramp-onramp-step-email">
            <Text style={styles.stepTitle}>{t('tucopramp.steps.emailTitle')}</Text>
            <TextInput
              style={[styles.input, styles.stepInput]}
              placeholder={t('tucopramp.emailLabel') ?? ''}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              value={email}
              onChangeText={setEmail}
              testID="tucopramp-onramp-email"
            />
            {email.length > 0 && !emailValid && (
              <Text style={styles.helperError}>{t('tucopramp.emailInvalid')}</Text>
            )}
          </View>
        )}

        {formStepsOpen && buyStep === 'saved' && (
          <View testID="tucopramp-onramp-step-saved">
            <Text style={styles.stepTitle}>{t('tucopramp.steps.buySavedTitle')}</Text>
            <ReviewCard testID="tucopramp-onramp-saved-data">
              <ReviewRow label={t('tucopramp.steps.nameLabel')} value={fullName} />
              <ReviewRow
                label={t(`tucopramp.documentType.${documentType}`)}
                value={`****${documentLast4}`}
              />
              <ReviewRow label={t('tucopramp.emailLabel')} value={email} />
            </ReviewCard>
            {!!userProfile?.cedula_last_4 && (
              <Text
                style={styles.consentLink}
                onPress={() => navigate(Screens.TuCOPRampUpdateCedulaScreen)}
                accessibilityRole="link"
                testID="tucopramp-onramp-update-document"
              >
                {t('tucopramp.updateDocumentLink')}
              </Text>
            )}
          </View>
        )}

        {formStepsOpen && buyStep === 'origin' && (
          <OwnerChoiceStep
            direction="buy"
            testID="tucopramp-onramp-step-origin"
            onChoose={(owner) => {
              setOriginOwner(owner)
              if (owner === 'own') onRequestQuote()
              else setBuyStep('holder')
            }}
          />
        )}

        {formStepsOpen && buyStep === 'holder' && (
          <HolderStep
            direction="buy"
            part="who"
            holder={originHolder}
            onChange={setOriginHolder}
            client={{ documentType, documentNumber: cedula }}
            testID="tucopramp-onramp-step-holder"
          />
        )}

        {formStepsOpen && buyStep === 'holderReason' && (
          <HolderStep
            direction="buy"
            part="why"
            holder={originHolder}
            onChange={setOriginHolder}
            client={{ documentType, documentNumber: cedula }}
            testID="tucopramp-onramp-step-holder-reason"
          />
        )}

        {status === 'quoting' && (
          <View style={styles.centered} testID="tucopramp-onramp-quoting">
            <ActivityIndicator />
            <Text style={styles.helper}>{t('tucopramp.steps.quoting')}</Text>
          </View>
        )}

        {status === 'quote-ready' && quote && (
          <View testID="tucopramp-onramp-review">
            <Text style={styles.stepTitle}>{t('tucopramp.steps.buyReviewTitle')}</Text>
            <IdentityLimitNotice group="p2p" style={styles.identityNotice} />
            <ReviewCard>
              {originOwner === null ? null : originOwner === 'third_party' ? (
                <ReviewRow
                  label={t('tucopramp.accountOwner.review.thirdPartyLabel')}
                  value={normalizeFullName(originHolder.fullName)}
                  testID="tucopramp-onramp-review-origin"
                />
              ) : (
                <ReviewRow
                  label={t('tucopramp.accountOwner.review.ownLabel')}
                  value={t('tucopramp.accountOwner.review.ownValue')}
                  testID="tucopramp-onramp-review-origin"
                />
              )}
              <ReviewRow
                label={t('tucopramp.steps.youTransfer')}
                value={t('tucopramp.amountPesos', { amount: formatCop(quote.gross_amount_cop) })}
              />
              {quote.fee_amount_cop > 0 && (
                <ReviewRow
                  label={t('rampCommon.fee')}
                  value={t('rampCommon.feeForYou', {
                    amount: t('tucopramp.amountPesos', {
                      amount: formatCop(p2pFeeSplit(quote).user),
                    }),
                  })}
                  sub={
                    p2pFeeSplit(quote).tucop > 0
                      ? t('rampCommon.feeTucopPays', {
                          amount: t('tucopramp.amountPesos', {
                            amount: formatCop(p2pFeeSplit(quote).tucop),
                          }),
                        })
                      : undefined
                  }
                  testID="tucopramp-onramp-quote-fee"
                />
              )}
              <ReviewDivider />
              <ReviewRow
                label={t('rampCommon.youReceive')}
                value={t('tucopramp.amountDigitalPesos', {
                  amount: formatCop(quote.net_amount_to_user_cop),
                })}
                emphasis
                testID="tucopramp-onramp-quote-amount"
              />
              {quote.fee_amount_cop === 0 && !!quote.display_text?.trim() && (
                <Text style={styles.noFeeNote} testID="tucopramp-onramp-no-fee">
                  {quote.display_text.trim()}
                </Text>
              )}
            </ReviewCard>
            {originOwner === null && (
              // The screen came back with a quote but without the answer (it was not kept).
              <OwnerChoiceStep
                direction="buy"
                testID="tucopramp-onramp-review-origin-choice"
                onChoose={(owner) => {
                  setOriginOwner(owner)
                  if (owner === 'third_party') {
                    onEditRequest()
                    setBuyStep('holder')
                  }
                }}
              />
            )}
            {quoteExpired ? (
              <InLineNotification
                variant={NotificationVariant.Warning}
                title={t('rampWithdraw.review.expiredTitle')}
                description={t('rampWithdraw.review.expiredBody')}
                style={styles.amountAlert}
                testID="tucopramp-onramp-quote-expired"
              />
            ) : (
              quoteSecondsLeft !== null && (
                <Text style={styles.helper} testID="tucopramp-onramp-quote-countdown">
                  {t('bridgeRampPay.review.expiresIn', {
                    time: formatSecondsLeft(quoteSecondsLeft),
                  })}
                </Text>
              )
            )}
          </View>
        )}

        {status === 'creating-order' && (
          <View style={styles.centered}>
            <ActivityIndicator />
            <Text style={styles.helper}>{t('tucopramp.creatingOrder')}</Text>
          </View>
        )}

        {status === 'awaiting-proof-upload' && order && !showUpload && (
          <View testID="tucopramp-onramp-step-pay">
            {payKey ? (
              <>
                <Text style={styles.stepTitle} testID="tucopramp-onramp-transfer-amount">
                  {t('tucopramp.steps.payTitle', {
                    amount: t('tucopramp.amountPesos', {
                      amount: formatCop(order.gross_amount_cop),
                    }),
                  })}
                </Text>
                <View style={styles.infoBox}>
                  <Text style={styles.infoLabel}>{t('tucopramp.transferToLabel')}</Text>
                  <View style={styles.keyRow}>
                    <Text
                      style={[styles.infoValue, styles.keyValue]}
                      selectable
                      testID="tucopramp-onramp-transfer-to"
                    >
                      {payKey}
                    </Text>
                    <Text
                      style={styles.copyLink}
                      onPress={() => onCopyKey(payKey)}
                      accessibilityRole="button"
                      testID="tucopramp-onramp-copy-key"
                    >
                      {keyCopied ? t('tucopramp.steps.keyCopied') : t('tucopramp.steps.copyKey')}
                    </Text>
                  </View>
                </View>
                {renderDeadline('tucopramp.payByLabel', 'tucopramp-onramp-pay-by')}
                {paymentWindowClosed && (
                  <InLineNotification
                    variant={NotificationVariant.Warning}
                    description={t('tucopramp.paymentWindowClosed')}
                    style={styles.amountAlert}
                    testID="tucopramp-onramp-payment-window-closed"
                  />
                )}
                {!!order.instructions && <Text style={styles.body}>{order.instructions}</Text>}
                <Button
                  text={t('tucopramp.steps.paidCta')}
                  onPress={() => setPaid(true)}
                  size={BtnSizes.FULL}
                  type={BtnTypes.PRIMARY}
                  style={styles.ctaSpacer}
                  testID="tucopramp-onramp-paid"
                />
              </>
            ) : (
              // Never show an empty key to pay to, nor an amount or an upload without one.
              <View>
                <InLineNotification
                  variant={NotificationVariant.Error}
                  description={t('tucopramp.paymentDetailsMissing')}
                  style={styles.amountAlert}
                  testID="tucopramp-onramp-payment-details-missing"
                />
                <Button
                  text={t('tucopramp.retryLoadDetailsCta')}
                  onPress={() => dispatch(checkActiveOnrampOrder(requestedOrder))}
                  type={BtnTypes.SECONDARY}
                  size={BtnSizes.FULL}
                  testID="tucopramp-onramp-payment-details-retry"
                />
              </View>
            )}
            {/* Past the deadline the user may have paid: cancel is no longer offered. Server
                returns 409 order_not_cancelable once the proof moved the order on. */}
            {!paymentWindowClosed && (
              <Button
                text={t('tucopramp.cancelOrderButton')}
                onPress={() => setCancelConfirmVisible(true)}
                size={BtnSizes.FULL}
                type={BtnTypes.TERTIARY}
                style={styles.cancelOrderButton}
                testID="tucopramp-onramp-cancel-order-button"
              />
            )}
          </View>
        )}

        {status === 'awaiting-proof-upload' && order && showUpload && (
          <View testID="tucopramp-onramp-step-upload">
            {proofRejectedForRetry && (
              <View style={styles.rejectionBanner} testID="tucopramp-onramp-proof-rejected-banner">
                <Text style={styles.rejectionBannerTitle} testID="tucopramp-onramp-do-not-pay">
                  {t('tucopramp.retryProof.doNotPay')}
                </Text>
                {!!proofRejectedReason && (
                  <Text
                    style={styles.rejectionBannerBody}
                    testID="tucopramp-onramp-rejected-reason"
                  >
                    {t('tucopramp.retryProof.reason', { reason: proofRejectedReason })}
                  </Text>
                )}
              </View>
            )}
            <Text style={styles.stepTitle}>
              {t(
                proofRejectedForRetry
                  ? 'tucopramp.retryProof.heading'
                  : 'tucopramp.steps.uploadTitle'
              )}
            </Text>
            {proofRejectedForRetry
              ? renderDeadline('tucopramp.retryProof.uploadByLabel', 'tucopramp-onramp-upload-by')
              : renderDeadline('tucopramp.payByLabel', 'tucopramp-onramp-pay-by')}
            {paymentWindowClosed && !proofRejectedForRetry && (
              <InLineNotification
                variant={NotificationVariant.Warning}
                description={t('tucopramp.paymentWindowClosed')}
                style={styles.amountAlert}
                testID="tucopramp-onramp-payment-window-closed"
              />
            )}
            {!!proofUploadErrorCode && (
              <InLineNotification
                variant={NotificationVariant.Error}
                description={t(errorMessageKey(proofUploadErrorCode), {
                  defaultValue: t('tucopramp.errors.proof_upload_failed'),
                })}
                style={styles.amountAlert}
                testID="tucopramp-onramp-upload-error"
              />
            )}
            <Button
              text={
                proofUploadErrorCode ? t('tucopramp.retryUploadCta') : t('tucopramp.uploadProofCta')
              }
              onPress={onUploadProof}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              style={styles.ctaSpacer}
              testID="tucopramp-onramp-upload-proof"
            />
            {/* After a retry rejection the user already paid: cancelling would leave
                their pesos without an order, so support replaces cancel. */}
            {proofRejectedForRetry ? (
              <Button
                text={t('tucopramp.retryProof.supportCta')}
                onPress={() => navigateToURI(SUPPORT_MAIL)}
                size={BtnSizes.FULL}
                type={BtnTypes.TERTIARY}
                style={styles.cancelOrderButton}
                testID="tucopramp-onramp-retry-support"
              />
            ) : (
              <Button
                text={t('tucopramp.steps.backToPay')}
                onPress={() => setPaid(false)}
                size={BtnSizes.FULL}
                type={BtnTypes.TERTIARY}
                style={styles.cancelOrderButton}
                testID="tucopramp-onramp-back-to-pay"
              />
            )}
          </View>
        )}

        {status === 'cancelling' && (
          <View style={styles.centered}>
            <ActivityIndicator />
            <Text style={styles.helper}>{t('tucopramp.cancelling')}</Text>
          </View>
        )}

        {status === 'uploading-proof' && (
          <View style={styles.centered}>
            <ActivityIndicator />
            <Text style={styles.helper}>{t('tucopramp.uploadingProof')}</Text>
          </View>
        )}

        {(status === 'awaiting-review' || status === 'verifying') && (
          <View style={styles.centered}>
            <Text style={styles.statusHeading}>
              {status === 'verifying'
                ? t('tucopramp.verifyingHeading')
                : t('tucopramp.awaitingReviewHeading')}
            </Text>
            <Text style={styles.body}>
              {status === 'verifying'
                ? t('tucopramp.verifyingBody')
                : t('tucopramp.awaitingReviewBody')}
            </Text>
            <ActivityIndicator style={styles.spinner} />
            <Text style={styles.leaveHint}>{t('tucopramp.awaitingReviewLeaveHint')}</Text>
            {!!orderId && (
              <Button
                text={t('tucopramp.viewOrderCta')}
                onPress={() => navigate(Screens.TuCOPRampOrderDetailScreen, { orderId })}
                size={BtnSizes.FULL}
                type={BtnTypes.PRIMARY}
                style={styles.cancelOrderButton}
                testID="tucopramp-onramp-review-view-order"
              />
            )}
            <Button
              text={t('tucopramp.closeCta')}
              onPress={onCloseAndExit}
              size={BtnSizes.FULL}
              type={BtnTypes.SECONDARY}
              style={styles.cancelOrderButton}
              testID="tucopramp-onramp-review-close"
            />
          </View>
        )}

        {status === 'poll-timeout' && (
          <View style={styles.centered}>
            <Text style={styles.statusHeading}>{t('tucopramp.pollTimeout.heading')}</Text>
            <Text style={styles.terminalBody} testID="tucopramp-onramp-poll-timeout-body">
              {t('tucopramp.pollTimeout.body')}
            </Text>
            <Button
              text={t('tucopramp.pollTimeout.refreshCta')}
              onPress={onRefreshOrder}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              testID="tucopramp-onramp-poll-refresh"
            />
            <Button
              text={t('tucopramp.closeCta')}
              onPress={onCloseAndExit}
              size={BtnSizes.FULL}
              type={BtnTypes.SECONDARY}
              style={styles.cancelOrderButton}
              testID="tucopramp-onramp-poll-close"
            />
          </View>
        )}

        {(status === 'completed' ||
          status === 'rejected' ||
          status === 'refund-owed' ||
          status === 'refunded' ||
          status === 'cancelled' ||
          (status === 'expired' && !order)) && (
          <View style={styles.centered}>
            <Text style={styles.statusHeading} testID="tucopramp-onramp-final-heading">
              {status === 'completed'
                ? t('tucopramp.completed')
                : status === 'rejected'
                  ? t('tucopramp.rejected')
                  : status === 'refund-owed'
                    ? t('tucopramp.onrampRefundOwed')
                    : status === 'refunded'
                      ? t('tucopramp.onrampRefunded')
                      : status === 'expired'
                        ? t('tucopramp.expired')
                        : t('tucopramp.cancelled')}
            </Text>
            {status === 'completed' && (
              <Text style={styles.terminalBody} testID="tucopramp-onramp-completed-body">
                {order?.gross_amount_copm
                  ? t('tucopramp.completedBody', {
                      amount: t('tucopramp.amountDigitalPesos', {
                        amount: formatCop(order.gross_amount_copm),
                      }),
                    })
                  : t('tucopramp.completedBodyNoAmount')}
              </Text>
            )}
            {status !== 'completed' && (
              <Text style={styles.terminalBody}>
                {status === 'rejected'
                  ? t('tucopramp.rejectedBody')
                  : status === 'refund-owed'
                    ? t('tucopramp.onrampRefundOwedBody')
                    : status === 'refunded'
                      ? t('tucopramp.onrampRefundedBody')
                      : status === 'expired'
                        ? t('tucopramp.expiredBody')
                        : t('tucopramp.cancelledBody')}
              </Text>
            )}
            {status === 'rejected' && !!orderId && (
              <Text style={styles.referenceValue} selectable testID="tucopramp-onramp-reference">
                {t('tucopramp.orderReference', { id: orderId })}
              </Text>
            )}
            <Button
              text={t('tucopramp.closeCta')}
              onPress={onCloseAndExit}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              testID="tucopramp-onramp-close"
            />
          </View>
        )}

        {status === 'expired' && order && (
          <View testID="tucopramp-onramp-late-proof">
            <Text style={styles.statusHeading} testID="tucopramp-onramp-final-heading">
              {t('tucopramp.lateProof.heading')}
            </Text>
            <Text style={styles.body} testID="tucopramp-onramp-late-proof-body">
              {t('tucopramp.lateProof.bodyNoDate')}
            </Text>
            {!!lateProofUntil && (
              <Text style={styles.leaveHint} testID="tucopramp-onramp-late-proof-until">
                {t('tucopramp.lateProof.until', { date: lateProofUntil })}
              </Text>
            )}
            {!!proofUploadErrorCode && (
              <InLineNotification
                variant={NotificationVariant.Error}
                description={t(errorMessageKey(proofUploadErrorCode), {
                  defaultValue: t('tucopramp.errors.proof_upload_failed'),
                })}
                style={styles.amountAlert}
                testID="tucopramp-onramp-upload-error"
              />
            )}
            {!LATE_PROOF_REFUSED_CODES.includes(proofUploadErrorCode ?? '') && (
              <Button
                text={t('tucopramp.lateProof.uploadCta')}
                onPress={onUploadProof}
                size={BtnSizes.FULL}
                type={BtnTypes.PRIMARY}
                testID="tucopramp-onramp-late-upload"
              />
            )}
            {!!orderId && (
              <Text style={styles.referenceValue} selectable testID="tucopramp-onramp-reference">
                {t('tucopramp.orderReference', { id: orderId })}
              </Text>
            )}
            <Button
              text={t('tucopramp.closeCta')}
              onPress={onCloseAndExit}
              size={BtnSizes.FULL}
              type={BtnTypes.SECONDARY}
              style={styles.cancelOrderButton}
              testID="tucopramp-onramp-close"
            />
          </View>
        )}

        {status === 'error' && (
          <View style={styles.centered}>
            <Text style={styles.errorHeading} testID="tucopramp-onramp-error-heading">
              {t(
                isPersonLimitCode(errorCode)
                  ? 'tucopramp.personLimitHeading'
                  : 'tucopramp.errorHeading'
              )}
            </Text>
            <Text style={styles.body} testID="tucopramp-onramp-error-body">
              {clientLimitCopyForCode(t, errorCode, 'p2p_onramp') ??
                t(errorMessageKey(errorCode), { defaultValue: t('tucopramp.errors.unknown') })}
            </Text>
            {errorCode === 'amount_limit_exceeded' && (
              <Text style={styles.terminalBody} testID="tucopramp-onramp-error-limits">
                {t('tucopramp.orderLimitsSummary', {
                  min: formatCop(limits.min_order_cop),
                  max: formatCop(limits.max_order_cop),
                })}
              </Text>
            )}
            <ErrorFooter
              errorCode={errorCode}
              retryAfterSeconds={errorRetryAfterSeconds}
              requestId={errorRequestId}
              onRetry={isPersonLimitCode(errorCode) ? undefined : onRetryAfterError}
              retryButtonTestId="tucopramp-onramp-retry"
            />
            {isPersonLimitCode(errorCode) && (
              <Button
                text={t('tucopramp.closeCta')}
                onPress={onCloseAndExit}
                size={BtnSizes.FULL}
                type={BtnTypes.SECONDARY}
                style={styles.cancelOrderButton}
                testID="tucopramp-onramp-person-limit-close"
              />
            )}
          </View>
        )}
      </KeyboardAwareScrollView>

      {formStepsOpen && buyStep === 'document' && (
        <StickyCtaBottom>
          <Button
            text={t('continue')}
            onPress={() => cedulaValid && setBuyStep('name')}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            disabled={!cedulaValid}
            testID="tucopramp-onramp-document-continue"
          />
        </StickyCtaBottom>
      )}

      {formStepsOpen && buyStep === 'name' && (
        <StickyCtaBottom>
          <Button
            text={t('continue')}
            onPress={() => nameValid && setBuyStep('email')}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            disabled={!nameValid}
            testID="tucopramp-onramp-name-continue"
          />
        </StickyCtaBottom>
      )}

      {formStepsOpen && buyStep === 'email' && (
        <StickyCtaBottom>
          <Button
            text={t('continue')}
            onPress={() => formValid && setBuyStep('origin')}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            disabled={!formValid}
            testID="tucopramp-onramp-get-quote"
          />
        </StickyCtaBottom>
      )}

      {formStepsOpen && buyStep === 'saved' && (
        <StickyCtaBottom>
          <Button
            text={t('tucopramp.steps.savedContinueCta')}
            onPress={() => formValid && setBuyStep('origin')}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            disabled={!formValid}
            testID="tucopramp-onramp-saved-continue"
          />
          <Button
            text={t('tucopramp.steps.savedEditCta')}
            onPress={() => setBuyStep('document')}
            size={BtnSizes.FULL}
            type={BtnTypes.SECONDARY}
            style={styles.cancelOrderButton}
            testID="tucopramp-onramp-saved-edit"
          />
        </StickyCtaBottom>
      )}

      {formStepsOpen && buyStep === 'amount' && bounds.blocked && (
        // Nothing to type at a blocked level: the way out is support. Outside the amount footer,
        // so its margin matches the sale's.
        <StickyCtaBottom>
          <Button
            text={t('contactSupport')}
            onPress={() => navigate(Screens.SupportContact)}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            testID="tucopramp-onramp-blocked-support"
          />
        </StickyCtaBottom>
      )}
      {amountFits && (
        <View
          style={[styles.amountFooter, styles.amountFooterGrow]}
          testID="tucopramp-onramp-amount-footer"
        >
          {/* Its own height, so the keypad never sits on the amount or a two-line error. */}
          <View style={styles.amountArea}>
            <TextInput
              style={styles.amountBig}
              placeholder="COP$0"
              placeholderTextColor={Colors.gray3}
              keyboardType="number-pad"
              value={amount ? `COP$${formatAmountDigits(amount)}` : ''}
              onChangeText={(v) => setAmount(readPesosAmount(v, amount))}
              // The app keypad in the footer types the amount, as in the other amount steps.
              showSoftInputOnFocus={false}
              testID="tucopramp-onramp-amount"
            />
            {/* Limits show only once the amount leaves them (design rule). */}
            {amountNum === 0 ? null : amountNum < bounds.min ? (
              <Text style={styles.amountError} testID="tucopramp-onramp-amount-below-min">
                {t('tucopramp.amountBelowMin', { min: formatCop(bounds.min) })}
              </Text>
            ) : amountNum > bounds.max ? (
              <Text style={styles.amountError} testID="tucopramp-onramp-amount-above-max">
                {t('tucopramp.amountAboveMax', { max: formatCop(bounds.max) })}
              </Text>
            ) : bounds.remaining !== null && amountNum > bounds.remaining ? (
              <Text style={styles.amountError} testID="tucopramp-onramp-amount-above-remaining">
                {t('tucopramp.steps.amountAboveRemaining', {
                  left: formatCop(bounds.remaining),
                })}
              </Text>
            ) : null}
          </View>
          <NumberKeypad
            testID="tucopramp-onramp-keypad"
            compact={smallScreen}
            onDigitPress={(digit) => setAmount(sanitizeAmountDigits(`${amount}${digit}`))}
            onBackspacePress={() => setAmount(amount.slice(0, -1))}
            onBackspaceLongPress={() => setAmount('')}
          />
          <StickyCtaBottom>
            <Button
              text={t('continue')}
              onPress={onAmountContinue}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              disabled={!amountValid}
              testID="tucopramp-onramp-amount-continue"
            />
          </StickyCtaBottom>
        </View>
      )}

      {formStepsOpen && (buyStep === 'holder' || buyStep === 'holderReason') && (
        <HolderFooter
          part={buyStep === 'holder' ? 'who' : 'why'}
          holder={originHolder}
          client={{ documentType, documentNumber: cedula }}
          onContinue={buyStep === 'holder' ? () => setBuyStep('holderReason') : onRequestQuote}
          testID={
            buyStep === 'holder'
              ? 'tucopramp-onramp-step-holder'
              : 'tucopramp-onramp-step-holder-reason'
          }
        />
      )}

      {status === 'quote-ready' && quote && (
        <StickyCtaBottom testID="tucopramp-onramp-review-footer">
          {!quoteExpired && (
            <TouchableOpacity
              style={styles.consentRow}
              onPress={() => setConsentAccepted((v) => !v)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: consentAccepted }}
              testID="tucopramp-onramp-consent"
            >
              <View
                style={[styles.consentCheckbox, consentAccepted && styles.consentCheckboxChecked]}
              >
                {consentAccepted && <Text style={styles.consentCheckmark}>✓</Text>}
              </View>
              <Text style={[styles.consentTextBlock, styles.consentLabel]}>
                {t('tucopramp.consent.label')}{' '}
                <Text
                  style={styles.consentInlineLink}
                  onPress={() =>
                    Linking.openURL(TUCOPRAMP_TERMS_URL).catch(() => {
                      Logger.warn(TAG, 'Failed to open the terms URL')
                    })
                  }
                >
                  {t('tucopramp.consent.linkText')}
                </Text>
              </Text>
            </TouchableOpacity>
          )}
          {quoteExpired ? (
            <Button
              text={t('bridgeRampPay.review.requote')}
              onPress={onRequestQuote}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              style={styles.footerCta}
              testID="tucopramp-onramp-requote"
            />
          ) : (
            <Button
              text={t('tucopramp.confirmCreateOrderCta')}
              onPress={onSubmitOrder}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              disabled={!consentAccepted || !originOwner || orderLocked}
              style={styles.footerCta}
              testID="tucopramp-onramp-create-order"
            />
          )}
          {smallScreen ? (
            <TextButton
              onPress={onEditRequest}
              style={styles.editLink}
              containerStyle={styles.editLinkContainer}
              hitSlop={EDIT_LINK_HIT_SLOP}
              testID="tucopramp-onramp-edit"
            >
              {t('tucopramp.editCta')}
            </TextButton>
          ) : (
            <Button
              text={t('tucopramp.editCta')}
              onPress={onEditRequest}
              size={BtnSizes.FULL}
              type={BtnTypes.SECONDARY}
              style={styles.footerCta}
              testID="tucopramp-onramp-edit"
            />
          )}
        </StickyCtaBottom>
      )}

      <Dialog
        isVisible={cancelConfirmVisible}
        title={t('tucopramp.cancelConfirmTitle')}
        actionText={t('tucopramp.cancelConfirmYes') ?? ''}
        actionPress={() => {
          setCancelConfirmVisible(false)
          if (order?.order_id) {
            dispatch(cancelOnrampOrder({ orderId: order.order_id }))
          }
        }}
        secondaryActionText={t('tucopramp.cancelConfirmNo') ?? ''}
        secondaryActionPress={() => setCancelConfirmVisible(false)}
        onBackgroundPress={() => setCancelConfirmVisible(false)}
        testID="tucopramp-onramp-cancel-confirm"
      >
        {t('tucopramp.cancelConfirmBody')}
      </Dialog>

      <PickerModal<DocumentType>
        visible={docTypePickerOpen}
        title={t('tucopramp.documentType.pickerTitle')}
        options={documentTypeOptions}
        selectedValue={documentType}
        testIdPrefix="tucopramp-onramp-doc-type-option"
        onClose={() => setDocTypePickerOpen(false)}
        onSelect={(v) => {
          setDocumentType(v)
          setCedula(sanitizeDocument(v, cedula))
        }}
      />
      {/* Lifts the fixed Continuar above the phone keyboard. */}
      <KeyboardSpacer />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  identityNotice: {
    marginBottom: Spacing.Regular16,
  },
  container: { flex: 1, backgroundColor: Colors.white },
  content: { paddingHorizontal: Spacing.Regular16, paddingVertical: Spacing.Regular16 },
  stepTitle: { ...typeScale.titleSmall, color: Colors.black, marginBottom: Spacing.Small12 },
  stepInput: { marginTop: Spacing.Regular16 },
  deadline: { marginBottom: Spacing.Small12 },
  keyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  keyValue: { flexShrink: 1, marginRight: Spacing.Small12 },
  copyLink: { ...typeScale.labelSemiBoldSmall, color: Colors.primary },
  label: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.gray4,
    marginTop: Spacing.Regular16,
    marginBottom: Spacing.Smallest8,
  },
  input: {
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: 8,
    padding: Spacing.Small12,
    ...typeScale.bodyMedium,
    color: Colors.black,
    minHeight: 44,
  },
  leaveHint: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
    textAlign: 'center',
    marginTop: Spacing.Smallest8,
  },
  helper: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: Spacing.Smallest8,
  },
  amountBig: {
    ...typeScale.titleLarge,
    color: Colors.black,
    paddingVertical: Spacing.Smallest8,
  },
  amountArea: { minHeight: AMOUNT_AREA_HEIGHT },
  amountError: { ...typeScale.bodySmall, color: Colors.errorDark, marginTop: Spacing.Smallest8 },
  amountAlert: {
    marginTop: Spacing.Smallest8,
    marginBottom: Spacing.Smallest8,
  },
  pickerTouchable: {
    padding: Spacing.Small12,
    borderColor: Colors.gray2,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  pickerValue: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    flexShrink: 1,
  },
  helperError: {
    ...typeScale.bodySmall,
    color: Colors.errorDark,
    marginTop: Spacing.Smallest8,
  },
  spinner: { marginVertical: Spacing.Thick24 },
  ctaSpacer: { marginTop: Spacing.Thick24 },
  amountFooter: { paddingHorizontal: Spacing.Regular16, gap: Spacing.Smallest8 },
  amountFooterGrow: { flexGrow: 1, justifyContent: 'space-between' },
  scrollFit: { flexGrow: 0 },
  centered: { alignItems: 'center', paddingVertical: Spacing.Thick24 },
  cancelOrderButton: { marginTop: Spacing.Regular16 },
  terminalBody: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    textAlign: 'center',
    marginBottom: Spacing.Thick24,
    paddingHorizontal: Spacing.Regular16,
  },
  statusHeading: {
    ...typeScale.titleMedium,
    color: Colors.black,
    marginBottom: Spacing.Regular16,
    textAlign: 'center',
  },
  errorHeading: {
    ...typeScale.titleMedium,
    color: Colors.errorDark,
    marginBottom: Spacing.Regular16,
    textAlign: 'center',
  },
  body: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    textAlign: 'center',
    marginBottom: Spacing.Regular16,
  },
  infoBox: {
    backgroundColor: Colors.gray1,
    borderRadius: 12,
    padding: Spacing.Regular16,
    marginBottom: Spacing.Regular16,
  },
  rejectionBanner: {
    backgroundColor: Colors.errorLight,
    borderRadius: 12,
    padding: Spacing.Regular16,
    marginBottom: Spacing.Regular16,
    borderLeftWidth: 4,
    borderLeftColor: Colors.error,
  },
  rejectionBannerTitle: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.error,
    marginBottom: Spacing.Smallest8,
  },
  rejectionBannerBody: {
    ...typeScale.bodySmall,
    color: Colors.black,
  },
  infoLabel: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginBottom: Spacing.Smallest8,
  },
  infoValue: { ...typeScale.labelSemiBoldSmall, color: Colors.black },
  noFeeNote: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.successDark,
    marginBottom: Spacing.Smallest8,
  },
  referenceValue: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    textAlign: 'center',
    marginBottom: Spacing.Regular16,
  },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  consentCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: Colors.gray4,
    marginRight: Spacing.Smallest8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  consentCheckboxChecked: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  consentCheckmark: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.white,
  },
  consentTextBlock: {
    flex: 1,
  },
  consentLabel: {
    ...typeScale.bodySmall,
    color: Colors.black,
  },
  consentLink: {
    ...typeScale.bodySmall,
    color: Colors.primary,
    marginTop: Spacing.Tiny4,
    textDecorationLine: 'underline',
  },
  consentInlineLink: {
    ...typeScale.bodySmall,
    color: Colors.primary,
    textDecorationLine: 'underline',
  },
  footerCta: { marginTop: Spacing.Regular16 },
  editLink: { textAlign: 'center' },
  editLinkContainer: { alignSelf: 'center', paddingTop: Spacing.Small12 },
})

export default TuCOPRampOnrampFlow
