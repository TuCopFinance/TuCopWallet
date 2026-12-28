import { NativeStackScreenProps } from '@react-navigation/native-stack'
import InfoBottomSheet from 'src/components/InfoBottomSheet'
import Touchable from 'src/components/Touchable'
import Help from 'src/icons/settings/Help'
import BigNumber from 'bignumber.js'
import Clipboard from '@react-native-clipboard/clipboard'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  AppState,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Dialog from 'src/components/Dialog'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import DownArrowIcon from 'src/icons/navigation/DownArrowIcon'
import { navigate, navigateBack, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import useMoneyFlowLeaving from 'src/navigator/useMoneyFlowLeaving'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import {
  AccountOwner,
  EMPTY_HOLDER,
  HolderFooter,
  HolderForm,
  holderFormValid,
  holderReasonValid,
  HolderStep,
  orderSide,
  OwnerChoiceStep,
} from 'src/tucopramp/AccountOwnerSteps'
import { addConsentBreadcrumb } from 'src/tucopramp/consentBreadcrumb'
import { clientLimitCopyForCode, useClientLimits } from 'src/tucopramp/clientLimits'
import ErrorFooter from 'src/tucopramp/ErrorFooter'
import IdentityLimitNotice from 'src/tucopramp/IdentityLimitNotice'
import { useIdentityLimitLock } from 'src/tucopramp/identityLimit'
import { errorMessageKey, isPersonLimitCode } from 'src/tucopramp/errorCopy'
import { p2pFeeSplit } from 'src/tucopramp/fee'
import { formatCop } from 'src/tucopramp/format'
import { copBalanceLabel } from 'src/bridgeramp/display'
import { isBreBKeyPayoutEnabled } from 'src/tucopramp/payoutMethods'
import {
  DOCUMENT_TYPES,
  DocumentType,
  MAX_DOCUMENT_LENGTH,
  getDocumentAutoCapitalize,
  getDocumentKeyboardType,
  isValidDocument,
  sanitizeDocument,
} from 'src/tucopramp/limits'
import {
  formatSecondsLeft,
  isPastDeadline,
  useQuoteDeadline,
  useSecondsLeft,
} from 'src/fiatExchanges/quoteDeadline'
import { ReviewCard, ReviewDivider, ReviewRow } from 'src/fiatExchanges/ReviewCard'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import KeyboardAwareScrollView from 'src/components/KeyboardAwareScrollView'
import KeyboardSpacer from 'src/components/KeyboardSpacer'
import TextButton from 'src/components/TextButton'
import NumberKeypad, { SMALL_SCREEN_HEIGHT } from 'src/components/NumberKeypad'
import { AMOUNT_AREA_HEIGHT } from 'src/tucopramp/amountArea'
import StatusTimeline, { StatusTimelineStep } from 'src/components/StatusTimeline'
import { TechDetail, openRampHelp, useOpenActivity } from 'src/fiatExchanges/rampStatusActions'
import { maskBreBKey } from 'src/fiatExchanges/withdrawDraft'
import { toTitleCase } from 'src/tucopramp/nameFormat'
import OrderCheckFailed from 'src/tucopramp/OrderCheckFailed'
import { PickerModal } from 'src/tucopramp/PickerModal'
import ProofViewer from 'src/tucopramp/proof/ProofViewer'
import {
  MAX_ACCOUNT_NUMBER_LENGTH,
  MAX_BREB_KEY_LENGTH,
  MAX_FULL_NAME_LENGTH,
  formatAmountDigits,
  isValidBankAccountNumber,
  isValidBreBKey,
  isValidEmail,
  isValidFullName,
  normalizeFullName,
  parseAmountDigits,
  readPesosAmount,
  sanitizeAmountDigits,
  sanitizeDigits,
  sanitizeFullName,
} from 'src/tucopramp/validation'
import { p2pAmountBounds, useStepBack } from 'src/tucopramp/formSteps'
import {
  cancelOfframpOrder,
  checkActiveOfframpOrder,
  fetchBanks,
  fetchUserProfile,
  pollOfframpOrder,
  requestOfframpQuote,
  offrampDepositFlowId,
  sendOfframpDeposit,
  stopOfframpPolling,
  submitOfframpOrder,
} from 'src/tucopramp/saga'
import {
  banksSelector,
  effectiveLimitsSelector,
  offrampActiveCheckStatusSelector,
  offrampActiveOrderDetailSelector,
  offrampActiveOrderIdSelector,
  offrampActiveOrderMissingMultisigSelector,
  offrampCurrentOrderSelector,
  offrampDepositTxErrorCodeSelector,
  offrampDepositTxHashSelector,
  offrampDepositTxStatusSelector,
  offrampErrorCodeSelector,
  offrampErrorRequestIdSelector,
  offrampErrorRetryAfterSecondsSelector,
  offrampLastPayoutSelector,
  offrampLastQuoteSelector,
  offrampSavedPayoutProfilesSelector,
  offrampStatusSelector,
  sharedWalletProfileSelector,
  userProfileSelector,
} from 'src/tucopramp/selectors'
import {
  offrampDepositRetry,
  offrampEditRequest,
  offrampReset,
  offrampRetryAfterError,
} from 'src/tucopramp/slice'
import { BankAccountType, PayoutMethod } from 'src/tucopramp/types'
import { usePrepareSendTransactions } from 'src/send/usePrepareSendTransactions'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { NetworkId } from 'src/transactions/types'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import { findRecordByIndexSelector } from 'src/viem/sentTransactionLog'
import { getSerializablePreparedTransaction } from 'src/viem/preparedTransactionSerialization'
import Logger from 'src/utils/Logger'
import { COPM_TOKEN_ID_MAINNET, networkIdToChainId } from 'src/web3/networkConfig'
import { prefillProfile } from 'src/tucopramp/profile'
import { walletAddressSelector } from 'src/web3/selectors'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import { p2pSellStep, retirarServiceStep } from 'src/fiatExchanges/rampSteps'
import i18n from 'src/i18n'
import { getDatetimeDisplayString } from 'src/utils/time'

type Props = NativeStackScreenProps<StackParamList, Screens.TuCOPRampOfframpFlow>

// One question per screen. 'amount' and 'details' (payout) are skipped when Retirar already chose
// them; name, document and email are asked only when nothing saved fills them.
type SellStep =
  | 'amount'
  | 'details'
  | 'owner'
  | 'holder'
  | 'holderReason'
  | 'name'
  | 'document'
  | 'email'
// Whose account receives comes last, so the client's own document is known when the holder's
// is checked against it.
const SELL_STEPS: SellStep[] = [
  'amount',
  'details',
  'name',
  'document',
  'email',
  'owner',
  'holder',
  'holderReason',
]

// TuCOPRamp legal terms URL. Reuses the existing TuCop TOS since Legal has
// not published a TuCOPRamp-specific version yet; when they do, update this
// constant (and the onramp mirror) in the same commit + confirm with Ops.
const TUCOPRAMP_TERMS_URL = 'https://tucop.xyz/terminos-y-condiciones/'

// Prepare results that mean the wallet cannot pay the COPm transfer + gas.
type BalanceIssue =
  | 'insufficient_balance'
  | 'need-decrease-spend-amount-for-gas'
  | 'not-enough-balance-for-gas'

const BALANCE_ISSUE_COPY: Record<BalanceIssue, string> = {
  insufficient_balance: 'tucopramp.balanceErrors.insufficientBalance',
  'need-decrease-spend-amount-for-gas': 'tucopramp.balanceErrors.needDecreaseForGas',
  'not-enough-balance-for-gas': 'tucopramp.balanceErrors.notEnoughForGas',
}

function isBalanceIssue(code: string | null): code is BalanceIssue {
  return !!code && code in BALANCE_ISSUE_COPY
}

// Single screen master that drives the full off-ramp flow via conditional
// rendering on the redux flow status. Keeps navigation shallow.
// s3-34 steps for a P2P withdrawal whose Pesos were sent.
export function offrampTimeline({
  t,
  status,
  amount,
  receive,
  payingTitle,
}: {
  t: (key: string, options?: Record<string, unknown>) => string
  status: string
  amount: string
  receive: string | null
  payingTitle: string
}): StatusTimelineStep[] {
  const received = status === 'deposit-confirmed' || status === 'processing'
  const paying = status === 'processing'
  return [
    { title: t('rampWithdraw.tl.sent', { amount }), state: 'done' },
    { title: t('rampWithdraw.tl.received'), state: received ? 'done' : 'current' },
    { title: payingTitle, state: paying ? 'current' : 'pending' },
    {
      title: t('rampOrders.status.paid'),
      subtitle: receive ? t('rampWithdraw.tl.youReceive', { amount: receive }) : null,
      state: 'pending',
    },
  ]
}

// No top slop: the link sits right under the button that creates the order.
const EDIT_LINK_HIT_SLOP = { left: 16, right: 16, bottom: 12 }

function TuCOPRampOfframpFlow({ route }: Props) {
  // Set by Retirar v5 (WithdrawMethod): the amount and payout the user already chose.
  const prefill = route.params?.prefill
  const { t } = useTranslation()
  const dispatch = useDispatch()

  const status = useSelector(offrampStatusSelector)
  const banks = useSelector(banksSelector)
  const quote = useSelector(offrampLastQuoteSelector)
  const quoteDeadlineMs = useQuoteDeadline(
    quote ? { id: quote.quote_id, expiresAt: quote.expires_at } : null
  )
  const quoteSecondsLeft = useSecondsLeft(status === 'quote-ready' ? quoteDeadlineMs : null)
  const quoteExpired = quoteSecondsLeft === 0
  const order = useSelector(offrampCurrentOrderSelector)
  const errorCode = useSelector(offrampErrorCodeSelector)

  const prefillAccount = prefill?.payout.method === 'bank_account' ? prefill.payout : null
  const [networkFeeInfoOpen, setNetworkFeeInfoOpen] = useState(false)
  const [amount, setAmount] = useState(() =>
    prefill ? sanitizeAmountDigits(prefill.amountCop.split('.')[0]) : ''
  )
  const [payoutMethod, setPayoutMethod] = useState<PayoutMethod>(
    prefill?.payout.method ?? 'bank_account'
  )
  const [bankCode, setBankCode] = useState<string>(prefillAccount?.bankCode ?? '')
  const [bankAccountType, setBankAccountType] = useState<BankAccountType>(
    (prefillAccount?.accountType as BankAccountType | null) ?? 'savings'
  )
  const [bankAccountNumber, setBankAccountNumber] = useState<string>(
    prefillAccount?.accountNumber ?? ''
  )
  const [breBKey, setBreBKey] = useState<string>(
    prefill?.payout.method === 'bre_b_key' ? prefill.payout.breBKey : ''
  )
  const [documentType, setDocumentType] = useState<DocumentType>('CC')
  const [cedula, setCedula] = useState<string>('')
  const [email, setEmail] = useState<string>('')
  const [emailLeft, setEmailLeft] = useState(false)
  const [emailConfirmed, setEmailConfirmed] = useState(false)
  const [fullName, setFullName] = useState<string>('')
  // null until the user acts: the screen then shows the first step still missing data.
  const [sellStep, setSellStep] = useState<SellStep | null>(prefill ? null : 'amount')
  const [stepHistory, setStepHistory] = useState<SellStep[]>([])
  // Whose account receives. Retirar > "A mi" already said it is the user's, unless the
  // account turns out to be saved as another person's (see the destination match below).
  const [destOwner, setDestOwner] = useState<AccountOwner | null>(prefill ? 'own' : null)
  const [destHolder, setDestHolder] = useState<HolderForm>(EMPTY_HOLDER)
  const [openPicker, setOpenPicker] = useState<null | 'bank' | 'accountType' | 'docType'>(null)
  const [consentAccepted, setConsentAccepted] = useState<boolean>(false)
  const [cancelConfirmVisible, setCancelConfirmVisible] = useState<boolean>(false)
  const [cancelInfoVisible, setCancelInfoVisible] = useState(false)
  const errorRetryAfterSeconds = useSelector(offrampErrorRetryAfterSecondsSelector)
  const errorRequestId = useSelector(offrampErrorRequestIdSelector)
  const limits = useSelector(effectiveLimitsSelector)
  // Same check as the buy: a blocked level is caught on the amount step. Loading or a
  // failed read is null, which never blocks.
  const clientLimits = useClientLimits('p2p')
  const levelBounds = p2pAmountBounds(limits, clientLimits, clientLimits?.services.p2p_offramp)
  const levelBlocked = levelBounds.blocked
  // Payout to a Bre-B key is off unless its gate is on: the form then asks
  // for a bank account only.
  const breBKeyPayoutEnabled = isBreBKeyPayoutEnabled()

  const walletAddress = useSelector(walletAddressSelector)
  const copmTokenInfo = useTokenInfo(COPM_TOKEN_ID_MAINNET)
  const feeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, NetworkId['celo-mainnet'])
  )
  const depositTxHash = useSelector(offrampDepositTxHashSelector)
  const depositTxStatus = useSelector(offrampDepositTxStatusSelector)
  const depositTxErrorCode = useSelector(offrampDepositTxErrorCodeSelector)
  const activeCheckStatus = useSelector(offrampActiveCheckStatusSelector)
  const activeOrderId = useSelector(offrampActiveOrderIdSelector)
  const openActivity = useOpenActivity()
  const activeOrderMissingMultisig = useSelector(offrampActiveOrderMissingMultisigSelector)
  const activeOrderDetail = useSelector(offrampActiveOrderDetailSelector)
  const lastPayout = useSelector(offrampLastPayoutSelector)
  const userProfile = useSelector(userProfileSelector)
  const sharedWallet = useSelector(sharedWalletProfileSelector)
  const savedPayoutProfiles = useSelector(offrampSavedPayoutProfilesSelector)
  const { prepareTransactionsResult, refreshPreparedTransactions, clearPreparedTransactions } =
    usePrepareSendTransactions()
  // Guards against dispatching sendOfframpDeposit twice for the same order
  // when the component re-renders (usePrepareSendTransactions result updates,
  // poll ticks, etc.). The saga is also takeLeading so a stray double-tap
  // wouldn't broadcast twice either way; this ref keeps the UI honest.
  const dispatchedSendOrderIdRef = useRef<string | null>(null)
  const [autoSendError, setAutoSendError] = useState<string | null>(null)
  // Bumped by "Intentar de nuevo" on a failed deposit to re-run the prepare.
  const [prepareAttempt, setPrepareAttempt] = useState(0)
  // The attempt whose deposit prepare has resolved. The send effect only
  // signs a result from the current attempt, never a stale one (e.g. the tx
  // prepared before a revert, whose nonce is already used).
  const [preparedAttempt, setPreparedAttempt] = useState(-1)
  const [activeReferenceCopied, setActiveReferenceCopied] = useState<boolean>(false)
  const [proofOpen, setProofOpen] = useState(false)

  // The order the screen follows: the one created here (kept across leaving
  // the screen while it is open) or the one resumed from the server.
  const trackedOrderId = order?.order_id ?? activeOrderId
  // This wallet already broadcast the order's deposit (the record goes away
  // only after a mined revert).
  const depositInSentLog = useSelector(
    (state) =>
      !!trackedOrderId &&
      !!findRecordByIndexSelector(state, offrampDepositFlowId(trackedOrderId), 0)
  )
  const pollActive =
    status === 'awaiting-deposit' ||
    status === 'deposit-confirmed' ||
    status === 'processing' ||
    // refund-owed is open: the refund is on its way and the poller is what
    // flips the screen to refunded when it lands.
    status === 'refund-owed'

  // maxFeeAmount is expressed in the fee currency (COPm on Celo when the user
  // pays fees with COPm). Since 1 COPm = 1 COP always, we render it directly
  // as COP without any FX conversion.
  const { maxFeeAmount, feeCurrency: feeTokenInfo } =
    getFeeCurrencyAndAmounts(prepareTransactionsResult)

  useEffect(() => {
    dispatch(fetchBanks())
    dispatch(fetchUserProfile())
    // Enforce one-active-order-at-a-time: ask the server whether the wallet
    // already has an in-flight offramp order BEFORE the user starts filling
    // the form. If there is one, the resume view takes over; if not, the
    // fresh form path is unlocked.
    dispatch(checkActiveOfframpOrder())
    return () => {
      dispatch(stopOfframpPolling())
      dispatch(offrampReset())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // With the gate off this screen only follows an order the user already has. Without one it
  // would offer the form of a new withdrawal, so it closes. A failed check proves nothing
  // about the order, so it offers a retry instead.
  const sellEnabled = getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
  const onlyNewSaleLeft = status === 'idle' && activeCheckStatus === 'done'
  const orderCheckFailed = !sellEnabled && status === 'idle' && activeCheckStatus === 'failed'
  const mounted = useRef(false)
  useEffect(() => {
    // On mount the check has not run yet: what the store says is from an earlier visit.
    if (mounted.current && !sellEnabled && onlyNewSaleLeft) navigateBack()
    mounted.current = true
  }, [sellEnabled, onlyNewSaleLeft])

  // Prefill payout section from the most recent completed order. Only runs
  // when the user has not typed anything into those fields yet (to avoid
  // stomping user input). The full bank_account_number is never prefilled -
  // server returns only last_4 for privacy - so bank_account_number always
  // starts empty for the user to re-enter.
  useEffect(() => {
    // The user already chose where the money goes (Retirar v5).
    if (!lastPayout || prefill) return
    if (lastPayout.method === 'bre_b_key') {
      // With that payout off, the last key is not offered again.
      if (breBKeyPayoutEnabled && !breBKey && lastPayout.bre_b_key) {
        setBreBKey(lastPayout.bre_b_key)
        setPayoutMethod('bre_b_key')
      }
      return
    }
    // Only while the user has not picked a bank: the last payout's bank and
    // account type are a suggestion, never an override of a choice.
    if (lastPayout.method === 'bank_account' && lastPayout.bank_code && !bankCode) {
      setBankCode(lastPayout.bank_code)
      if (lastPayout.bank_account_type) {
        setBankAccountType(lastPayout.bank_account_type as BankAccountType)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastPayout?.method, lastPayout?.bank_code, lastPayout?.bre_b_key, breBKeyPayoutEnabled])

  // A Bre-B key cannot stay selected while that payout is off.
  useEffect(() => {
    if (!breBKeyPayoutEnabled && payoutMethod === 'bre_b_key') {
      setPayoutMethod('bank_account')
    }
  }, [breBKeyPayoutEnabled, payoutMethod])

  // Prefill personal info from the /me endpoint. Server persists the user's
  // full_name and primary_email so the second order onwards autofills them.
  // cedula is intentionally omitted: server only returns cedula_last_4 for
  // privacy, so the user must always retype the full number.
  // A shared wallet (persons_count above 1) prefills nothing: the seller
  // types their own data. A profile restored from an earlier session can
  // prefill before /me says the wallet is shared, so those values are
  // taken back out unless the user already edited them.
  const prefilledRef = useRef<{ email?: string; fullName?: string }>({})
  useEffect(() => {
    if (sharedWallet) {
      const prefilled = prefilledRef.current
      if (prefilled.email !== undefined && email === prefilled.email) setEmail('')
      if (prefilled.fullName !== undefined && fullName === prefilled.fullName) setFullName('')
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userProfile?.primary_email, userProfile?.full_name, sharedWallet])

  // Destination-match override. As the user types a Bre-B key or a full bank
  // account, look for a saved payout profile that shares the destination.
  // When a match hits, OVERWRITE the personal info (nombres, apellidos,
  // cedula) with the ones tied to that specific destination. The email is
  // never taken from here: only what the ramp has (/me) fills it. This
  // handles the "one wallet, many beneficiaries" case: e.g. sending to
  // spouse's account should not carry over the /me profile's name; the
  // user typed the same account before with different personal info and we
  // reuse it exactly. Bank_account_type is also overwritten because it
  // pairs 1:1 with the account number.
  const destinationKey =
    payoutMethod === 'bre_b_key'
      ? `key:${breBKey.trim()}`
      : `bank:${bankCode ?? ''}:${bankAccountNumber.trim()}`
  const ownLast4 = userProfile?.cedula_last_4 ?? null
  // The destination the user answered the owner question for, and the one whose saved data
  // already filled the form: neither is applied twice, so a late /me never undoes them.
  const ownerAnsweredFor = useRef<string | null>(null)
  const filledFrom = useRef<{ key: string; fullName: string; cedula: string } | null>(null)

  // A new account or key needs a new answer, and never keeps the last one's holder.
  const lastDestinationKey = useRef(destinationKey)
  const typeAppliedFor = useRef<string | null>(null)
  useEffect(() => {
    if (lastDestinationKey.current === destinationKey) return
    lastDestinationKey.current = destinationKey
    typeAppliedFor.current = null
    setDestHolder(EMPTY_HOLDER)
    if (ownerAnsweredFor.current === null) return
    ownerAnsweredFor.current = null
    setDestOwner(null)
  }, [destinationKey])

  useEffect(() => {
    if (savedPayoutProfiles.length === 0) return
    const match = savedPayoutProfiles.find((p) => {
      if (payoutMethod === 'bre_b_key') {
        return p.method === 'bre_b_key' && !!breBKey && p.bre_b_key === breBKey.trim()
      }
      return (
        p.method === 'bank_account' &&
        !!bankAccountNumber &&
        !!bankCode &&
        p.bank_code === bankCode &&
        p.bank_account_number === bankAccountNumber.trim()
      )
    })
    if (!match) return
    const firstForDestination = filledFrom.current?.key !== destinationKey
    const answered = ownerAnsweredFor.current === destinationKey
    // An account saved as another person's (no document kept, or a document that is not
    // the user's) is asked again, never declared the user's own. Without the user's last 4
    // digits the saved document cannot be told apart, so it is asked too.
    const savedAsThirdParty = !match.cedula
    const savedForAnotherPerson =
      !sharedWallet && !!ownLast4 && !!match.cedula && !match.cedula.endsWith(ownLast4)
    const ownerUnknown = !sharedWallet && !ownLast4
    const askOwner = savedAsThirdParty || savedForAnotherPerson || ownerUnknown
    if (!answered) {
      // Retirar "A mi" stays the user's own once /me shows the saved document is theirs.
      if (askOwner) setDestOwner(null)
      else if (prefill) setDestOwner('own')
    }
    // Once per account: a later run (a late /me) must not undo the type the user picked.
    if (
      typeAppliedFor.current !== destinationKey &&
      match.method === 'bank_account' &&
      match.bank_account_type
    ) {
      typeAppliedFor.current = destinationKey
      if (match.bank_account_type !== bankAccountType) {
        setBankAccountType(match.bank_account_type as BankAccountType)
      }
    }
    // Until /me tells whose the saved data is, none of it goes into the client's fields: the
    // user types their own name and document, and the saved data is used once /me arrives.
    if (ownerUnknown) return
    if (savedForAnotherPerson) {
      if (!answered) {
        setDestHolder((h) => ({
          ...h,
          fullName: match.full_name ? normalizeFullName(match.full_name) : h.fullName,
          documentNumber: match.cedula ?? h.documentNumber,
        }))
      }
      // That person's data may have filled the client's fields before /me said whose it is.
      const filled = filledFrom.current
      if (filled && filled.key === destinationKey) {
        const ownName =
          !sharedWallet && userProfile?.full_name ? normalizeFullName(userProfile.full_name) : ''
        setFullName((f) => (f === filled.fullName ? ownName : f))
        setCedula((c) => (c === filled.cedula ? '' : c))
      }
      filledFrom.current = { key: destinationKey, fullName: '', cedula: '' }
    } else if (!savedAsThirdParty && firstForDestination) {
      const name = match.full_name ? normalizeFullName(match.full_name) : ''
      // Once the user answered, what they typed stays.
      if (!answered) {
        if (name) setFullName(name)
        if (match.cedula) setCedula(match.cedula)
      }
      filledFrom.current = { key: destinationKey, fullName: name, cedula: match.cedula }
    }
    if (!firstForDestination) return
    if (savedAsThirdParty) filledFrom.current = { key: destinationKey, fullName: '', cedula: '' }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destinationKey, savedPayoutProfiles, ownLast4, sharedWallet])

  // No bank is preselected: a first-time user must pick one ("Selecciona un
  // banco"), and a returning user gets the last payout's bank (see above).

  // One poller per open order, for every non-final status. Keyed on the
  // order id + "is open" so moving between open statuses does not restart
  // the poller, which tracks transitions across ticks. Stopped on close.
  useEffect(() => {
    if (pollActive && trackedOrderId) {
      dispatch(pollOfframpOrder({ orderId: trackedOrderId }))
    }
  }, [pollActive, trackedOrderId, dispatch])

  // Re-poll right away when the app comes back to the foreground, also after
  // the poller gave up (poll-timeout).
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active' && trackedOrderId && (pollActive || status === 'poll-timeout')) {
        dispatch(pollOfframpOrder({ orderId: trackedOrderId }))
      }
    })
    return () => subscription.remove()
  }, [pollActive, status, trackedOrderId, dispatch])

  // Prepare the COPm transfer once the quote is ready so we can display the
  // network fee in the breakdown card BEFORE the user hits Confirm. The real
  // deposit address is only known after order creation, so we estimate against
  // the wallet's own address (ERC-20 transfer gas is destination-independent
  // for this purpose). This is an estimate, not the tx that gets sent.
  useEffect(() => {
    if (status !== 'quote-ready' || !quote || !copmTokenInfo || !walletAddress) {
      return
    }
    clearPreparedTransactions()
    refreshPreparedTransactions({
      amount: new BigNumber(quote.gross_amount_copm),
      token: copmTokenInfo,
      recipientAddress: walletAddress,
      walletAddress,
      feeCurrencies,
    }).catch(() => {
      // Estimation failures are non-fatal: usePrepareSendTransactions already
      // logs via its own onError. We just fall through and hide the network
      // fee row when no result is available.
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, quote?.quote_id, walletAddress, copmTokenInfo?.tokenId])

  // Once the order exists and we are in awaiting-deposit, re-prepare the tx
  // against the REAL multisig address and auto-dispatch sendOfframpDeposit.
  // The wallet is the depositor: the user already consented at the confirm
  // step, so we broadcast the transfer on their behalf inside a saga that
  // stays local to the offramp flow (no navigate-away to a generic
  // TransactionSuccessScreen), then the existing poller moves the order to
  // deposit-confirmed/processing/completed. The chain_id guard refuses to
  // auto-send if the server ever returns anything other than Celo mainnet -
  // the wallet is Celo-only so any other chain_id would mean the funds land
  // on the wrong network.
  const orderChainMatches =
    !!order && order.chain_id === networkIdToChainId[NetworkId['celo-mainnet']]

  useEffect(() => {
    if (status !== 'awaiting-deposit' || !order || !copmTokenInfo || !walletAddress) {
      return
    }
    if (!orderChainMatches) {
      setAutoSendError('chain_mismatch')
      return
    }
    if (dispatchedSendOrderIdRef.current === order.order_id) {
      return
    }
    // A broadcast tx (or one in flight, or a failure waiting for the user's
    // "Intentar de nuevo") must never trigger a new send on re-entry.
    if (depositTxStatus !== 'idle') {
      return
    }
    // Never prepare a transfer without the address the order pays to.
    if (!order.multisig_address) {
      setAutoSendError('deposit_details_missing')
      return
    }
    clearPreparedTransactions()
    setAutoSendError(null)
    const attempt = prepareAttempt
    refreshPreparedTransactions({
      amount: new BigNumber(order.gross_amount_copm),
      token: copmTokenInfo,
      recipientAddress: order.multisig_address,
      walletAddress,
      feeCurrencies,
    })
      .then(() => setPreparedAttempt(attempt))
      .catch(() => {
        setAutoSendError('prepare_failed')
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    status,
    order?.order_id,
    walletAddress,
    copmTokenInfo?.tokenId,
    orderChainMatches,
    prepareAttempt,
  ])

  useEffect(() => {
    if (
      status !== 'awaiting-deposit' ||
      !order ||
      !copmTokenInfo ||
      !walletAddress ||
      !orderChainMatches ||
      !prepareTransactionsResult ||
      preparedAttempt !== prepareAttempt ||
      depositTxStatus !== 'idle' ||
      dispatchedSendOrderIdRef.current === order.order_id
    ) {
      return
    }
    // The wallet cannot cover the transfer + gas: say so instead of
    // spinning on "Preparando la transferencia" forever.
    if (prepareTransactionsResult.type !== 'possible') {
      setAutoSendError(prepareTransactionsResult.type)
      return
    }
    const tx = prepareTransactionsResult.transactions[0]
    if (!tx) return
    // CRITICAL destination guard. The quote-ready estimation and the
    // awaiting-deposit prepare share the same useAsyncCallback instance, so
    // during the render cycle where the clear + refresh happen the cached
    // result in the closure may still be the estimation's self-transfer
    // (recipientAddress = walletAddress). Broadcasting that would send the
    // user's COPm to themselves and register as "success". Refuse to sign
    // anything whose destination is not the real multisig for THIS order.
    // Requires a COPm ERC-20 transfer(to, amount) call: data must be at least
    // 4 (selector) + 32 (padded address) = 68 bytes; bytes 4..36 are the
    // recipient address, left-padded to 32.
    const rawData = tx.data ?? ''
    const dataHex = rawData.startsWith('0x') ? rawData.slice(2) : rawData
    if (dataHex.length < 8 + 64) {
      Logger.warn(
        'tucopramp/deposit-guard',
        'Prepared tx data too short to carry an ERC-20 transfer selector + recipient'
      )
      return
    }
    const multisigAddress = order.multisig_address
    if (!multisigAddress) return
    const recipientHex = '0x' + dataHex.slice(8 + 24, 8 + 64).toLowerCase()
    const expectedHex = multisigAddress.toLowerCase()
    const toHex = (tx.to ?? '').toLowerCase()
    const copmHex = COPM_TOKEN_ID_MAINNET.split(':')[1].toLowerCase()
    if (toHex !== copmHex) {
      Logger.warn(
        'tucopramp/deposit-guard',
        `Prepared tx target ${toHex} is not the COPm contract ${copmHex}. Refusing to sign.`
      )
      return
    }
    if (recipientHex !== expectedHex) {
      Logger.warn(
        'tucopramp/deposit-guard',
        `Prepared tx recipient ${recipientHex} does not match multisig ${expectedHex}. Refusing to sign.`
      )
      return
    }
    dispatchedSendOrderIdRef.current = order.order_id
    dispatch(
      sendOfframpDeposit({
        orderId: order.order_id,
        multisigAddress,
        amountCopm: order.gross_amount_copm,
        serializablePreparedTransaction: getSerializablePreparedTransaction(tx),
      })
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    status,
    order?.order_id,
    prepareTransactionsResult,
    depositTxStatus,
    preparedAttempt,
    prepareAttempt,
  ])

  // `amount` holds digits only; the input renders it with es-CO dots.
  const amountNum = useMemo(() => parseAmountDigits(amount), [amount])
  const copmBalance = copmTokenInfo?.balance ?? null
  const amountAboveBalance =
    !!copmBalance && amountNum > 0 && copmBalance.isLessThan(new BigNumber(amountNum))
  const amountValid =
    amountNum >= limits.min_order_cop && amountNum <= limits.max_order_cop && !amountAboveBalance

  const selectedBank = useMemo(() => banks?.find((b) => b.code === bankCode), [banks, bankCode])

  const payoutFieldsValid = useMemo(() => {
    if (payoutMethod === 'bre_b_key') {
      return breBKeyPayoutEnabled && isValidBreBKey(breBKey)
    }
    return (
      bankCode.length > 0 &&
      isValidBankAccountNumber(bankAccountNumber) &&
      (selectedBank?.supported_account_types ?? []).includes(bankAccountType)
    )
  }, [
    payoutMethod,
    breBKey,
    bankCode,
    bankAccountNumber,
    bankAccountType,
    selectedBank,
    breBKeyPayoutEnabled,
  ])

  const nameValid = isValidFullName(fullName)
  const cedulaValid = isValidDocument(documentType, cedula)
  // The email is always asked and sent. What the ramp has (/me, never the phone's saved data)
  // decides whether it comes filled in to confirm.
  const emailEmpty = email.trim().length === 0
  const emailValid = isValidEmail(email.trim())
  const rampHasEmail = !!prefillProfile(userProfile)?.primary_email
  const ownerReady =
    destOwner === 'own' || (destOwner === 'third_party' && holderFormValid(destHolder))
  const formValid =
    amountValid && cedulaValid && emailValid && payoutFieldsValid && nameValid && ownerReady

  const stepNeeded = (step: SellStep, owner?: AccountOwner | null) => {
    switch (step) {
      case 'amount':
        return !prefill || !amountValid
      case 'details':
        return !prefill || !payoutFieldsValid
      case 'owner':
        return (owner === undefined ? destOwner : owner) === null
      case 'holder':
        return (
          (owner === undefined ? destOwner : owner) === 'third_party' &&
          !holderFormValid(destHolder)
        )
      case 'holderReason':
        return (
          (owner === undefined ? destOwner : owner) === 'third_party' &&
          !holderReasonValid(destHolder.reason)
        )
      case 'name':
        return !nameValid
      case 'document':
        return !cedulaValid
      case 'email':
        return !emailValid || !emailConfirmed
    }
  }
  const nextStepAfter = (step: SellStep | null, owner?: AccountOwner | null): SellStep | null => {
    const from = step === null ? 0 : SELL_STEPS.indexOf(step) + 1
    return SELL_STEPS.slice(from).find((s) => stepNeeded(s, owner)) ?? null
  }
  const currentSellStep = sellStep ?? nextStepAfter(null)
  // Typing pins the step, so it does not jump away once its field turns valid.
  const pinStep = () => {
    if (sellStep === null && currentSellStep) setSellStep(currentSellStep)
  }

  // Network fee in COPm, for the balance check (1 COPm = 1 COP, no conversion).
  const isFeeCopm = !!feeTokenInfo && feeTokenInfo.tokenId === COPM_TOKEN_ID_MAINNET
  const networkFeeCop = isFeeCopm && maxFeeAmount ? Math.ceil(maxFeeAmount.toNumber()) : null
  // The review always shows the fee, in Pesos: converted when another token pays it. With no
  // price for the conversion the row stays hidden rather than naming a token.
  const copmPriceUsd = copmTokenInfo?.priceUsd
  const networkFeeShownCop =
    networkFeeCop !== null
      ? networkFeeCop
      : maxFeeAmount && feeTokenInfo?.priceUsd && copmPriceUsd?.gt(0)
        ? Math.max(
            1,
            Math.ceil(maxFeeAmount.times(feeTokenInfo.priceUsd).dividedBy(copmPriceUsd).toNumber())
          )
        : null

  // Can the wallet pay the quoted COPm (plus gas when gas is paid in COPm)?
  // Checked on the confirm step so no order is created for a deposit that
  // cannot be sent.
  let quoteBalanceIssue: BalanceIssue | null = null
  if (status === 'quote-ready' && quote) {
    if (prepareTransactionsResult && prepareTransactionsResult.type !== 'possible') {
      quoteBalanceIssue = prepareTransactionsResult.type
    } else if (copmBalance && copmBalance.isLessThan(quote.gross_amount_copm)) {
      quoteBalanceIssue = 'insufficient_balance'
    } else if (
      copmBalance &&
      networkFeeCop !== null &&
      copmBalance.isLessThan(new BigNumber(quote.gross_amount_copm).plus(networkFeeCop))
    ) {
      quoteBalanceIssue = 'need-decrease-spend-amount-for-gas'
    }
  }

  // Deposit step state for the awaiting-deposit view.
  const depositFailed =
    depositTxStatus === 'failed' || (!!autoSendError && autoSendError !== 'chain_mismatch')
  const depositErrorText = autoSendError
    ? isBalanceIssue(autoSendError)
      ? t(BALANCE_ISSUE_COPY[autoSendError], {
          balance: copBalanceLabel(copmBalance?.toNumber() ?? 0),
        })
      : autoSendError === 'deposit_details_missing'
        ? t('tucopramp.depositDetailsMissing')
        : t('tucopramp.autoSendError')
    : depositTxStatus === 'failed'
      ? t(
          `tucopramp.depositTxErrors.${depositTxErrorCode ?? 'broadcast_failed'}`,
          t('tucopramp.depositTxErrors.broadcast_failed')
        )
      : null
  const progressAmountCopm = order?.gross_amount_copm ?? activeOrderDetail?.gross_amount_copm ?? 0
  const progressGrossCop =
    activeOrderDetail?.gross_amount_cop ??
    order?.gross_amount_cop ??
    (amountNum > 0 ? amountNum : progressAmountCopm)
  // The create prices the order again, so the order's amounts win over the quote's.
  const progressNetCop =
    activeOrderDetail?.net_amount_to_user_cop ??
    order?.net_amount_to_user_cop ??
    quote?.net_amount_to_user_cop ??
    null
  // Where the payout goes: the server's copy of the order first, else what this screen sent.
  const progressKey =
    activeOrderDetail?.payout?.bre_b_key ??
    (payoutMethod === 'bre_b_key' && breBKey.trim() ? breBKey.trim() : null)
  const progressLast4 =
    !progressKey && payoutMethod === 'bank_account' && bankAccountNumber.length >= 4
      ? bankAccountNumber.slice(-4)
      : null
  const progressPayingTitle = progressKey
    ? t('rampWithdraw.tl.payingKey', { key: maskBreBKey(progressKey) })
    : progressLast4
      ? t('rampWithdraw.tl.payingAccount', { last4: progressLast4 })
      : t('rampOrders.status.paying')
  const pesosLabel = (value: BigNumber.Value) =>
    t('tucopramp.amountPesos', { amount: formatCop(new BigNumber(value).toNumber()) })
  const smallScreen = useWindowDimensions().height < SMALL_SCREEN_HEIGHT
  const progressDoneBody =
    progressNetCop === null
      ? null
      : progressKey
        ? t('rampWithdraw.done.bodyKey', {
            received: pesosLabel(progressNetCop),
            key: maskBreBKey(progressKey),
          })
        : progressLast4
          ? t('rampWithdraw.done.bodyAccount', {
              received: pesosLabel(progressNetCop),
              last4: progressLast4,
            })
          : null
  // Waiting / processing view: from the local order, or (resumed past
  // AWAITING_DEPOSIT without a local copy) from the server detail.
  const showOrderProgress =
    (status === 'awaiting-deposit' && !!order) ||
    ((status === 'deposit-confirmed' || status === 'processing') &&
      (!!order || !!activeOrderDetail))

  const onRequestQuote = () => onRequestQuoteWith(destOwner)
  const onRequestQuoteWith = (owner: AccountOwner | null) => {
    const ready = owner === 'own' || (owner === 'third_party' && holderFormValid(destHolder))
    if (!(amountValid && cedulaValid && emailValid && payoutFieldsValid && nameValid && ready)) {
      return
    }
    dispatch(
      requestOfframpQuote({
        gross_amount_cop: amountNum,
        payout_method: payoutMethod,
        bank_code: payoutMethod === 'bank_account' ? bankCode : undefined,
        bank_account_type: payoutMethod === 'bank_account' ? bankAccountType : undefined,
        cedula,
        document_type: documentType,
      })
    )
  }

  // Retirar v5: amount and payout come chosen, so once the personal data is known (saved for
  // this destination, or from the profile) the review opens without another tap.
  const autoQuoted = useRef(false)
  useEffect(() => {
    if (!sellEnabled || !prefill || autoQuoted.current || sellStep !== null || levelBlocked) return
    if (status !== 'idle' || activeCheckStatus !== 'done' || activeOrderId) return
    if (!formValid || currentSellStep !== null) return
    autoQuoted.current = true
    onRequestQuote()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, activeCheckStatus, activeOrderId, formValid, currentSellStep, sellStep, levelBlocked])

  const onStepContinue = () => {
    const step = currentSellStep
    if (!step) return
    if (step === 'email') setEmailConfirmed(true)
    // A field behind this step can turn invalid while the user is here (a late /me): Continuar
    // then goes back to that step instead of doing nothing.
    const next = nextStepAfter(step) ?? (formValid ? null : nextStepAfter(null))
    if (next && next !== step) {
      setStepHistory((h) => [...h, step])
      setSellStep(next)
    } else {
      setSellStep(step)
      onRequestQuote()
    }
  }

  const orderLocked = useIdentityLimitLock('p2p')
  const onSubmitOrder = () => {
    if (!quote || !consentAccepted || !destOwner) return
    // An expired value is refreshed on screen first: the user confirms what they will receive.
    if (isPastDeadline(quoteDeadlineMs)) {
      onRequestQuote()
      return
    }
    // Consent breadcrumb before the order request goes out: any error event
    // that follows will carry proof of when consent was recorded.
    addConsentBreadcrumb('offramp')
    dispatch(
      submitOfframpOrder({
        body: {
          gross_amount_cop: amountNum,
          cedula,
          document_type: documentType,
          full_name: normalizeFullName(fullName),
          email: email.trim(),
          payout_method: payoutMethod,
          ...(payoutMethod === 'bank_account'
            ? {
                bank_code: bankCode,
                bank_account_type: bankAccountType,
                bank_account_number: bankAccountNumber.trim(),
              }
            : { bre_b_key: breBKey.trim() }),
          consent_accepted: true,
          destination: orderSide(destOwner, destHolder),
        },
      })
    )
  }

  // Retry from the error view. Also re-checks the server for an open order:
  // if an earlier attempt did create one (e.g. a timeout on our side), the
  // check resumes it instead of letting the user create a second one.
  const onRetryAfterError = () => {
    dispatch(offrampRetryAfterError())
    dispatch(checkActiveOfframpOrder())
  }

  const onOwnerChosen = (owner: AccountOwner) => {
    ownerAnsweredFor.current = destinationKey
    setDestOwner(owner)
    // A late /me can empty a field behind this step: then Continuar goes back to it.
    // formValid still sees the old answer here, so the fields are checked directly.
    const fieldsValid = amountValid && cedulaValid && emailValid && payoutFieldsValid && nameValid
    const next = nextStepAfter('owner', owner) ?? (fieldsValid ? null : nextStepAfter(null, owner))
    setStepHistory((h) => [...h, 'owner'])
    if (next && next !== 'owner') {
      setSellStep(next)
    } else {
      setSellStep('owner')
      onRequestQuoteWith(owner)
    }
  }

  const onStepBack = () => {
    const previous = stepHistory[stepHistory.length - 1]
    if (!previous) return
    setStepHistory((h) => h.slice(0, -1))
    setSellStep(previous)
  }

  const onEditRequest = () => {
    setConsentAccepted(false)
    dispatch(offrampEditRequest())
  }

  const onRetryDeposit = () => {
    // Without the order's address there is nothing to resend: ask the server again.
    if (autoSendError === 'deposit_details_missing') {
      setAutoSendError(null)
      dispatch(checkActiveOfframpOrder())
      return
    }
    dispatchedSendOrderIdRef.current = null
    setAutoSendError(null)
    dispatch(offrampDepositRetry())
    setPrepareAttempt((n) => n + 1)
  }

  const onRefreshOrder = () => {
    if (trackedOrderId) {
      dispatch(pollOfframpOrder({ orderId: trackedOrderId }))
    }
  }

  // The Pesos transfer to the order is the money leaving the wallet. Once it
  // is out, leaving goes home: the screens before this one still hold the
  // filled-in withdrawal.
  const depositMoved =
    depositTxStatus === 'submitted' ||
    status === 'deposit-confirmed' ||
    status === 'processing' ||
    status === 'completed'

  const onCloseAndExit = () => {
    dispatch(stopOfframpPolling())
    dispatch(offrampReset())
    if (depositMoved) {
      navigateHome()
    } else {
      navigateBack()
    }
  }

  useMoneyFlowLeaving({
    sending: depositTxStatus === 'submitting',
    moved: depositMoved,
    onLeave: onCloseAndExit,
  })

  // s3-35: the outgoing transfer of the Pesos in Movimientos.
  const onViewActivity = () => {
    const hash = depositTxHash
    dispatch(stopOfframpPolling())
    dispatch(offrampReset())
    openActivity(hash)
  }

  // s3-35b: back to the form, which keeps the amount and payout of the refunded order. The
  // server check clears the old order's idempotency key, so the next submit is a new order that
  // still needs its own review and confirmation.
  const onRetryNewOrder = () => {
    dispatch(stopOfframpPolling())
    dispatch(offrampReset())
    dispatch(checkActiveOfframpOrder())
  }

  const bankOptions = useMemo(
    () => (banks ?? []).map((b) => ({ value: b.code, label: b.display_name })),
    [banks]
  )

  const accountTypeOptions = useMemo(() => {
    const supported = selectedBank?.supported_account_types ?? ['savings', 'checking']
    return supported.map((v) => ({
      value: v as BankAccountType,
      label: t(`tucopramp.accountType_${v}`),
    }))
  }, [selectedBank, t])

  const documentTypeOptions = useMemo(
    () =>
      DOCUMENT_TYPES.map((v) => ({
        value: v,
        label: t(`tucopramp.documentType.${v}`),
      })),
    [t]
  )

  const formOpen = sellEnabled && status === 'idle' && activeCheckStatus !== 'checking'
  // Retirar can open the sale past the amount step, and the level can arrive late: a blocked
  // level stops the sale at whatever step it is on, as long as no order exists yet.
  const sellBlocked = formOpen && !activeOrderId && levelBlocked
  const stepsOpen = formOpen && !sellBlocked
  const amountFits = stepsOpen && currentSellStep === 'amount'
  useStepBack(
    stepsOpen && stepHistory.length > 0
      ? onStepBack
      : status === 'quote-ready'
        ? onEditRequest
        : null
  )
  const prefillDestination =
    prefill?.payout.method === 'bre_b_key'
      ? maskBreBKey(prefill.payout.breBKey)
      : `${selectedBank?.display_name ?? ''} ****${bankAccountNumber.slice(-4)}`.trim()

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <KeyboardAwareScrollView
        // On the amount step the amount follows the content; the extra room goes above the keypad.
        // A blocked level has no amount or keypad, so its button stays at the bottom.
        style={amountFits ? styles.scrollFit : undefined}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keepEndInView={stepsOpen && currentSellStep === 'email'}
      >
        {/* Hide the outer page title when the missing-multisig block is on,
            since that block already owns the H1. Prevents the double-title
            stack. */}
        {!(
          activeCheckStatus === 'done' &&
          !!activeOrderId &&
          activeOrderMissingMultisig &&
          status === 'awaiting-deposit'
        ) && (
          <RampStepBadge
            action="withdraw"
            label={t('rampProviders.tucopramp.name')}
            step={
              sellBlocked
                ? null
                : prefill
                  ? retirarServiceStep(
                      !(status === 'idle' || status === 'quoting' || status === 'quote-ready')
                    )
                  : p2pSellStep(status, currentSellStep === 'amount')
            }
          />
        )}

        {/* Hold the whole screen behind a spinner while we ask the server if
            there is already an active order. Prevents the user from typing
            into a fresh form that will get rejected once we know the truth. */}
        {activeCheckStatus === 'checking' && status === 'idle' && (
          <View style={styles.centered}>
            <ActivityIndicator />
            <Text style={styles.helper}>{t('tucopramp.checkingActiveOrder')}</Text>
          </View>
        )}

        {orderCheckFailed && (
          <OrderCheckFailed
            onRetry={() => dispatch(checkActiveOfframpOrder())}
            testID="tucopramp-offramp-check-failed"
          />
        )}

        {stepsOpen && currentSellStep === null && !activeOrderId && (
          <View style={styles.centered} testID="tucopramp-offramp-quoting">
            <ActivityIndicator />
            <Text style={styles.helper}>{t('tucopramp.steps.quoting')}</Text>
          </View>
        )}

        {/* Server has an active AWAITING_DEPOSIT order but the local slice
            was wiped so we lack the multisig_address to broadcast. Renders
            the full order detail (amount, payout, dates, reference id) so
            the user knows what is open before they contact support. */}
        {activeCheckStatus === 'done' &&
          !!activeOrderId &&
          activeOrderMissingMultisig &&
          status === 'awaiting-deposit' &&
          activeOrderDetail && (
            <View style={styles.activeOrderRoot}>
              <Text style={styles.activeOrderTitle} testID="tucopramp-active-order-heading">
                {depositTxHash
                  ? t('tucopramp.depositSubmittedHeading')
                  : t('tucopramp.activeOrderExistsHeading')}
              </Text>
              <Text style={depositTxHash ? styles.activeOrderHint : styles.activeOrderSubtitle}>
                {depositTxHash
                  ? t('tucopramp.depositSubmittedBody')
                  : t('tucopramp.activeOrderMissingMultisigBody')}
              </Text>

              <View style={styles.activeOrderList}>
                <View style={styles.activeOrderInlineRow}>
                  <Text style={styles.activeOrderInlineLabel}>
                    {t('tucopramp.activeOrder.amountLabel')}
                  </Text>
                  <Text style={styles.activeOrderInlineValue}>
                    {t('tucopramp.amountPesos', {
                      amount: formatCop(activeOrderDetail.gross_amount_cop),
                    })}
                  </Text>
                </View>
                <View style={styles.activeOrderRowDivider} />
                <View style={styles.activeOrderInlineRow}>
                  <Text style={styles.activeOrderInlineLabel}>
                    {t('tucopramp.activeOrder.netReceiveLabel')}
                  </Text>
                  <Text style={styles.activeOrderInlineValue}>
                    {t('tucopramp.amountPesos', {
                      amount: formatCop(activeOrderDetail.net_amount_to_user_cop),
                    })}
                  </Text>
                </View>
                <View style={styles.activeOrderRowDivider} />

                <View style={styles.activeOrderStackedBlock}>
                  <Text style={styles.activeOrderInlineLabel}>
                    {t('tucopramp.activeOrder.destinationSection')}
                  </Text>
                  <Text style={styles.activeOrderStackedValue}>
                    {activeOrderDetail.payout?.method === 'bre_b_key'
                      ? t('tucopramp.activeOrder.payoutBreB', {
                          key: activeOrderDetail.payout.bre_b_key ?? '',
                        })
                      : t('tucopramp.activeOrder.payoutBankAccount', {
                          bank:
                            banks?.find((b) => b.code === activeOrderDetail.payout?.bank_code)
                              ?.display_name ??
                            activeOrderDetail.payout?.bank_code ??
                            '',
                          last4: activeOrderDetail.payout?.bank_account_number_last_4 ?? '',
                        })}
                  </Text>
                </View>
                <View style={styles.activeOrderRowDivider} />

                <View style={styles.activeOrderInlineRow}>
                  <Text style={styles.activeOrderInlineLabel}>
                    {t('tucopramp.activeOrder.createdLabel')}
                  </Text>
                  <Text style={styles.activeOrderInlineValue}>
                    {getDatetimeDisplayString(
                      new Date(activeOrderDetail.created_at).getTime(),
                      i18n
                    )}
                  </Text>
                </View>
                <View style={styles.activeOrderRowDivider} />
                <View style={styles.activeOrderInlineRow}>
                  <Text style={styles.activeOrderInlineLabel}>
                    {t('tucopramp.activeOrder.expiresLabel')}
                  </Text>
                  <Text style={styles.activeOrderInlineValue}>
                    {getDatetimeDisplayString(
                      new Date(activeOrderDetail.expires_at).getTime(),
                      i18n
                    )}
                  </Text>
                </View>
                <View style={styles.activeOrderRowDivider} />

                <View style={styles.activeOrderStackedBlock}>
                  <Text style={styles.activeOrderInlineLabel}>
                    {t('tucopramp.activeOrder.referenceSection')}
                  </Text>
                  <Text
                    style={styles.activeOrderReferenceValue}
                    selectable
                    testID="tucopramp-active-order-reference-id"
                  >
                    {activeOrderDetail.id}
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      Clipboard.setString(activeOrderDetail.id)
                      setActiveReferenceCopied(true)
                      setTimeout(() => setActiveReferenceCopied(false), 2000)
                    }}
                    testID="tucopramp-active-order-reference-copy"
                  >
                    <Text style={styles.activeOrderCopyLink}>
                      {activeReferenceCopied
                        ? t('tucopramp.activeOrder.referenceCopied')
                        : t('tucopramp.activeOrder.referenceCopy')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.activeOrderFooter}>
                {/* Cancel is the primary action here: the slice comment says
                    "user must cancel + retry" for this stuck state (server has
                    an AWAITING_DEPOSIT order but wallet lost the multisig, so
                    the deposit tx cannot be broadcast). Backing out only
                    without cancelling leaves the daily cap locked for 24h.
                    Never when a deposit tx exists: the pesos are on the way. */}
                {!depositTxHash && (
                  <Button
                    text={t('tucopramp.cancelOrderButton')}
                    onPress={() => setCancelConfirmVisible(true)}
                    size={BtnSizes.FULL}
                    type={BtnTypes.PRIMARY}
                    testID="tucopramp-offramp-active-cancel"
                  />
                )}
                {!depositTxHash && (
                  <>
                    <Text
                      style={styles.activeOrderCancelLine}
                      testID="tucopramp-active-order-cancel-hint"
                    >
                      {t('tucopramp.activeOrder.cancelFreesLimit')}
                    </Text>
                    <Touchable
                      onPress={() => setCancelInfoVisible(true)}
                      accessibilityRole="button"
                      accessibilityLabel={t('tucopramp.activeOrder.whenCancel')}
                      style={styles.activeOrderCancelLinkContainer}
                      testID="tucopramp-active-order-when-cancel"
                    >
                      <View style={styles.activeOrderCancelLinkRow}>
                        <Help size={16} color={Colors.primary} />
                        <Text style={styles.activeOrderCancelLink}>
                          {t('tucopramp.activeOrder.whenCancel')}
                        </Text>
                      </View>
                    </Touchable>
                    <InfoBottomSheet
                      isVisible={cancelInfoVisible}
                      onDismiss={() => setCancelInfoVisible(false)}
                      title={t('tucopramp.activeOrder.whenCancel')}
                      body={t('tucopramp.activeOrder.whenCancelBody')}
                      testID="tucopramp-active-order-when-cancel-sheet"
                    />
                  </>
                )}
                <Button
                  text={t('tucopramp.backCta')}
                  onPress={onCloseAndExit}
                  size={BtnSizes.FULL}
                  type={BtnTypes.SECONDARY}
                  style={styles.cancelOrderButton}
                  testID="tucopramp-offramp-active-back"
                />
              </View>
            </View>
          )}

        {sellBlocked && (
          <View testID="tucopramp-offramp-step-blocked">
            <InLineNotification
              variant={NotificationVariant.Warning}
              description={t('clientLimits.blocked')}
              style={styles.amountAlert}
              testID="tucopramp-offramp-level-blocked"
            />
          </View>
        )}

        {stepsOpen && currentSellStep === 'amount' && (
          <View testID="tucopramp-offramp-step-amount">
            <Text style={styles.stepTitle}>{t('tucopramp.steps.sellAmountTitle')}</Text>

            {/* The level link only shows when the amount is over a limit, not on the normal form. */}
            {(amountNum > limits.max_order_cop ||
              (!!clientLimits &&
                (amountNum > levelBounds.max ||
                  (levelBounds.remaining !== null && amountNum > levelBounds.remaining)))) && (
              <Text
                style={styles.consentLink}
                onPress={() => navigate(Screens.RampLevelScreen)}
                accessibilityRole="link"
                testID="tucopramp-offramp-level-link"
              >
                {t('rampCommon.limits.viewLevel')}
              </Text>
            )}
          </View>
        )}

        {stepsOpen && currentSellStep === 'details' && (
          <View testID="tucopramp-offramp-step-details">
            <Text style={styles.label}>{t('tucopramp.payoutMethodLabel')}</Text>
            {breBKeyPayoutEnabled ? (
              <View style={styles.segmentRow}>
                <Button
                  text={t('tucopramp.payoutMethod_bank_account')}
                  onPress={() => setPayoutMethod('bank_account')}
                  type={payoutMethod === 'bank_account' ? BtnTypes.PRIMARY : BtnTypes.SECONDARY}
                  size={BtnSizes.SMALL}
                  disabled={status !== 'idle'}
                  testID="tucopramp-offramp-payout-bank"
                />
                <View style={styles.segmentSpacer} />
                <Button
                  text={t('tucopramp.payoutMethod_bre_b_key')}
                  onPress={() => setPayoutMethod('bre_b_key')}
                  type={payoutMethod === 'bre_b_key' ? BtnTypes.PRIMARY : BtnTypes.SECONDARY}
                  size={BtnSizes.SMALL}
                  disabled={status !== 'idle'}
                  testID="tucopramp-offramp-payout-breb"
                />
              </View>
            ) : (
              <Text style={styles.helper} testID="tucopramp-offramp-payout-bank-only">
                {t('tucopramp.payoutBankOnlyNotice')}
              </Text>
            )}
            <Text style={styles.helper}>
              {payoutMethod === 'bre_b_key'
                ? t('tucopramp.payoutEta_bre_b_key')
                : t('tucopramp.payoutEta_bank_account')}
            </Text>

            {payoutMethod === 'bank_account' && (
              <View>
                <Text style={styles.label}>{t('tucopramp.bankLabel')}</Text>
                {bankOptions.length > 0 ? (
                  <TouchableOpacity
                    style={styles.pickerTouchable}
                    onPress={() => setOpenPicker('bank')}
                    testID="tucopramp-offramp-bank"
                    accessibilityRole="button"
                    disabled={status !== 'idle'}
                    accessibilityState={{ disabled: status !== 'idle' }}
                  >
                    <Text style={styles.pickerValue}>
                      {selectedBank?.display_name ?? t('tucopramp.bankPickerDefault')}
                    </Text>
                    <DownArrowIcon color={Colors.accent} strokeWidth={2} />
                  </TouchableOpacity>
                ) : (
                  <Text style={styles.helper}>{t('tucopramp.bankListLoading')}</Text>
                )}

                <Text style={styles.label}>{t('tucopramp.accountTypeLabel')}</Text>
                <TouchableOpacity
                  style={styles.pickerTouchable}
                  onPress={() => setOpenPicker('accountType')}
                  testID="tucopramp-offramp-account-type"
                  accessibilityRole="button"
                  disabled={status !== 'idle'}
                  accessibilityState={{ disabled: status !== 'idle' }}
                >
                  <Text style={styles.pickerValue}>
                    {t(`tucopramp.accountType_${bankAccountType}`)}
                  </Text>
                  <DownArrowIcon color={Colors.accent} strokeWidth={2} />
                </TouchableOpacity>

                <Text style={styles.label}>{t('tucopramp.accountNumberLabel')}</Text>
                <TextInput
                  style={styles.input}
                  placeholder={t('tucopramp.accountNumberPlaceholder') ?? ''}
                  keyboardType="numeric"
                  value={bankAccountNumber}
                  onChangeText={(v) =>
                    setBankAccountNumber(sanitizeDigits(v, MAX_ACCOUNT_NUMBER_LENGTH))
                  }
                  maxLength={MAX_ACCOUNT_NUMBER_LENGTH}
                  onFocus={pinStep}
                  testID="tucopramp-offramp-account-number"
                />
                {bankAccountNumber.length > 0 && !isValidBankAccountNumber(bankAccountNumber) && (
                  <Text style={styles.helperError}>{t('tucopramp.accountNumberInvalid')}</Text>
                )}
              </View>
            )}

            {breBKeyPayoutEnabled && payoutMethod === 'bre_b_key' && (
              <View>
                <Text style={styles.label}>{t('tucopramp.breBKeyLabel')}</Text>
                <TextInput
                  style={styles.input}
                  placeholder={t('tucopramp.breBKeyPlaceholder') ?? ''}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={breBKey}
                  onChangeText={(v) => setBreBKey(v.slice(0, MAX_BREB_KEY_LENGTH))}
                  maxLength={MAX_BREB_KEY_LENGTH}
                  onFocus={pinStep}
                  testID="tucopramp-offramp-brebkey"
                />
                <Text style={styles.helper}>{t('tucopramp.breBKeyHelp')}</Text>
                {breBKey.trim().length > 0 && !isValidBreBKey(breBKey) && (
                  <Text style={styles.helperError}>{t('tucopramp.breBKeyInvalid')}</Text>
                )}
              </View>
            )}
          </View>
        )}

        {stepsOpen &&
          !!prefill &&
          currentSellStep !== 'amount' &&
          currentSellStep !== 'details' &&
          currentSellStep !== null && (
            <View style={styles.prefillSummary} testID="tucopramp-offramp-prefill-summary">
              <Text style={styles.prefillSummaryText}>
                {t('tucopramp.steps.sellSummary', {
                  amount: t('tucopramp.amountPesos', { amount: formatCop(amountNum) }),
                  destination: prefillDestination,
                })}
              </Text>
              <Text
                style={styles.consentLink}
                onPress={navigateBack}
                accessibilityRole="link"
                testID="tucopramp-offramp-prefill-change"
              >
                {t('tucopramp.steps.change')}
              </Text>
            </View>
          )}

        {stepsOpen && currentSellStep === 'owner' && (
          <OwnerChoiceStep
            direction="sell"
            testID="tucopramp-offramp-step-owner"
            onChoose={onOwnerChosen}
          />
        )}

        {stepsOpen && currentSellStep === 'holder' && (
          <HolderStep
            direction="sell"
            part="who"
            holder={destHolder}
            onChange={(h) => {
              pinStep()
              setDestHolder(h)
            }}
            client={{ documentType, documentNumber: cedula }}
            testID="tucopramp-offramp-step-holder"
          />
        )}

        {stepsOpen && currentSellStep === 'holderReason' && (
          <HolderStep
            direction="sell"
            part="why"
            holder={destHolder}
            onChange={(h) => {
              pinStep()
              setDestHolder(h)
            }}
            client={{ documentType, documentNumber: cedula }}
            testID="tucopramp-offramp-step-holder-reason"
          />
        )}

        {stepsOpen && currentSellStep === 'name' && (
          <View testID="tucopramp-offramp-step-name">
            {sharedWallet && (
              <InLineNotification
                variant={NotificationVariant.Info}
                description={t('tucopramp.sharedWallet.offrampBody')}
                style={styles.amountAlert}
                testID="tucopramp-offramp-shared-wallet"
              />
            )}
            <Text style={styles.stepTitle}>{t('tucopramp.steps.sellNameTitle')}</Text>
            <Text style={styles.helper}>{t('tucopramp.steps.nameHelp')}</Text>
            <TextInput
              style={styles.input}
              placeholder={t('tucopramp.steps.namePlaceholder') ?? ''}
              autoCapitalize="words"
              autoCorrect={false}
              value={fullName}
              onFocus={pinStep}
              onChangeText={(v) => {
                pinStep()
                setFullName(toTitleCase(sanitizeFullName(v)))
              }}
              maxLength={MAX_FULL_NAME_LENGTH}
              testID="tucopramp-offramp-fullname"
            />
            {fullName.trim().length > 0 && !nameValid && (
              <Text style={styles.helperError} testID="tucopramp-offramp-fullname-incomplete">
                {t('tucopramp.steps.nameIncomplete')}
              </Text>
            )}
          </View>
        )}

        {stepsOpen && currentSellStep === 'document' && (
          <View testID="tucopramp-offramp-step-document">
            <Text style={styles.stepTitle}>{t('tucopramp.steps.sellDocumentTitle')}</Text>
            <Text style={styles.label}>{t('tucopramp.documentTypeLabel')}</Text>
            <TouchableOpacity
              style={styles.pickerTouchable}
              onPress={() => {
                pinStep()
                setOpenPicker('docType')
              }}
              testID="tucopramp-offramp-doc-type-picker"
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
              onFocus={pinStep}
              onChangeText={(v) => {
                pinStep()
                setCedula(sanitizeDocument(documentType, v))
              }}
              maxLength={MAX_DOCUMENT_LENGTH}
              testID="tucopramp-offramp-cedula"
            />
            {cedula.length > 0 && !cedulaValid && (
              <Text style={styles.helperError}>
                {t(`tucopramp.documentInvalid.${documentType}`)}
              </Text>
            )}
            {!sharedWallet && !!userProfile?.cedula_last_4 && (
              <Text
                style={styles.consentLink}
                onPress={() => navigate(Screens.TuCOPRampUpdateCedulaScreen)}
                accessibilityRole="link"
                testID="tucopramp-offramp-update-document"
              >
                {t('tucopramp.updateDocumentLink')}
              </Text>
            )}
          </View>
        )}

        {stepsOpen && currentSellStep === 'email' && (
          <View testID="tucopramp-offramp-step-email">
            <Text style={styles.stepTitle}>
              {t(
                rampHasEmail
                  ? 'tucopramp.steps.emailConfirmTitle'
                  : 'tucopramp.steps.sellEmailTitle'
              )}
            </Text>
            <Text style={styles.helper}>
              {t(
                rampHasEmail ? 'tucopramp.steps.emailConfirmHelper' : 'tucopramp.steps.emailHelper'
              )}
            </Text>
            <TextInput
              style={[styles.input, emailLeft && !emailEmpty && !emailValid && styles.inputError]}
              placeholder={t('tucopramp.steps.emailPlaceholder') ?? ''}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              // Grows to a second line instead of cutting a long address.
              multiline
              scrollEnabled={false}
              blurOnSubmit
              returnKeyType="done"
              value={email}
              onFocus={pinStep}
              onBlur={() => setEmailLeft(true)}
              onChangeText={(v) => {
                pinStep()
                setEmail(v.replace(/\s*\n\s*/g, ''))
              }}
              testID="tucopramp-offramp-email"
            />
            {emailLeft && !emailEmpty && !emailValid && (
              <Text style={styles.helperError} testID="tucopramp-offramp-email-invalid">
                {t('tucopramp.steps.emailInvalid')}
              </Text>
            )}
          </View>
        )}

        {status === 'quoting' && (
          <View style={styles.centered} testID="tucopramp-offramp-quoting">
            <ActivityIndicator />
            <Text style={styles.helper}>{t('tucopramp.steps.quoting')}</Text>
          </View>
        )}

        {status === 'quote-ready' && quote && (
          <View style={smallScreen ? undefined : styles.confirmView}>
            <Text style={styles.reviewTitle}>{t('rampWithdraw.review.title')}</Text>
            <Text style={styles.confirmSubtitle}>{t('rampWithdraw.review.subtitle')}</Text>
            <IdentityLimitNotice group="p2p" style={styles.identityNotice} />

            {(() => {
              const feeSplit = p2pFeeSplit(quote)
              const pesos = (value: number) =>
                t('tucopramp.amountPesos', { amount: formatCop(value) })
              return (
                <ReviewCard testID="tucopramp-offramp-review">
                  <ReviewRow label={t('rampWithdraw.youWithdraw')} value={pesos(amountNum)} />
                  {destOwner === null ? null : destOwner === 'third_party' ? (
                    <ReviewRow
                      label={t('tucopramp.accountOwner.review.thirdPartyLabel')}
                      value={normalizeFullName(destHolder.fullName)}
                      testID="tucopramp-offramp-review-owner"
                    />
                  ) : (
                    <ReviewRow
                      label={t('tucopramp.accountOwner.review.ownLabel')}
                      value={t('tucopramp.accountOwner.review.ownValue')}
                      testID="tucopramp-offramp-review-owner"
                    />
                  )}
                  <ReviewRow
                    label={t('rampWithdraw.arrivesAt')}
                    value={
                      payoutMethod === 'bre_b_key'
                        ? maskBreBKey(breBKey)
                        : t('rampWithdraw.accountLast4', { last4: bankAccountNumber.slice(-4) })
                    }
                    testID="tucopramp-offramp-review-destination"
                  />
                  {/* The product has no fee today: the row only shows if the server quotes one. */}
                  {quote.fee_amount_cop > 0 && (
                    <ReviewRow
                      label={t('rampCommon.fee')}
                      value={t('rampCommon.feeForYou', { amount: pesos(feeSplit.user) })}
                      sub={
                        feeSplit.tucop > 0
                          ? t('rampCommon.feeTucopPays', { amount: pesos(feeSplit.tucop) })
                          : undefined
                      }
                      testID="tucopramp-offramp-review-fee"
                    />
                  )}
                  {/* Always shown once the fee is known: in Pesos when it can be, else only
                      where it is paid from, never a token name. */}
                  {!!maxFeeAmount && !!feeTokenInfo && (
                    <ReviewRow
                      label={t('rampCommon.networkFee')}
                      onInfo={() => setNetworkFeeInfoOpen(true)}
                      infoLabel={t('rampCommon.networkFeeInfoA11y')}
                      value={
                        networkFeeShownCop !== null
                          ? `\u2248 ${pesos(networkFeeShownCop)}`
                          : t('rampCommon.networkFeeOtherBalance')
                      }
                      sub={
                        networkFeeCop !== null
                          ? t('rampWithdraw.review.feeApart')
                          : networkFeeShownCop !== null
                            ? t('rampCommon.networkFeeOtherBalance')
                            : undefined
                      }
                      testID="tucopramp-offramp-review-network-fee"
                    />
                  )}
                  {/* Under 740 pt the total sits in the fixed footer instead, so it is never
                      scrolled away. */}
                  {!smallScreen && (
                    <>
                      <ReviewDivider />
                      <ReviewRow
                        label={t('rampCommon.youReceive')}
                        value={pesos(quote.net_amount_to_user_cop)}
                        emphasis
                        testID="tucopramp-offramp-review-receive"
                      />
                    </>
                  )}
                  {quote.fee_amount_cop === 0 && !!quote.display_text?.trim() && (
                    <Text style={styles.noFeeNote} testID="tucopramp-offramp-no-fee">
                      {quote.display_text.trim()}
                    </Text>
                  )}
                </ReviewCard>
              )
            })()}

            {destOwner === null && (
              // The screen came back with a quote but without the answer (it was not kept).
              <OwnerChoiceStep
                direction="sell"
                testID="tucopramp-offramp-review-owner-choice"
                onChoose={(owner) => {
                  ownerAnsweredFor.current = destinationKey
                  setDestOwner(owner)
                  if (owner === 'third_party') {
                    onEditRequest()
                    setSellStep('holder')
                  }
                }}
              />
            )}

            {!!quoteBalanceIssue && (
              <InLineNotification
                variant={NotificationVariant.Error}
                description={t(BALANCE_ISSUE_COPY[quoteBalanceIssue], {
                  balance: copBalanceLabel(copmBalance?.toNumber() ?? 0),
                })}
                style={styles.amountAlert}
                testID="tucopramp-offramp-quote-balance-error"
              />
            )}

            {!quoteBalanceIssue && (
              <>
                {quoteExpired ? (
                  <InLineNotification
                    variant={NotificationVariant.Warning}
                    title={t('rampWithdraw.review.expiredTitle')}
                    description={t('rampWithdraw.review.expiredBody')}
                    style={styles.amountAlert}
                    testID="tucopramp-offramp-quote-expired"
                  />
                ) : (
                  quoteSecondsLeft !== null && (
                    <Text style={styles.helper} testID="tucopramp-offramp-quote-countdown">
                      {t('bridgeRampPay.review.expiresIn', {
                        time: formatSecondsLeft(quoteSecondsLeft),
                      })}
                    </Text>
                  )
                )}
              </>
            )}
          </View>
        )}

        {status === 'creating-order' && (
          <View style={styles.centered}>
            <ActivityIndicator />
            <Text style={styles.helper}>{t('tucopramp.creatingOrder')}</Text>
          </View>
        )}

        {showOrderProgress && (
          <View>
            {status === 'awaiting-deposit' &&
            (depositFailed || autoSendError === 'chain_mismatch') ? (
              // s3-33b: the Pesos never left the wallet.
              <StateCard
                compact={smallScreen}
                variant="error"
                title={t('rampWithdraw.sendFailed.titlePesos')}
                subtitle={t('rampCommon.moneyNotMoved')}
                testID="tucopramp-offramp-status-heading"
              />
            ) : status === 'awaiting-deposit' &&
              !depositTxHash &&
              depositTxStatus !== 'submitted' ? (
              // s3-33: preparing or signing the transfer of the Pesos.
              <StateCard
                compact={smallScreen}
                variant="loading"
                title={t('rampWithdraw.sending.title', { amount: pesosLabel(progressAmountCopm) })}
                subtitle={t('rampWithdraw.sending.body')}
                testID="tucopramp-offramp-status-heading"
              />
            ) : (
              // s3-34: the Pesos were sent; the timeline follows the order.
              <View>
                <Text style={styles.statusHeading} testID="tucopramp-offramp-status-heading">
                  {t('rampWithdraw.progress.title')}
                </Text>
                <Text style={styles.leaveHint} testID="tucopramp-offramp-status-body">
                  {t('rampWithdraw.progress.body')}
                </Text>
                {errorCode === 'deposit_in_flight' && (
                  <InLineNotification
                    variant={NotificationVariant.Info}
                    description={t('tucopramp.errors.deposit_in_flight')}
                    style={styles.amountAlert}
                    testID="tucopramp-offramp-cancel-in-flight"
                  />
                )}
                <StatusTimeline
                  steps={offrampTimeline({
                    t,
                    status,
                    amount: pesosLabel(progressAmountCopm),
                    receive: progressNetCop !== null ? pesosLabel(progressNetCop) : null,
                    payingTitle: progressPayingTitle,
                  })}
                  testID="tucopramp-offramp-timeline"
                />
                <Button
                  text={t('tucopramp.pollTimeout.refreshCta')}
                  onPress={onRefreshOrder}
                  type={BtnTypes.TERTIARY}
                  size={BtnSizes.FULL}
                  style={styles.cancelOrderButton}
                  testID="tucopramp-offramp-progress-refresh"
                />
              </View>
            )}
            {!!depositTxHash && (
              <TechDetail txHash={depositTxHash} testID="tucopramp-offramp-deposit-tx-hash" />
            )}
            {status === 'awaiting-deposit' && autoSendError === 'chain_mismatch' && (
              <InLineNotification
                variant={NotificationVariant.Error}
                description={t('tucopramp.autoSendError')}
                style={styles.amountAlert}
                testID="tucopramp-offramp-auto-send-error"
              />
            )}
            {status === 'awaiting-deposit' && depositFailed && !!depositErrorText && (
              <InLineNotification
                variant={NotificationVariant.Error}
                description={depositErrorText}
                style={styles.amountAlert}
                testID="tucopramp-offramp-deposit-tx-error"
              />
            )}
            {status === 'awaiting-deposit' && depositFailed && (
              <Button
                text={t('tucopramp.retryDepositCta')}
                onPress={onRetryDeposit}
                type={BtnTypes.PRIMARY}
                size={BtnSizes.FULL}
                style={styles.cancelOrderButton}
                testID="tucopramp-offramp-retry-deposit"
              />
            )}
            {/* Cancel escape hatch: only while no deposit is on its way (never
                sent, or failed). Once a tx is broadcast the server may confirm
                any second; hiding the button avoids users racing their own
                money into a 409. A transfer in the sent-tx log for this order
                counts as broadcast even when the send reported an error. Always
                the secondary action. */}
            {status === 'awaiting-deposit' &&
              !depositInSentLog &&
              (depositFailed || (depositTxStatus === 'idle' && !depositTxHash)) && (
                <Button
                  text={t('tucopramp.cancelOrderButton')}
                  onPress={() => setCancelConfirmVisible(true)}
                  type={BtnTypes.SECONDARY}
                  size={BtnSizes.FULL}
                  style={styles.cancelOrderButton}
                  testID="tucopramp-offramp-cancel-order-button"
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

        {(status === 'completed' ||
          status === 'cancelled' ||
          status === 'expired' ||
          status === 'refunded' ||
          status === 'refund-owed') && (
          <View style={styles.centered}>
            {status === 'completed' ? (
              // s3-35
              <StateCard
                compact={smallScreen}
                variant="success"
                title={t('rampWithdraw.done.title', { amount: pesosLabel(progressGrossCop) })}
                subtitle={progressDoneBody ?? undefined}
                testID="tucopramp-offramp-terminal"
              />
            ) : status === 'refunded' || status === 'refund-owed' ? (
              // s3-35b
              <StateCard
                compact={smallScreen}
                variant="error"
                title={
                  status === 'refunded'
                    ? t('rampWithdraw.failed.title')
                    : t('rampWithdraw.failed.refundingTitle', {
                        amount: pesosLabel(progressAmountCopm),
                      })
                }
                subtitle={
                  status === 'refunded'
                    ? t('rampWithdraw.failed.bodyPesos', { amount: pesosLabel(progressAmountCopm) })
                    : t('tucopramp.refundOwedBody')
                }
                testID="tucopramp-offramp-terminal"
              />
            ) : (
              <StateCard
                compact={smallScreen}
                variant="info"
                title={status === 'expired' ? t('tucopramp.expired') : t('tucopramp.cancelled')}
                subtitle={
                  status === 'expired' ? t('tucopramp.expiredBody') : t('tucopramp.cancelledBody')
                }
                testID="tucopramp-offramp-terminal"
              />
            )}

            {status === 'completed' && !!trackedOrderId && (
              <View style={styles.proofBlock}>
                <Text style={styles.proofTitle}>{t('tucopramp.offramp.completed.proofTitle')}</Text>
                <TouchableOpacity
                  onPress={() => setProofOpen(true)}
                  accessibilityRole="button"
                  testID="tucopramp-offramp-proof-open"
                >
                  <Text style={styles.txHashLink}>
                    {t('tucopramp.offramp.completed.viewProof')}
                  </Text>
                </TouchableOpacity>
                <ProofViewer
                  orderId={trackedOrderId}
                  kind="operator_outgoing"
                  visible={proofOpen}
                  onClose={() => setProofOpen(false)}
                />
              </View>
            )}

            {(status === 'refunded' || status === 'refund-owed') && !!trackedOrderId && (
              <View style={styles.orderIdBlock}>
                <Text style={styles.txHashLabel}>{t('rampCommon.orderId')}</Text>
                <Text style={styles.orderIdValue} selectable testID="tucopramp-offramp-order-id">
                  {trackedOrderId}
                </Text>
              </View>
            )}

            {status === 'refunded' && sellEnabled && (
              <Button
                text={t('common.retry')}
                onPress={onRetryNewOrder}
                size={BtnSizes.FULL}
                type={BtnTypes.PRIMARY}
                style={styles.terminalCta}
                testID="tucopramp-offramp-retry"
              />
            )}
            <Button
              text={t('tucopramp.closeCta')}
              onPress={onCloseAndExit}
              size={BtnSizes.FULL}
              type={status === 'refunded' && sellEnabled ? BtnTypes.SECONDARY : BtnTypes.PRIMARY}
              style={styles.terminalCta}
              testID="tucopramp-offramp-close"
            />
            {status === 'completed' && (
              <Button
                text={t('rampCommon.viewActivity')}
                onPress={onViewActivity}
                size={BtnSizes.FULL}
                type={BtnTypes.SECONDARY}
                style={styles.terminalCta}
                testID="tucopramp-offramp-view-activity"
              />
            )}
            {(status === 'refunded' || status === 'refund-owed') && (
              <Button
                text={t('help')}
                onPress={() => openRampHelp(t, trackedOrderId)}
                size={BtnSizes.FULL}
                type={BtnTypes.TERTIARY}
                style={styles.terminalCta}
                testID="tucopramp-offramp-help"
              />
            )}
          </View>
        )}

        {status === 'poll-timeout' && (
          <View style={styles.centered}>
            <Text style={styles.statusHeading}>{t('tucopramp.pollTimeout.heading')}</Text>
            <Text style={styles.terminalBody} testID="tucopramp-offramp-poll-timeout-body">
              {t('tucopramp.pollTimeout.body')}
            </Text>
            <Button
              text={t('tucopramp.pollTimeout.refreshCta')}
              onPress={onRefreshOrder}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              testID="tucopramp-offramp-poll-refresh"
            />
            <Button
              text={t('tucopramp.closeCta')}
              onPress={onCloseAndExit}
              size={BtnSizes.FULL}
              type={BtnTypes.SECONDARY}
              style={styles.cancelOrderButton}
              testID="tucopramp-offramp-poll-close"
            />
          </View>
        )}

        {status === 'error' && (
          <View style={styles.centered}>
            <Text style={styles.errorHeading} testID="tucopramp-offramp-error-heading">
              {t(
                isPersonLimitCode(errorCode)
                  ? 'tucopramp.personLimitHeading'
                  : 'tucopramp.errorHeading'
              )}
            </Text>
            <Text style={styles.body} testID="tucopramp-offramp-error-body">
              {clientLimitCopyForCode(t, errorCode, 'p2p_offramp') ??
                t(errorMessageKey(errorCode), { defaultValue: t('tucopramp.errors.unknown') })}
            </Text>
            {errorCode === 'amount_limit_exceeded' && (
              <Text style={styles.terminalBody} testID="tucopramp-offramp-error-limits">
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
              retryButtonTestId="tucopramp-offramp-retry"
            />
            {isPersonLimitCode(errorCode) && (
              <Button
                text={t('tucopramp.closeCta')}
                onPress={onCloseAndExit}
                size={BtnSizes.FULL}
                type={BtnTypes.SECONDARY}
                style={styles.cancelOrderButton}
                testID="tucopramp-offramp-person-limit-close"
              />
            )}
          </View>
        )}
      </KeyboardAwareScrollView>
      {stepsOpen && currentSellStep === 'details' && (
        <StickyCtaBottom>
          <Button
            text={t('continue')}
            onPress={onStepContinue}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            disabled={!payoutFieldsValid}
            testID="tucopramp-offramp-details-continue"
          />
        </StickyCtaBottom>
      )}
      {stepsOpen && currentSellStep === 'name' && (
        <StickyCtaBottom>
          <Button
            text={t('continue')}
            onPress={onStepContinue}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            disabled={!nameValid}
            testID="tucopramp-offramp-name-continue"
          />
        </StickyCtaBottom>
      )}
      {stepsOpen && currentSellStep === 'document' && (
        <StickyCtaBottom>
          <Button
            text={t('continue')}
            onPress={onStepContinue}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            disabled={!cedulaValid}
            testID="tucopramp-offramp-document-continue"
          />
        </StickyCtaBottom>
      )}
      {stepsOpen && currentSellStep === 'email' && (
        <StickyCtaBottom>
          <Button
            text={t('tucopramp.steps.seeQuoteCta')}
            onPress={onStepContinue}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            disabled={!emailValid}
            testID="tucopramp-offramp-get-quote"
          />
        </StickyCtaBottom>
      )}
      {sellBlocked && (
        <StickyCtaBottom>
          {/* Nothing to type at a blocked level: the way out is support. */}
          <Button
            text={t('contactSupport')}
            onPress={() => navigate(Screens.SupportContact)}
            size={BtnSizes.FULL}
            type={BtnTypes.PRIMARY}
            testID="tucopramp-offramp-blocked-support"
          />
        </StickyCtaBottom>
      )}
      {amountFits && (
        <View style={styles.amountFooter} testID="tucopramp-offramp-amount-footer">
          {/* Its own height, so the keypad never sits on the amount or a two-line error. */}
          <View style={styles.amountArea}>
            <TextInput
              style={styles.amountBig}
              placeholder="COP$0"
              placeholderTextColor={Colors.gray3}
              keyboardType="number-pad"
              value={amount ? `COP$${formatAmountDigits(amount)}` : ''}
              onChangeText={(v) => {
                pinStep()
                setAmount(readPesosAmount(v, amount))
              }}
              // The app keypad in the footer types the amount, as in the other amount steps.
              showSoftInputOnFocus={false}
              testID="tucopramp-offramp-amount"
            />
            {/* Limits show only once the amount leaves them (design rule). */}
            {amountNum === 0 ? null : amountNum < limits.min_order_cop ? (
              <Text style={styles.amountError} testID="tucopramp-offramp-amount-below-min">
                {t('tucopramp.amountBelowMin', {
                  min: formatCop(limits.min_order_cop),
                })}
              </Text>
            ) : amountNum > limits.max_order_cop ? (
              <Text style={styles.amountError} testID="tucopramp-offramp-amount-above-max">
                {t('tucopramp.amountAboveMax', {
                  max: formatCop(limits.max_order_cop),
                })}
              </Text>
            ) : amountAboveBalance && copmBalance ? (
              <Text style={styles.amountError} testID="tucopramp-offramp-amount-above-balance">
                {t('tucopramp.balanceErrors.insufficientBalance', {
                  balance: copBalanceLabel(copmBalance.toNumber()),
                })}
              </Text>
            ) : null}
          </View>
          <NumberKeypad
            testID="tucopramp-offramp-keypad"
            compact={smallScreen}
            onDigitPress={(digit) => {
              pinStep()
              setAmount(sanitizeAmountDigits(`${amount}${digit}`))
            }}
            onBackspacePress={() => {
              pinStep()
              setAmount(amount.slice(0, -1))
            }}
            onBackspaceLongPress={() => {
              pinStep()
              setAmount('')
            }}
          />
          <StickyCtaBottom>
            <Button
              text={t('continue')}
              onPress={onStepContinue}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              disabled={!amountValid}
              testID="tucopramp-offramp-amount-continue"
            />
          </StickyCtaBottom>
        </View>
      )}
      {stepsOpen && (currentSellStep === 'holder' || currentSellStep === 'holderReason') && (
        <HolderFooter
          part={currentSellStep === 'holder' ? 'who' : 'why'}
          holder={destHolder}
          client={{ documentType, documentNumber: cedula }}
          onContinue={onStepContinue}
          testID={
            currentSellStep === 'holder'
              ? 'tucopramp-offramp-step-holder'
              : 'tucopramp-offramp-step-holder-reason'
          }
        />
      )}
      {status === 'quote-ready' && quote && (
        <StickyCtaBottom testID="tucopramp-offramp-review-footer">
          {smallScreen && (
            <ReviewRow
              label={t('rampCommon.youReceive')}
              value={t('tucopramp.amountPesos', {
                amount: formatCop(quote.net_amount_to_user_cop),
              })}
              emphasis
              testID="tucopramp-offramp-footer-receive"
            />
          )}
          {!quoteBalanceIssue && (
            <>
              {!quoteExpired && (
                <TouchableOpacity
                  style={styles.consentRow}
                  onPress={() => setConsentAccepted((v) => !v)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: consentAccepted }}
                  testID="tucopramp-offramp-consent"
                >
                  <View
                    style={[
                      styles.consentCheckbox,
                      consentAccepted && styles.consentCheckboxChecked,
                    ]}
                  >
                    {consentAccepted && <Text style={styles.consentCheckmark}>✓</Text>}
                  </View>
                  <Text style={[styles.consentTextBlock, styles.consentLabel]}>
                    {t('tucopramp.consent.label')}{' '}
                    <Text
                      style={styles.consentLink}
                      onPress={() =>
                        Linking.openURL(TUCOPRAMP_TERMS_URL).catch(() => {
                          Logger.warn('tucopramp/terms-link', 'Failed to open the terms URL')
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
                  testID="tucopramp-offramp-requote"
                  style={styles.confirmCta}
                />
              ) : (
                <Button
                  text={t('rampWithdraw.review.cta', {
                    amount: t('tucopramp.amountPesos', { amount: formatCop(amountNum) }),
                  })}
                  onPress={onSubmitOrder}
                  size={BtnSizes.FULL}
                  type={BtnTypes.PRIMARY}
                  disabled={!consentAccepted || !!quoteBalanceIssue || !destOwner || orderLocked}
                  testID="tucopramp-offramp-confirm"
                  style={styles.confirmCta}
                />
              )}
            </>
          )}
          {smallScreen && !quoteBalanceIssue ? (
            <TextButton
              onPress={onEditRequest}
              style={styles.editLink}
              containerStyle={styles.editLinkContainer}
              hitSlop={EDIT_LINK_HIT_SLOP}
              testID="tucopramp-offramp-edit"
            >
              {t('tucopramp.editCta')}
            </TextButton>
          ) : (
            <Button
              text={t('tucopramp.editCta')}
              onPress={onEditRequest}
              size={BtnSizes.FULL}
              type={quoteBalanceIssue ? BtnTypes.PRIMARY : BtnTypes.SECONDARY}
              testID="tucopramp-offramp-edit"
              style={styles.confirmCta}
            />
          )}
        </StickyCtaBottom>
      )}

      <PickerModal
        visible={openPicker === 'bank'}
        title={t('tucopramp.bankPickerTitle')}
        options={bankOptions}
        selectedValue={bankCode}
        testIdPrefix="tucopramp-offramp-bank-option"
        searchable
        searchPlaceholder={t('tucopramp.bankPickerSearchPlaceholder') ?? ''}
        noResultsText={t('tucopramp.bankPickerNoResults') ?? ''}
        onClose={() => setOpenPicker(null)}
        onSelect={(value) => {
          setBankCode(value)
          const bank = banks?.find((b) => b.code === value)
          const supported = bank?.supported_account_types ?? []
          if (!supported.includes(bankAccountType) && supported.length > 0) {
            setBankAccountType(supported[0] as BankAccountType)
          }
        }}
      />

      <PickerModal<BankAccountType>
        visible={openPicker === 'accountType'}
        title={t('tucopramp.accountTypePickerTitle')}
        options={accountTypeOptions}
        selectedValue={bankAccountType}
        testIdPrefix="tucopramp-offramp-account-type-option"
        onClose={() => setOpenPicker(null)}
        onSelect={setBankAccountType}
      />

      <PickerModal<DocumentType>
        visible={openPicker === 'docType'}
        title={t('tucopramp.documentType.pickerTitle')}
        options={documentTypeOptions}
        selectedValue={documentType}
        testIdPrefix="tucopramp-offramp-doc-type-option"
        onClose={() => setOpenPicker(null)}
        onSelect={(v) => {
          setDocumentType(v)
          // Re-sanitize the current value against the new type's rules so a
          // CC "12345" that was OK becomes empty when the user switches to
          // NUIP (which requires exactly 10 digits) or to PAS (which needs
          // alphanumeric). Prevents a submit body with a mismatched
          // (type, cedula) pair that would 400 on the server.
          setCedula(sanitizeDocument(v, cedula))
        }}
      />

      <Dialog
        isVisible={cancelConfirmVisible}
        title={t('tucopramp.cancelConfirmTitle')}
        actionText={t('tucopramp.cancelConfirmYes') ?? ''}
        actionPress={() => {
          setCancelConfirmVisible(false)
          // Two entry points can open this dialog:
          //   1) awaiting-deposit block with the freshly-created `order` in
          //      slice state (normal happy path after createOfframpOrder).
          //   2) activeOrderMissingMultisig block where the slice only holds
          //      `activeOrderDetail` from checkActiveOfframpOrder (recovering
          //      a server-side order after cold boot / reinstall).
          // Prefer the fresh order if present, fall back to the recovered id.
          const orderId = order?.order_id ?? activeOrderDetail?.id
          if (orderId) {
            dispatch(cancelOfframpOrder({ orderId }))
          }
        }}
        secondaryActionText={t('tucopramp.cancelConfirmNo') ?? ''}
        secondaryActionPress={() => setCancelConfirmVisible(false)}
        onBackgroundPress={() => setCancelConfirmVisible(false)}
        testID="tucopramp-offramp-cancel-confirm"
      >
        {t('tucopramp.cancelConfirmBody')}
      </Dialog>
      <InfoBottomSheet
        isVisible={networkFeeInfoOpen}
        onDismiss={() => setNetworkFeeInfoOpen(false)}
        title={t('rampCommon.networkFee')}
        body={t('rampCommon.networkFeeInfo')}
        testID="tucopramp-offramp-network-fee-sheet"
      />
      {/* Lifts the fixed Continuar above the phone keyboard. */}
      <KeyboardSpacer />
    </SafeAreaView>
  )
}

// Platform-native monospace stack for the reference id in the active-order
// card. iOS ships Menlo, Android maps 'monospace' to Droid Sans Mono. Falling
// back to the OS default is more consistent than shipping a bundled font.
const MONO_FONT = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' })

const styles = StyleSheet.create({
  identityNotice: {
    marginBottom: Spacing.Regular16,
  },
  container: { flex: 1, backgroundColor: Colors.white },
  content: { paddingHorizontal: Spacing.Regular16, paddingVertical: Spacing.Regular16 },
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
  inputError: { borderColor: Colors.error },
  helper: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: Spacing.Smallest8,
  },
  amountAlert: {
    marginTop: Spacing.Smallest8,
    marginBottom: Spacing.Smallest8,
  },
  activeOrderRoot: {},
  activeOrderTitle: {
    ...typeScale.titleMedium,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  activeOrderHint: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
    marginBottom: Spacing.Regular16,
  },
  activeOrderSubtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    marginBottom: Spacing.Regular16,
  },
  activeOrderList: {
    marginBottom: Spacing.Regular16,
  },
  activeOrderInlineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: Spacing.Small12,
    gap: Spacing.Regular16,
  },
  activeOrderInlineLabel: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  activeOrderInlineValue: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    textAlign: 'right',
    flexShrink: 1,
  },
  activeOrderStackedBlock: {
    paddingVertical: Spacing.Small12,
  },
  activeOrderStackedValue: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    marginTop: Spacing.Tiny4,
  },
  activeOrderRowDivider: {
    height: 1,
    backgroundColor: Colors.gray2,
  },
  activeOrderReferenceValue: {
    ...typeScale.bodySmall,
    color: Colors.black,
    fontFamily: MONO_FONT,
    marginTop: Spacing.Tiny4,
    marginBottom: Spacing.Smallest8,
  },
  activeOrderCopyLink: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  activeOrderFooter: {
    marginTop: Spacing.Regular16,
  },
  activeOrderCancelLine: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
    marginTop: Spacing.Smallest8,
  },
  activeOrderCancelLinkContainer: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
  },
  activeOrderCancelLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  activeOrderCancelLink: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  helperError: {
    ...typeScale.bodySmall,
    color: Colors.errorDark,
    marginTop: Spacing.Smallest8,
  },
  segmentRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  segmentSpacer: {
    width: Spacing.Small12,
  },
  amountBig: {
    ...typeScale.titleLarge,
    color: Colors.black,
    paddingVertical: Spacing.Smallest8,
  },
  amountArea: { minHeight: AMOUNT_AREA_HEIGHT },
  amountError: { ...typeScale.bodySmall, color: Colors.errorDark, marginTop: Spacing.Smallest8 },
  amountFooter: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  scrollFit: { flexGrow: 0 },
  centered: { alignItems: 'center', paddingVertical: Spacing.Thick24 },
  stepTitle: { ...typeScale.titleSmall, color: Colors.black, marginBottom: Spacing.Small12 },
  prefillSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: Spacing.Small12,
    marginBottom: Spacing.Regular16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray2,
  },
  prefillSummaryText: {
    ...typeScale.bodySmall,
    color: Colors.black,
    flexShrink: 1,
    marginRight: Spacing.Small12,
  },
  cancelOrderButton: { marginTop: Spacing.Thick24 },
  txHashLabel: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginBottom: Spacing.Tiny4,
  },
  txHashLink: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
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
  terminalBody: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    textAlign: 'center',
    marginBottom: Spacing.Thick24,
    paddingHorizontal: Spacing.Regular16,
  },
  leaveHint: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
    textAlign: 'center',
    marginBottom: Spacing.Regular16,
  },
  body: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    textAlign: 'center',
    marginBottom: Spacing.Regular16,
  },
  proofBlock: {
    alignSelf: 'stretch',
    marginTop: Spacing.Regular16,
    marginBottom: Spacing.Regular16,
    padding: Spacing.Regular16,
    borderRadius: 12,
    backgroundColor: Colors.gray1,
  },
  proofTitle: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.gray4,
    marginBottom: Spacing.Smallest8,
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
    textDecorationLine: 'underline',
  },
  orderIdBlock: { alignSelf: 'stretch', marginTop: Spacing.Regular16 },
  orderIdValue: { ...typeScale.bodySmall, color: Colors.black, fontFamily: MONO_FONT },
  terminalCta: { marginTop: Spacing.Small12, alignSelf: 'stretch' },
  confirmView: {
    marginTop: Spacing.Thick24,
  },
  editLink: {
    textAlign: 'center',
  },
  editLinkContainer: {
    alignSelf: 'center',
    paddingVertical: Spacing.Smallest8,
  },
  reviewTitle: {
    ...typeScale.titleSmall,
    color: Colors.black,
    marginBottom: Spacing.Tiny4,
  },
  confirmSubtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    marginBottom: Spacing.Regular16,
  },
  noFeeNote: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.successDark,
    marginTop: Spacing.Smallest8,
  },
  confirmCta: {
    marginTop: Spacing.Regular16,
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
})

export default TuCOPRampOfframpFlow
