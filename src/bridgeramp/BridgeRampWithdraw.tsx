import BigNumber from 'bignumber.js'
import type { TFunction } from 'i18next'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useAsyncCallback } from 'react-async-hook'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  AppState,
  AppStateStatus,
  Linking,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { v4 as uuidv4 } from 'uuid'
import { Address } from 'viem'
import { Destination, Withdrawal, partyCanTransact } from 'src/bridgeramp/api'
import {
  PartyBlocker,
  copLabel,
  digitalPesosLabel,
  usdLabel,
  dollarsLabel,
  feeUnitLabel,
  formatCop,
  partyBlocker,
} from 'src/bridgeramp/display'
import { usdcInRange, useUsdcRange } from 'src/bridgeramp/limits'
import { COPM_DECIMALS, USDC_ADDRESS_CELO, USDC_DECIMALS } from 'src/bridgeramp/mentoRouter'
import DirectWithdrawStatus from 'src/bridgeramp/DirectWithdrawStatus'
import { prepareBridgeRampCalls } from 'src/bridgeramp/prepare'
import {
  checkBridgeRampWithdrawSwap,
  createBridgeRampParty,
  estimateWithdrawCop,
  executeBridgeRampSwap,
  fetchBridgeRampDestinations,
  fetchBridgeRampParty,
  finishBridgeRampWithdraw,
  openBridgeRampPartyLink,
  pollBridgeRampWithdrawal,
  refreshBridgeRampWithdrawQuote,
  registerBridgeRampDestination,
  startBridgeRampWithdraw,
  withdrawSwapFlowId,
} from 'src/bridgeramp/saga'
import {
  bridgeRampDestinationsSelector,
  bridgeRampPartySelector,
  bridgeRampSwapSelector,
  bridgeRampWithdrawSelector,
} from 'src/bridgeramp/selectors'
import { BridgeRampWithdrawStatus, withdrawReset } from 'src/bridgeramp/slice'
import { InvalidRecipientError, StaleQuoteError } from 'src/bridgeramp/swapCalls'
import {
  buildWithdrawRouteCalls,
  useWithdrawRoute,
  useWithdrawRouteTokens,
} from 'src/bridgeramp/withdrawRoute'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import {
  formatSecondsLeft,
  useQuoteDeadline,
  useSecondsLeft,
} from 'src/fiatExchanges/quoteDeadline'
import { ReviewCard, ReviewDivider, ReviewRow } from 'src/fiatExchanges/ReviewCard'
import { maskBreBKey } from 'src/fiatExchanges/withdrawDraft'
import { useDirectWithdrawPrefill } from 'src/fiatExchanges/withdrawPrefill'
import { navigateBack, popToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { NetworkId } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { PreparedTransactionsResult, getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import {
  DOCUMENT_TYPES,
  DocumentType,
  isValidDocument,
  sanitizeDocument,
} from 'src/tucopramp/limits'
import { clientLimitCopyForCode } from 'src/tucopramp/clientLimits'
import { serviceErrorCopy } from 'src/tucopramp/serviceErrors'
import { PickerModal } from 'src/tucopramp/PickerModal'
import { userProfileSelector } from 'src/tucopramp/selectors'
import { BRIDGE_RAMP_KYC_REDIRECT_URL, COPM_TOKEN_ID_MAINNET } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

const TAG = 'bridgeramp/BridgeRampWithdraw'

// A Bre-B key is a phone, a document, an email or an alphanumeric key; the
// server validates for real, this only stops obvious typos.
const BRE_B_KEY_MIN_LENGTH = 6
// Version of the consent text the user accepts in the onboarding form. Bump
// when `bridgeramp.onboarding.consent` changes; TuCOPRamp records it per app.
const BRIDGE_RAMP_CONSENT_VERSION = '2026-10-10'
const TUCOP_TERMS_URL = 'https://tucop.xyz/terminos-y-condiciones/'
// TuCOPRamp verifies people (individuals) here; NIT is a company document and
// POST /parties refuses it for an individual.
type IndividualDocumentType = Exclude<DocumentType, 'NIT' | 'PPT'>
// TuCOPRamp parties take CC, CE, NUIP and PAS for a person: NIT is a business
// document and PPT is accepted on P2P only.
const INDIVIDUAL_DOCUMENT_TYPES = DOCUMENT_TYPES.filter(
  (d): d is IndividualDocumentType => d !== 'NIT' && d !== 'PPT'
)
// Results the user has seen; leaving the screen on one of these starts the
// next withdrawal from scratch.
const FINISHED_STATUSES: ReadonlySet<BridgeRampWithdrawStatus> = new Set([
  'completed',
  'failed',
  'start_failed',
])

interface Props {
  oracleStale: boolean
  // Why the on-chain market is closed, shown only when that market is the route.
  staleMessage?: string
}

// The closed on-chain market only matters when no other route priced the swap.
function MarketClosedNotice({ message }: { message?: string }) {
  if (!message) return null
  return (
    <InLineNotification
      variant={NotificationVariant.Warning}
      description={message}
      style={styles.notice}
      testID="bridgeramp-oracle-stale"
    />
  )
}

// Appends TuCOPRamp's request id, when there is one, so support can find the
// call.
export function withSupportCode(
  t: TFunction,
  message: string,
  requestId: string | null | undefined
): string {
  return requestId ? `${message}\n${t('bridgeramp.supportCode', { requestId })}` : message
}

// COPm -> COP to the user's own Bre-B key through Bridge. Three steps:
//   1. amount: pick (or register) the destination, type the amount, see the
//      live Mento quote. Continue asks TuCOPRamp for the COP quote and opens
//      the operation, which is what gives us the deposit address.
//   2. review: Mento calls are built with the Router delivering USDC straight
//      to that deposit address, fee-priced, and shown next to TuCOPRamp's
//      numbers. Confirm signs approve + swap.
//   3. progress: swap status on-chain, then the payout from TuCOPRamp.
function BridgeRampWithdraw({ oracleStale, staleMessage }: Props) {
  const dispatch = useDispatch()
  const prefill = useDirectWithdrawPrefill()
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const party = useSelector(bridgeRampPartySelector)
  const partyReady = party.status === 'loaded' && !!party.value && partyCanTransact(party.value)

  useEffect(() => {
    dispatch(fetchBridgeRampParty())
    // A payout that was still owed when the app closed: follow it again.
    if (withdraw.status === 'awaiting_payout' && withdraw.withdrawal) {
      dispatch(pollBridgeRampWithdrawal({ withdrawalId: withdraw.withdrawal.id }))
    }
    // The swap was broadcast but its outcome was never seen (the app closed
    // while waiting): check that same transaction again.
    if (withdraw.status === 'review' && withdraw.withdrawal && withdraw.swapTxHash) {
      dispatch(checkBridgeRampWithdrawSwap())
    }
  }, [])

  // Destinations belong to a party: before onboarding TuCOPRamp answers
  // party_required. Ask once the party can transact (also after onboarding
  // or KYC finishes while the screen is open).
  useEffect(() => {
    if (partyReady) dispatch(fetchBridgeRampDestinations())
  }, [partyReady])

  // Leaving the screen after a result (or a failed start) resets the
  // withdrawal, so coming back starts a new one.
  const statusRef = useRef(withdraw.status)
  statusRef.current = withdraw.status
  useEffect(
    () => () => {
      if (FINISHED_STATUSES.has(statusRef.current)) dispatch(withdrawReset())
    },
    []
  )

  if (withdraw.status === 'review' && withdraw.withdrawal && withdraw.quote) {
    return (
      <ReviewStep
        withdrawal={withdraw.withdrawal}
        oracleStale={oracleStale}
        staleMessage={staleMessage}
      />
    )
  }
  if (
    withdraw.status === 'awaiting_payout' ||
    withdraw.status === 'completed' ||
    withdraw.status === 'failed'
  ) {
    return <DirectWithdrawStatus currency="pesos" testIDPrefix="bridgeramp" />
  }
  if (prefill?.currency === 'pesos') {
    return <RetirarStart oracleStale={oracleStale} staleMessage={staleMessage} />
  }
  return <AmountStep oracleStale={oracleStale} staleMessage={staleMessage} />
}

// ---------------------------------------------------------------------------
// Step 1: account + destination + amount
// ---------------------------------------------------------------------------

function AmountStep({ oracleStale, staleMessage }: Props) {
  const range = useUsdcRange('withdraw')
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  const destinations = useSelector(bridgeRampDestinationsSelector)
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const copmTokenInfo = useTokenInfo(COPM_TOKEN_ID_MAINNET)
  const walletAddress = useSelector(walletAddressSelector)

  const [amountCop, setAmountCop] = useState('')
  const [selectedDestinationId, setSelectedDestinationId] = useState<string | null>(null)

  const amountNum = Number(amountCop.replace(/[^0-9]/g, ''))
  const amountValid = Number.isFinite(amountNum) && amountNum > 0
  const amountIn = useMemo(
    () =>
      amountValid ? BigInt(new BigNumber(amountNum).shiftedBy(COPM_DECIMALS).toFixed(0)) : null,
    [amountNum, amountValid]
  )
  const routeTokens = useWithdrawRouteTokens()
  const quoteState = useWithdrawRoute(walletAddress, amountIn, routeTokens)
  // The bounds are per operation in dollars; check the dollars the swap
  // guarantees, the same number the withdrawal is started with.
  const usdcMinOutWhole =
    quoteState.state === 'ready'
      ? new BigNumber(quoteState.quote.minOut.toString()).shiftedBy(-USDC_DECIMALS)
      : null
  // A closed oracle only matters when the on-chain market is the route.
  const marketBlocked =
    oracleStale && (quoteState.state !== 'ready' || quoteState.quote.route === 'mento')
  const outOfRange = usdcMinOutWhole !== null && !usdcInRange(usdcMinOutWhole, range)
  const exceedsBalance =
    amountValid && !!copmTokenInfo && copmTokenInfo.balance.isLessThan(amountNum)

  const verifiedDestinations = destinations.items.filter(
    (d) => d.ownership === 'first_party' && d.status === 'verified'
  )
  const selectedDestination =
    verifiedDestinations.find((d) => d.id === selectedDestinationId) ??
    (verifiedDestinations.length === 1 ? verifiedDestinations[0] : undefined)

  const partyReady = party.status === 'loaded' && !!party.value && partyCanTransact(party.value)
  const canContinue =
    partyReady &&
    !!selectedDestination &&
    quoteState.state === 'ready' &&
    !outOfRange &&
    !exceedsBalance &&
    !marketBlocked &&
    withdraw.status !== 'creating'

  const onContinue = () => {
    if (!canContinue || quoteState.state !== 'ready' || !selectedDestination) return
    const minOut = quoteState.quote.minOut
    dispatch(
      startBridgeRampWithdraw({
        destinationId: selectedDestination.id,
        copmAmountIn: quoteState.quote.amountIn.toString(),
        usdcMinOut: new BigNumber(minOut.toString()).shiftedBy(-USDC_DECIMALS).toFixed(),
        idempotencyKey: uuidv4(),
      })
    )
  }

  const showMarketClosed =
    marketBlocked && quoteState.state !== 'idle' && quoteState.state !== 'loading'

  return (
    <View>
      {showMarketClosed && <MarketClosedNotice message={staleMessage} />}
      <PartySection />
      {partyReady && (
        <DestinationSection
          destinations={verifiedDestinations}
          selectedId={selectedDestination?.id ?? null}
          onSelect={setSelectedDestinationId}
        />
      )}

      <Text style={styles.label}>{t('bridgeramp.amountLabel')}</Text>
      <TextInput
        style={styles.input}
        value={amountCop}
        onChangeText={setAmountCop}
        keyboardType="number-pad"
        placeholder={t('bridgeramp.amountPlaceholder') ?? ''}
        placeholderTextColor={Colors.gray4}
        testID="bridgeramp-amount"
      />
      {outOfRange && quoteState.state === 'ready' && (
        <Text style={styles.helperError} testID="bridgeramp-out-of-range">
          {t('bridgeramp.amountOutOfRangeUsd', {
            min: dollarsLabel(t, range.min),
            max: dollarsLabel(t, range.max),
            minCop: formatCop(quoteState.quote.copPerUsd.times(range.min)),
            maxCop: formatCop(quoteState.quote.copPerUsd.times(range.max)),
          })}
        </Text>
      )}
      {exceedsBalance && (
        <Text style={styles.helperError} testID="bridgeramp-insufficient">
          {t('bridgeramp.insufficientBalance', {
            balance: formatCop(copmTokenInfo?.balance ?? 0),
          })}
        </Text>
      )}

      {quoteState.state === 'loading' && <ActivityIndicator style={styles.spinner} />}
      {quoteState.state === 'ready' && (
        <View style={styles.quoteBox} testID="bridgeramp-quote">
          <Row
            label={t('bridgeramp.offramp.quoteIn')}
            value={digitalPesosLabel(t, quoteState.quote.amountInWhole)}
          />
          <Row
            label={t('bridgeramp.offramp.quoteOut')}
            value={dollarsLabel(t, quoteState.quote.amountOutWhole)}
          />
          <Row
            label={t('bridgeramp.rateLabel')}
            value={t('bridgeramp.units.rate', { rate: quoteState.quote.copPerUsd.toFormat(2) })}
          />
          <Text style={styles.quoteNote}>{t('bridgeramp.quoteNote')}</Text>
        </View>
      )}
      {quoteState.state === 'error' && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t('bridgeramp.quoteError')}
          style={styles.notice}
        />
      )}
      {withdraw.status === 'start_failed' && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={withSupportCode(
            t,
            startErrorCopy(t, withdraw, range),
            withdraw.errorRequestId
          )}
          style={styles.noticeTop}
          testID="bridgeramp-start-failed"
        />
      )}

      <Button
        text={t('bridgeramp.continueCta')}
        onPress={onContinue}
        disabled={!canContinue}
        showLoading={withdraw.status === 'creating'}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramp-continue"
      />
    </View>
  )
}

type WithdrawState = ReturnType<typeof bridgeRampWithdrawSelector>

// Why the service did not open the withdrawal, in our own words.
function startErrorCopy(
  t: TFunction,
  withdraw: WithdrawState,
  range: { min: BigNumber.Value; max: BigNumber.Value }
): string {
  return (
    clientLimitCopyForCode(t, withdraw.errorCode, 'withdraw') ??
    serviceErrorCopy(t, withdraw.errorCode) ??
    (withdraw.errorCode === 'amount_below_minimum' && withdraw.errorMinimumUsd
      ? t('bridgeramp.withdraw.startError.amount_below_minimum_usd', {
          minUsd: dollarsLabel(t, withdraw.errorMinimumUsd),
        })
      : null) ??
    t(`bridgeramp.withdraw.startError.${withdraw.errorCode}`, {
      defaultValue: t('bridgeramp.withdraw.startFailed', { code: withdraw.errorCode }),
      min: formatCop(withdraw.withdrawal?.deposit.minimum_destination_amount?.amount ?? 0),
      minUsd: dollarsLabel(t, range.min),
      maxUsd: dollarsLabel(t, range.max),
    })
  )
}

// ---------------------------------------------------------------------------
// Step 4 of Retirar: the amount and the key were chosen in steps 1 to 3
// ---------------------------------------------------------------------------

// Opened from Retirar with Pesos: nothing is asked again. A verified key starts the withdrawal
// at once ("Preparando tu retiro"), then the review. A key the service does not know yet is
// checked with one tap. Anything that stops the start gets its own screen with a way out.
function RetirarStart({ oracleStale, staleMessage }: Props) {
  const range = useUsdcRange('withdraw')
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const prefill = useDirectWithdrawPrefill()
  const party = useSelector(bridgeRampPartySelector)
  const destinations = useSelector(bridgeRampDestinationsSelector)
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const copmTokenInfo = useTokenInfo(COPM_TOKEN_ID_MAINNET)
  const walletAddress = useSelector(walletAddressSelector)
  const started = useRef(false)

  const amountNum = prefill
    ? new BigNumber(prefill.amount).integerValue(BigNumber.ROUND_DOWN).toNumber()
    : 0
  const amountIn = useMemo(
    () =>
      amountNum > 0 ? BigInt(new BigNumber(amountNum).shiftedBy(COPM_DECIMALS).toFixed(0)) : null,
    [amountNum]
  )
  const routeTokens = useWithdrawRouteTokens()
  const quoteState = useWithdrawRoute(walletAddress, amountIn, routeTokens)
  const usdcMinOutWhole =
    quoteState.state === 'ready'
      ? new BigNumber(quoteState.quote.minOut.toString()).shiftedBy(-USDC_DECIMALS)
      : null
  const marketBlocked =
    oracleStale && (quoteState.state !== 'ready' || quoteState.quote.route === 'mento')
  const outOfRange = usdcMinOutWhole !== null && !usdcInRange(usdcMinOutWhole, range)
  const exceedsBalance = !!copmTokenInfo && copmTokenInfo.balance.isLessThan(amountNum)

  const verified = destinations.items.filter(
    (d) => d.ownership === 'first_party' && d.status === 'verified'
  )
  // The key checked here becomes the destination as soon as the directory accepts it.
  const registeredId =
    destinations.registering.status === 'idle' ? destinations.registering.destinationId : null
  const destination =
    verified.find((d) => d.id === prefill?.destinationId) ??
    (prefill?.breBKey ? verified.find((d) => d.id === registeredId) : undefined)
  const partyReady = party.status === 'loaded' && !!party.value && partyCanTransact(party.value)
  const destinationsLoading = destinations.status === 'idle' || destinations.status === 'loading'

  const blocked =
    quoteState.state === 'error' ||
    (marketBlocked && quoteState.state !== 'idle' && quoteState.state !== 'loading') ||
    outOfRange ||
    exceedsBalance
  const canStart =
    partyReady &&
    !!destination &&
    quoteState.state === 'ready' &&
    !blocked &&
    withdraw.status === 'idle'

  useEffect(() => {
    if (!canStart || started.current || quoteState.state !== 'ready' || !destination) return
    started.current = true
    dispatch(
      startBridgeRampWithdraw({
        destinationId: destination.id,
        copmAmountIn: quoteState.quote.amountIn.toString(),
        usdcMinOut: usdcMinOutWhole!.toFixed(),
        idempotencyKey: uuidv4(),
      })
    )
  }, [canStart])

  if (!partyReady) return <PartySection />

  if (withdraw.status === 'start_failed' || blocked) {
    const reason =
      withdraw.status === 'start_failed'
        ? startErrorCopy(t, withdraw, range)
        : exceedsBalance
          ? t('bridgeramp.insufficientBalance', {
              balance: formatCop(copmTokenInfo?.balance ?? 0),
            })
          : outOfRange && quoteState.state === 'ready'
            ? t('bridgeramp.amountOutOfRangeUsd', {
                min: dollarsLabel(t, range.min),
                max: dollarsLabel(t, range.max),
                minCop: formatCop(quoteState.quote.copPerUsd.times(range.min)),
                maxCop: formatCop(quoteState.quote.copPerUsd.times(range.max)),
              })
            : marketBlocked
              ? (staleMessage ?? t('bridgeramp.review.marketClosed'))
              : t('bridgeramp.quoteError')
    return (
      <RetirarStartFailed
        reason={reason}
        requestId={withdraw.status === 'start_failed' ? withdraw.errorRequestId : null}
      />
    )
  }

  if (!destination && prefill?.breBKey && !destinationsLoading) {
    return <RetirarKeyCheck breBKey={prefill.breBKey} />
  }
  if (!destination && !destinationsLoading && destinations.status !== 'error') {
    // The key chosen in Retirar is no longer verified there: choose it again in step 2.
    return <RetirarStartFailed reason={t('rampWithdraw.method.directNeedsVerifiedKey')} />
  }
  if (destinations.status === 'error') {
    return (
      <InLineNotification
        variant={NotificationVariant.Error}
        description={t('bridgeramp.destination.loadError')}
        ctaLabel={t('bridgeramp.retry')}
        onPressCta={() => dispatch(fetchBridgeRampDestinations())}
        style={styles.notice}
        testID="bridgeramp-destinations-error"
      />
    )
  }

  return <RetirarPreparing />
}

export function RetirarPreparing() {
  const { t } = useTranslation()
  return (
    <View style={styles.preparing} testID="withdraw-preparing">
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.preparingTitle}>{t('rampWithdraw.start.preparing')}</Text>
      <Text style={styles.body}>{t('rampWithdraw.start.preparingBody')}</Text>
    </View>
  )
}

// A start the service refused, or one the app cannot ask for now. The way out keeps the draft:
// back to step 3 (the other service) or to step 1 (the amount).
export function RetirarStartFailed({
  reason,
  requestId,
}: {
  reason: string
  requestId?: string | null
}) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const p2pShown = getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
  const leave = (go: () => void) => {
    dispatch(withdrawReset())
    go()
  }
  return (
    <View testID="withdraw-start-failed">
      <Text style={styles.stepTitle}>{t('rampWithdraw.start.failedTitle')}</Text>
      <Text style={styles.body} testID="withdraw-start-failed-reason">
        {reason}
      </Text>
      {!!requestId && (
        <Text style={styles.quoteNote} testID="withdraw-start-failed-code">
          {t('bridgeramp.supportCode', { requestId })}
        </Text>
      )}
      {p2pShown && (
        <Button
          text={t('rampWithdraw.start.withP2P')}
          onPress={() => leave(navigateBack)}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="withdraw-start-failed-p2p"
        />
      )}
      <Button
        text={t('rampWithdraw.method.changeAmount')}
        onPress={() =>
          leave(() => popToScreen(Screens.SelectRampProvider, { direction: 'offramp' }))
        }
        type={p2pShown ? BtnTypes.SECONDARY : BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={p2pShown ? styles.secondaryCta : styles.cta}
        testID="withdraw-start-failed-amount"
      />
    </View>
  )
}

// The key typed in Retirar, checked by the service with one tap: it is not typed again.
export function RetirarKeyCheck({ breBKey }: { breBKey: string }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const state = useSelector(bridgeRampDestinationsSelector)
  const registering = state.registering.status === 'pending'
  const registeringDestination = state.items.find((d) => d.id === state.registering.destinationId)
  const rejected =
    registeringDestination?.status === 'rejected' ? registeringDestination.rejection_reason : null
  const onVerify = () =>
    dispatch(registerBridgeRampDestination({ breBKey: breBKey.trim(), idempotencyKey: uuidv4() }))

  return (
    <View testID="withdraw-key-check">
      <Text style={styles.stepTitle}>{t('rampWithdraw.start.keyTitle')}</Text>
      <View style={[styles.destination, styles.destinationSelected]}>
        <Text style={styles.destinationKey}>{maskBreBKey(breBKey)}</Text>
        <Text style={styles.destinationMeta}>{t('rampWithdraw.start.keyChosen')}</Text>
      </View>
      <Text style={styles.body} testID="withdraw-key-check-note">
        {registering ? t('bridgeramp.destination.pending') : t('rampWithdraw.start.keyBody')}
      </Text>
      {!!rejected && (
        <Text style={styles.helperError} testID="bridgeramp-destination-rejected">
          {t(`bridgeramp.destination.rejected.${rejected}`, {
            defaultValue: t('bridgeramp.destination.rejected.other'),
          })}
        </Text>
      )}
      {state.registering.status === 'error' && (
        <Text style={styles.helperError} testID="bridgeramp-destination-failed">
          {destinationErrorMessage(t, state.errorCode)}
        </Text>
      )}
      <Button
        text={t('rampWithdraw.start.keyCta')}
        onPress={onVerify}
        disabled={registering}
        showLoading={registering}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="withdraw-key-check-verify"
      />
      {!!rejected && (
        <Button
          text={t('rampWithdraw.method.changeDestination')}
          onPress={navigateBack}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.secondaryCta}
          testID="withdraw-key-check-change"
        />
      )}
    </View>
  )
}

// Party state shared by the deposit and the withdraw screens: loading,
// onboarding form, or what is still missing before the party can transact.
export function PartySection() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  const blocker = party.status === 'loaded' && party.value ? partyBlocker(party.value) : null

  // Verification and the terms happen in the browser; when the user comes
  // back to the app with something pending, ask TuCOPRamp again instead of
  // making them tap retry.
  useEffect(() => {
    if (!blocker) return
    const sub = AppState.addEventListener('change', (status: AppStateStatus) => {
      if (status === 'active') dispatch(fetchBridgeRampParty())
    })
    return () => sub.remove()
  }, [blocker])

  if (party.status === 'idle' || party.status === 'loading') {
    return <ActivityIndicator style={styles.spinner} testID="bridgeramp-party-loading" />
  }
  if (party.status === 'error') {
    return (
      <InLineNotification
        variant={NotificationVariant.Error}
        description={t('bridgeramp.party.loadError')}
        ctaLabel={t('bridgeramp.retry')}
        onPressCta={() => dispatch(fetchBridgeRampParty())}
        style={styles.notice}
        testID="bridgeramp-party-error"
      />
    )
  }
  if (party.needsOnboarding || !party.value) {
    return <PartyOnboardingForm />
  }
  if (blocker) {
    const link = blockerLink(blocker, party.value.links)
    return (
      <InLineNotification
        variant={
          BLOCKER_IS_FINAL[blocker] ? NotificationVariant.Error : NotificationVariant.Warning
        }
        title={t(`bridgeramp.party.state.${blocker}.title`)}
        description={t(`bridgeramp.party.state.${blocker}.body`)}
        ctaLabel={link ? t(link.label) : undefined}
        onPressCta={
          link ? () => dispatch(openBridgeRampPartyLink({ link: link.field })) : undefined
        }
        ctaLabel2={t('bridgeramp.party.refresh')}
        onPressCta2={() => dispatch(fetchBridgeRampParty())}
        style={styles.notice}
        testID="bridgeramp-party-pending"
      />
    )
  }
  return null
}

// Blockers only support can lift.
const BLOCKER_IS_FINAL: Record<PartyBlocker, boolean> = {
  restricted: true,
  rejected: true,
  suspended: true,
  under_review: false,
  kyc_incomplete: false,
  tos_pending: false,
  endorsement_pending: false,
}

// The hosted page that moves the party forward, when there is one.
function blockerLink(
  blocker: PartyBlocker,
  links: { kyc?: string; tos?: string } | undefined
): { field: 'kyc' | 'tos'; label: string } | null {
  if (blocker === 'kyc_incomplete' && links?.kyc) {
    return { field: 'kyc', label: 'bridgeramp.party.openKyc' }
  }
  if (blocker === 'tos_pending') {
    if (links?.tos) return { field: 'tos', label: 'bridgeramp.party.openTos' }
    // Bridge's KYC page also collects the terms when there is no separate link.
    if (links?.kyc) return { field: 'kyc', label: 'bridgeramp.party.openTos' }
  }
  return null
}

// CC and NUIP are issued only to Colombians, so they also settle the
// nationality; for CE and passports it is left for the verification to read.
const COLOMBIAN_ONLY_DOCUMENTS: ReadonlySet<IndividualDocumentType> = new Set(['CC', 'NUIP'])

// Creates the party on TuCOPRamp for this wallet: names, identity
// document, contact email and consent. The answer carries the hosted KYC and
// TOS links, which PartySection then shows as "verification pending".
function PartyOnboardingForm() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  // Prefill from the TuCOP Ramp profile when the user already has one; the
  // document number is never echoed by the server, so it is always typed.
  const tucopRampProfile = useSelector(userProfileSelector)

  const [firstNames, setFirstNames] = useState('')
  const [lastNames, setLastNames] = useState('')
  const [documentType, setDocumentType] = useState<IndividualDocumentType>(
    INDIVIDUAL_DOCUMENT_TYPES.find((d) => d === tucopRampProfile?.document_type) ?? 'CC'
  )
  const [documentNumber, setDocumentNumber] = useState('')
  const [email, setEmail] = useState(tucopRampProfile?.primary_email ?? '')
  const [consent, setConsent] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)

  const nameValid = firstNames.trim().length > 0 && lastNames.trim().length > 0
  const documentValid = isValidDocument(documentType, documentNumber)
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const submitting = party.onboarding.status === 'submitting'
  const canSubmit = nameValid && documentValid && emailValid && consent && !submitting

  const onSubmit = () => {
    if (!canSubmit) return
    dispatch(
      createBridgeRampParty({
        request: {
          type: 'individual',
          country: 'COL',
          first_names: firstNames.trim().replace(/\s+/g, ' '),
          last_names: lastNames.trim().replace(/\s+/g, ' '),
          ...(COLOMBIAN_ONLY_DOCUMENTS.has(documentType) ? { nationality: 'COL' } : {}),
          document_type: documentType,
          document_number: documentNumber,
          email: email.trim(),
          consent: {
            version: BRIDGE_RAMP_CONSENT_VERSION,
            accepted_at: new Date().toISOString(),
          },
          redirect_url: BRIDGE_RAMP_KYC_REDIRECT_URL,
        },
        idempotencyKey: uuidv4(),
      })
    )
  }

  return (
    <View style={styles.section} testID="bridgeramp-party-onboarding">
      <Text style={styles.stepTitle}>{t('bridgeramp.onboarding.title')}</Text>
      <Text style={styles.body}>{t('bridgeramp.onboarding.body')}</Text>

      <Text style={styles.label}>{t('bridgeramp.onboarding.firstNames')}</Text>
      <TextInput
        style={styles.input}
        value={firstNames}
        onChangeText={setFirstNames}
        autoCapitalize="words"
        placeholder={t('bridgeramp.onboarding.namesPlaceholder') ?? ''}
        placeholderTextColor={Colors.gray4}
        editable={!submitting}
        testID="bridgeramp-onboarding-first-names"
      />

      <Text style={[styles.label, styles.fieldGap]}>{t('bridgeramp.onboarding.lastNames')}</Text>
      <TextInput
        style={styles.input}
        value={lastNames}
        onChangeText={setLastNames}
        autoCapitalize="words"
        placeholder={t('bridgeramp.onboarding.namesPlaceholder') ?? ''}
        placeholderTextColor={Colors.gray4}
        editable={!submitting}
        testID="bridgeramp-onboarding-last-names"
      />

      <Text style={[styles.label, styles.fieldGap]}>{t('tucopramp.documentTypeLabel')}</Text>
      <TouchableOpacity
        style={styles.input}
        onPress={() => setPickerOpen(true)}
        disabled={submitting}
        testID="bridgeramp-onboarding-doctype"
      >
        <Text style={styles.pickerValue}>{t(`tucopramp.documentType.${documentType}`)}</Text>
      </TouchableOpacity>
      <PickerModal<IndividualDocumentType>
        visible={pickerOpen}
        title={t('tucopramp.documentType.pickerTitle')}
        options={INDIVIDUAL_DOCUMENT_TYPES.map((value) => ({
          value,
          label: t(`tucopramp.documentType.${value}`),
        }))}
        selectedValue={documentType}
        testIdPrefix="bridgeramp-onboarding-doctype-option"
        onClose={() => setPickerOpen(false)}
        onSelect={(value) => {
          setDocumentType(value)
          setDocumentNumber(sanitizeDocument(value, documentNumber))
          setPickerOpen(false)
        }}
      />

      <Text style={[styles.label, styles.fieldGap]}>{t('tucopramp.documentValueLabel')}</Text>
      <TextInput
        style={styles.input}
        value={documentNumber}
        onChangeText={(raw) => setDocumentNumber(sanitizeDocument(documentType, raw))}
        autoCapitalize="characters"
        autoCorrect={false}
        editable={!submitting}
        testID="bridgeramp-onboarding-document"
      />
      {documentNumber.length > 0 && !documentValid && (
        <Text style={styles.helperError}>{t(`tucopramp.documentInvalid.${documentType}`)}</Text>
      )}

      <Text style={[styles.label, styles.fieldGap]}>{t('bridgeramp.onboarding.email')}</Text>
      <TextInput
        style={styles.input}
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        editable={!submitting}
        testID="bridgeramp-onboarding-email"
      />
      <Text style={styles.helper}>{t('bridgeramp.onboarding.emailHelper')}</Text>

      <TouchableOpacity
        style={styles.consentRow}
        onPress={() => setConsent((v) => !v)}
        disabled={submitting}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: consent, disabled: submitting }}
        testID="bridgeramp-onboarding-consent"
      >
        <View style={[styles.consentCheckbox, consent && styles.consentCheckboxChecked]}>
          {consent && <Text style={styles.consentCheckmark}>✓</Text>}
        </View>
        <View style={styles.consentTextBlock}>
          <Text style={styles.consentLabel}>{t('bridgeramp.onboarding.consent')}</Text>
          <Text
            style={styles.consentLink}
            onPress={() => Linking.openURL(TUCOP_TERMS_URL)}
            testID="bridgeramp-onboarding-terms"
          >
            {t('tucopramp.consent.linkText')}
          </Text>
        </View>
      </TouchableOpacity>

      {party.onboarding.status === 'error' && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={withSupportCode(
            t,
            serviceErrorCopy(t, party.onboarding.errorCode) ??
              t(`bridgeramp.onboarding.error.${party.onboarding.errorCode}`, {
                defaultValue: t('bridgeramp.onboarding.error.generic', {
                  code: party.onboarding.errorCode,
                }),
              }),
            party.onboarding.errorRequestId
          )}
          style={styles.noticeTop}
          testID="bridgeramp-onboarding-error"
        />
      )}

      <Button
        text={t('bridgeramp.onboarding.submitCta')}
        onPress={onSubmit}
        disabled={!canSubmit}
        showLoading={submitting}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="bridgeramp-onboarding-submit"
      />
    </View>
  )
}

export function DestinationSection({
  destinations,
  selectedId,
  onSelect,
}: {
  destinations: Destination[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const state = useSelector(bridgeRampDestinationsSelector)
  const [newKey, setNewKey] = useState('')
  const registering = state.registering.status === 'pending'
  const registeringDestination = state.items.find((d) => d.id === state.registering.destinationId)
  const rejected =
    registeringDestination?.status === 'rejected' ? registeringDestination.rejection_reason : null

  const onRegister = () => {
    const key = newKey.trim()
    if (key.length < BRE_B_KEY_MIN_LENGTH) return
    dispatch(registerBridgeRampDestination({ breBKey: key, idempotencyKey: uuidv4() }))
    setNewKey('')
  }

  return (
    <View style={styles.section}>
      <Text style={styles.label}>{t('bridgeramp.destination.label')}</Text>
      {state.status === 'loading' && destinations.length === 0 && (
        <ActivityIndicator style={styles.spinner} />
      )}
      {state.status === 'error' && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t('bridgeramp.destination.loadError')}
          ctaLabel={t('bridgeramp.retry')}
          onPressCta={() => dispatch(fetchBridgeRampDestinations())}
          style={styles.notice}
          testID="bridgeramp-destinations-error"
        />
      )}
      {destinations.map((d) => (
        <TouchableOpacity
          key={d.id}
          style={[styles.destination, d.id === selectedId && styles.destinationSelected]}
          onPress={() => onSelect(d.id)}
          accessibilityRole="button"
          accessibilityState={{ selected: d.id === selectedId }}
          testID={`bridgeramp-destination-${d.id}`}
        >
          <Text style={styles.destinationKey}>{d.key_masked}</Text>
          <Text style={styles.destinationMeta}>
            {d.holder
              ? `${d.holder.bank} · ${d.holder.name}`
              : t('bridgeramp.destination.verified')}
          </Text>
        </TouchableOpacity>
      ))}
      {destinations.length === 0 && state.status === 'loaded' && !registering && (
        <Text style={styles.helper}>{t('bridgeramp.destination.none')}</Text>
      )}

      <View style={styles.addRow}>
        <TextInput
          style={[styles.input, styles.addInput]}
          value={newKey}
          onChangeText={setNewKey}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={t('bridgeramp.destination.placeholder') ?? ''}
          placeholderTextColor={Colors.gray4}
          editable={!registering}
          testID="bridgeramp-destination-input"
        />
        <Button
          text={t('bridgeramp.destination.add')}
          onPress={onRegister}
          disabled={registering || newKey.trim().length < BRE_B_KEY_MIN_LENGTH}
          showLoading={registering}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.SMALL}
          testID="bridgeramp-destination-add"
        />
      </View>
      {registering && (
        <Text style={styles.helper} testID="bridgeramp-destination-pending">
          {t('bridgeramp.destination.pending')}
        </Text>
      )}
      {!!rejected && (
        <Text style={styles.helperError} testID="bridgeramp-destination-rejected">
          {t(`bridgeramp.destination.rejected.${rejected}`, {
            defaultValue: t('bridgeramp.destination.rejected.other'),
          })}
        </Text>
      )}
      {state.registering.status === 'error' && (
        <Text style={styles.helperError} testID="bridgeramp-destination-failed">
          {destinationErrorMessage(t, state.errorCode)}
        </Text>
      )}
    </View>
  )
}

function destinationErrorMessage(t: TFunction, code: string | null): string {
  const serviceCopy = serviceErrorCopy(t, code)
  if (serviceCopy) return serviceCopy
  // A real 409 from TuCOPRamp: the key is on this party already.
  if (code === 'destination_already_registered')
    return t('bridgeramp.destination.alreadyRegistered')
  // The directory did not answer while we polled; same advice as a rejection.
  if (code === 'verification_timeout')
    return t('bridgeramp.destination.rejected.verification_timeout')
  return t(`bridgeramp.destination.error.${code}`, {
    defaultValue: t('bridgeramp.destination.registerFailed', { code }),
  })
}

// ---------------------------------------------------------------------------
// Step 2: review and sign
// ---------------------------------------------------------------------------

function ReviewStep({
  withdrawal,
  oracleStale,
  staleMessage,
}: {
  withdrawal: Withdrawal
  oracleStale: boolean
  staleMessage?: string
}) {
  const range = useUsdcRange('withdraw')
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const swap = useSelector(bridgeRampSwapSelector)
  const walletAddress = useSelector(walletAddressSelector)
  const copmTokenInfo = useTokenInfo(COPM_TOKEN_ID_MAINNET)
  const feeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, NetworkId['celo-mainnet'])
  )
  const destinations = useSelector(bridgeRampDestinationsSelector)
  const prefill = useDirectWithdrawPrefill()
  const quote = withdraw.quote
  const destination = destinations.items.find((d) => d.id === withdrawal.destination_id)
  // The price on screen is valid for the server's TTL, counted on this device from when it
  // arrived (s3-31c); after that it must be refreshed before anything is signed (s3-31b).
  const deadline = useQuoteDeadline(
    quote ? { id: quote.id, expiresAt: quote.expires_at, createdAt: quote.created_at } : null
  )
  const secondsLeft = useSecondsLeft(deadline)
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => setRefreshing(false), [quote?.id, withdraw.status, withdraw.errorCode])
  const refreshFailed = withdraw.status === 'review' && !!withdraw.errorCode
  // Bumped by the retry on the inline notices: re-quote and re-price now.
  const [retryKey, setRetryKey] = useState(0)

  // Re-quote for the review so the calls are built on a fresh price, for
  // exactly the COPm the user typed in step 1.
  const copmAmountIn = useMemo(
    () => (withdraw.copmAmountIn ? BigInt(withdraw.copmAmountIn) : null),
    [withdraw.copmAmountIn]
  )
  const routeTokens = useWithdrawRouteTokens()
  const quoteState = useWithdrawRoute(walletAddress, copmAmountIn, routeTokens, undefined, retryKey)

  const depositOk =
    withdrawal.deposit.chain === 'eip155:42220' &&
    withdrawal.deposit.token_contract.toLowerCase() === USDC_ADDRESS_CELO.toLowerCase()

  // The address pays out anything at or above Bridge's floor; re-check the
  // estimate on the fresh Mento price so a moved rate cannot drop it below.
  const minOut = quoteState.state === 'ready' ? quoteState.quote.minOut : null
  const estimatedCop =
    minOut !== null && quote
      ? estimateWithdrawCop(
          new BigNumber(minOut.toString()).shiftedBy(-USDC_DECIMALS).toFixed(),
          quote.rate.value,
          withdrawal.fee_bps ?? 0
        )
      : null
  const floorAmount = withdrawal.deposit.minimum_destination_amount?.amount
  const minCop = floorAmount ? new BigNumber(floorAmount) : null
  const belowFloor = estimatedCop !== null && minCop !== null && estimatedCop.isLessThan(minCop)
  const outOfUsdcRange =
    minOut !== null &&
    !usdcInRange(new BigNumber(minOut.toString()).shiftedBy(-USDC_DECIMALS), range)
  const rateMoved = belowFloor || outOfUsdcRange

  const calls = useMemo(() => {
    if (quoteState.state !== 'ready' || !walletAddress || rateMoved || !depositOk) return null
    try {
      return buildWithdrawRouteCalls(quoteState.quote, walletAddress as Address)
    } catch (error) {
      if (!(error instanceof StaleQuoteError) && !(error instanceof InvalidRecipientError)) {
        Logger.warn(TAG, 'could not build withdraw calls', error)
      }
      return null
    }
  }, [quoteState, walletAddress, rateMoved, depositOk])

  const prepare = useAsyncCallback(prepareBridgeRampCalls, {
    onError: (error) => Logger.warn(TAG, 'prepare failed', error),
  })
  const backendPlan = quoteState.state === 'ready' ? quoteState.quote.backend : undefined
  useEffect(() => {
    if (
      !calls ||
      !walletAddress ||
      !copmTokenInfo ||
      quoteState.state !== 'ready' ||
      quoteState.quote.route !== 'mento'
    ) {
      prepare.reset()
      return
    }
    prepare
      .execute({
        calls,
        from: walletAddress as Address,
        spendToken: copmTokenInfo,
        spendTokenAmount: quoteState.quote.amountIn,
        feeCurrencies,
      })
      .catch((error) => Logger.warn(TAG, 'prepare rejected', error))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calls, walletAddress, copmTokenInfo?.tokenId, feeCurrencies.length, retryKey])

  // The backend route arrives priced for fees; only the on-chain market is
  // priced here.
  const prepared: PreparedTransactionsResult | undefined =
    backendPlan && calls
      ? {
          type: 'possible',
          transactions: backendPlan.transactions,
          feeCurrency: backendPlan.feeCurrency,
        }
      : prepare.result
  const { feeCurrency, estimatedFeeAmount } = getFeeCurrencyAndAmounts(prepared)
  const networkFee = networkFeeLabel(
    t,
    feeCurrency,
    estimatedFeeAmount,
    copmTokenInfo?.priceUsd ?? undefined
  )
  const costs = costsLabel(t, withdrawal.fee_bps, networkFee)
  const submitting = swap.status === 'submitting' || swap.status === 'broadcast'
  const flowId = withdrawSwapFlowId(withdrawal.id, withdraw.attemptId)
  // The last attempt for this withdrawal was sent but not confirmed (receipt
  // unknown, or the app restarted while waiting): the button only checks it.
  // The saga waits for the same transaction and never signs, so it needs no
  // fresh quote or pricing, which would fail anyway once the swap landed
  // and the COPm left. Cancelling now would lose track of a swap that may
  // still deliver.
  const receiptUnknown =
    !submitting &&
    ((swap.status === 'failed' && swap.errorCode === 'receipt_unknown' && swap.flowId === flowId) ||
      !!withdraw.swapTxHash)
  // The swap into the wallet went out but the USDC has not been sent on yet:
  // the button waits for the swap and sends it (behind the PIN).
  const transferPending =
    receiptUnknown && !!withdraw.transferUsdc && !!withdraw.swapTxHash && !withdraw.transferTxHash
  const marketBlocked =
    oracleStale && (quoteState.state !== 'ready' || quoteState.quote.route === 'mento')
  const retry = () => setRetryKey((k) => k + 1)
  const expired = secondsLeft === 0 && !receiptUnknown && !submitting
  // Never sign while a refresh is pricing new calldata: the result on screen
  // belongs to the previous quote.
  const canConfirm = receiptUnknown
    ? !submitting
    : !expired &&
      !refreshing &&
      !!calls &&
      prepared?.type === 'possible' &&
      !prepare.loading &&
      quoteState.state === 'ready' &&
      !submitting &&
      !marketBlocked

  const onRequote = () => {
    if (minOut === null || refreshing) return
    setRefreshing(true)
    dispatch(
      refreshBridgeRampWithdrawQuote({
        usdcMinOut: new BigNumber(minOut.toString()).shiftedBy(-USDC_DECIMALS).toFixed(),
        idempotencyKey: uuidv4(),
      })
    )
  }

  const onConfirm = () => {
    if (receiptUnknown) {
      if (!canConfirm) return
      dispatch(transferPending ? finishBridgeRampWithdraw() : checkBridgeRampWithdrawSwap())
      return
    }
    if (
      !canConfirm ||
      !calls ||
      prepared?.type !== 'possible' ||
      quoteState.state !== 'ready' ||
      !walletAddress
    )
      return
    const q = quoteState.quote
    dispatch(
      executeBridgeRampSwap({
        flowId,
        direction: 'copmToUsdc',
        route: q.route,
        provider: q.backend?.provider,
        amountIn: q.amountIn.toString(),
        quotedAmountOut: q.amountOut.toString(),
        quotedAt: q.quotedAt,
        // The swap pays the wallet; exactly the guaranteed USDC then goes
        // from the wallet to the address.
        recipient: walletAddress as Address,
        transferUsdc: q.minOut.toString(),
        serializablePreparedTransactions: getSerializablePreparedTransactions(
          prepared.transactions
        ),
      })
    )
  }

  return (
    <View testID="bridgeramp-review">
      {marketBlocked && quoteState.state !== 'loading' && (
        <MarketClosedNotice message={staleMessage} />
      )}
      <Text style={styles.stepTitle}>{t('rampWithdraw.review.title')}</Text>
      {expired && (
        <InLineNotification
          variant={NotificationVariant.Warning}
          title={t('rampWithdraw.review.expiredTitle')}
          description={t('rampWithdraw.review.expiredBody')}
          style={styles.notice}
          testID="bridgeramp-review-expired"
        />
      )}
      {expired && refreshFailed && !refreshing && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t('rampWithdraw.review.refreshFailed')}
          style={styles.notice}
          testID="bridgeramp-review-refresh-failed"
        />
      )}
      {quoteState.state === 'loading' && <ActivityIndicator style={styles.spinner} />}
      {quoteState.state === 'ready' && quote && (
        <ReviewCard testID="bridgeramp-review-rows">
          <ReviewRow
            label={t('rampWithdraw.youWithdraw')}
            value={copLabel(quoteState.quote.amountInWhole)}
            muted={expired}
          />
          {!!destination && (
            <ReviewRow
              label={t('rampWithdraw.arrivesAt')}
              value={destination.key_masked}
              muted={expired}
              testID="bridgeramp-review-destination"
            />
          )}
          {!!costs && (
            <ReviewRow
              label={t('rampWithdraw.review.costs')}
              value={costs}
              muted={expired}
              testID="bridgeramp-review-costs"
            />
          )}
          <ReviewDivider />
          <ReviewRow
            label={t('rampWithdraw.review.receiveApprox')}
            value={copLabel(estimatedCop ?? 0)}
            sub={
              withdrawal.settlement_time
                ? t('rampWithdraw.review.window', {
                    min: withdrawal.settlement_time.min_minutes,
                    max: withdrawal.settlement_time.max_minutes,
                  })
                : null
            }
            emphasis
            muted={expired}
            testID="bridgeramp-review-receive"
          />
        </ReviewCard>
      )}
      {quoteState.state === 'ready' && quote && (
        <Text style={styles.quoteNote} testID="bridgeramp-review-rate">
          {t('rampWithdraw.review.rateLine', { cop: copLabel(quote.rate.value) })}
        </Text>
      )}

      {quoteState.state === 'oracle-unavailable' && (
        <InLineNotification
          variant={NotificationVariant.Warning}
          description={t('bridgeramp.review.marketClosed')}
          ctaLabel={t('bridgeramp.retry')}
          onPressCta={retry}
          style={styles.noticeTop}
          testID="bridgeramp-review-market-closed"
        />
      )}
      {quoteState.state === 'error' && !receiptUnknown && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t('bridgeramp.review.quoteFailed')}
          ctaLabel={t('bridgeramp.retry')}
          onPressCta={retry}
          style={styles.noticeTop}
          testID="bridgeramp-review-quote-error"
        />
      )}
      {!!prepare.error && !prepare.loading && !receiptUnknown && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t('bridgeramp.review.prepareFailed')}
          ctaLabel={t('bridgeramp.retry')}
          onPressCta={retry}
          style={styles.noticeTop}
          testID="bridgeramp-review-prepare-error"
        />
      )}
      {!depositOk && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t('bridgeramp.review.badDeposit')}
          style={styles.noticeTop}
          testID="bridgeramp-bad-deposit"
        />
      )}
      {rateMoved && (
        <InLineNotification
          variant={NotificationVariant.Warning}
          description={
            belowFloor && minCop
              ? t('bridgeramp.review.rateMoved', { min: formatCop(minCop) })
              : t('bridgeramp.review.rateMovedUsd', {
                  min: dollarsLabel(t, range.min),
                  max: dollarsLabel(t, range.max),
                })
          }
          ctaLabel={receiptUnknown ? undefined : t('bridgeramp.review.startOver')}
          onPressCta={
            receiptUnknown
              ? undefined
              : () => {
                  dispatch(withdrawReset())
                  if (prefill) popToScreen(Screens.SelectRampProvider, { direction: 'offramp' })
                }
          }
          style={styles.noticeTop}
          testID="bridgeramp-rate-moved"
        />
      )}
      {prepared && prepared.type !== 'possible' && !receiptUnknown && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t('bridgeramp.review.notEnoughForGas')}
          style={styles.noticeTop}
          testID="bridgeramp-no-gas"
        />
      )}
      {/* Sent but not confirmed yet is in progress, not a failure: the CTA
          only checks the same transaction and never signs again. */}
      {swap.status === 'failed' && !receiptUnknown && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t(`bridgeramp.swapError.${swap.errorCode}`, {
            defaultValue: t('bridgeramp.swapError.generic'),
          })}
          style={styles.noticeTop}
          testID="bridgeramp-swap-failed"
        />
      )}
      {receiptUnknown && (
        <InLineNotification
          variant={NotificationVariant.Warning}
          description={t(
            transferPending
              ? 'bridgeramp.review.finishBody'
              : 'bridgeramp.swapError.receipt_unknown'
          )}
          style={styles.noticeTop}
          testID={transferPending ? 'bridgeramp-withdraw-finish' : 'bridgeramp-swap-unconfirmed'}
        />
      )}

      {!expired && !receiptUnknown && secondsLeft !== null && (
        <Text style={styles.countdown} testID="bridgeramp-review-countdown">
          {t('bridgeRampPay.review.expiresIn', { time: formatSecondsLeft(secondsLeft) })}
        </Text>
      )}
      {expired ? (
        <Button
          text={t('bridgeRampPay.review.requote')}
          onPress={onRequote}
          disabled={refreshing || minOut === null}
          showLoading={refreshing}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="bridgeramp-requote"
        />
      ) : (
        <Button
          text={
            transferPending
              ? t('bridgeramp.review.finishCta')
              : receiptUnknown
                ? t('bridgeramp.review.checkStatusCta')
                : quoteState.state === 'ready'
                  ? t('rampWithdraw.review.cta', {
                      amount: copLabel(quoteState.quote.amountInWhole),
                    })
                  : t('bridgeramp.review.confirmCta')
          }
          onPress={onConfirm}
          disabled={!canConfirm}
          showLoading={submitting || (!receiptUnknown && prepare.loading)}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="bridgeramp-confirm"
        />
      )}
      <Button
        text={t('bridgeramp.review.cancelCta')}
        onPress={() => {
          dispatch(withdrawReset())
          // Nothing moved: back to step 3, where the draft is still chosen.
          if (prefill) navigateBack()
        }}
        disabled={submitting || receiptUnknown}
        type={BtnTypes.SECONDARY}
        size={BtnSizes.FULL}
        style={styles.secondaryCta}
        testID="bridgeramp-cancel"
      />
    </View>
  )
}

// ---------------------------------------------------------------------------

// The network fee in the currency being withdrawn when the prices are known (review:
// "1,5% + red COP$45" / "1,5% + red US$0,01"), else in the fee token. A null copmPriceUsd
// asks for dollars.
export function networkFeeLabel(
  t: TFunction,
  feeCurrency: { symbol: string; priceUsd?: BigNumber | null } | undefined,
  amount: BigNumber | undefined,
  copmPriceUsd: BigNumber | null | undefined
): string | null {
  if (!feeCurrency || !amount) return null
  if (feeCurrency.priceUsd && copmPriceUsd === null) {
    const usd = amount.times(feeCurrency.priceUsd)
    return usdLabel(BigNumber.max(usd.decimalPlaces(2, BigNumber.ROUND_CEIL), 0.01))
  }
  if (feeCurrency.priceUsd && copmPriceUsd && copmPriceUsd.gt(0)) {
    const cop = amount.times(feeCurrency.priceUsd).dividedBy(copmPriceUsd)
    return copLabel(BigNumber.max(cop.integerValue(BigNumber.ROUND_CEIL), 1))
  }
  return `${amount.toFormat(4)} ${feeUnitLabel(t, feeCurrency.symbol)}`
}

export function costsLabel(
  t: TFunction,
  feeBps: number | null | undefined,
  networkFee: string | null
): string | null {
  const percent =
    feeBps !== null && feeBps !== undefined
      ? t('rampCommon.feePercent', { percent: new BigNumber(feeBps).dividedBy(100).toFormat() })
      : null
  if (percent && networkFee) return t('rampWithdraw.review.costsBoth', { percent, networkFee })
  if (networkFee) return t('rampWithdraw.review.costsNetwork', { networkFee })
  return percent
}

export function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  section: { marginBottom: Spacing.Regular16 },
  preparing: { alignItems: 'center', paddingVertical: Spacing.XLarge48, gap: Spacing.Regular16 },
  preparingTitle: { ...typeScale.titleSmall, color: Colors.black, textAlign: 'center' },
  stepTitle: { ...typeScale.titleSmall, color: Colors.black, marginBottom: Spacing.Small12 },
  body: { ...typeScale.bodyMedium, color: Colors.gray4, marginBottom: Spacing.Regular16 },
  notice: { marginBottom: Spacing.Regular16 },
  noticeTop: { marginTop: Spacing.Regular16 },
  label: { ...typeScale.labelSmall, color: Colors.gray4, marginBottom: Spacing.Smallest8 },
  input: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: Spacing.Smallest8,
    padding: Spacing.Small12,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
    marginTop: Spacing.Smallest8,
  },
  addInput: { flex: 1 },
  helper: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  helperError: { ...typeScale.bodySmall, color: Colors.error, marginTop: Spacing.Smallest8 },
  spinner: { marginVertical: Spacing.Regular16 },
  destination: {
    padding: Spacing.Small12,
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: Spacing.Smallest8,
    marginBottom: Spacing.Smallest8,
  },
  destinationSelected: { borderColor: Colors.black },
  destinationKey: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  destinationMeta: { ...typeScale.bodySmall, color: Colors.gray4 },
  quoteBox: {
    marginTop: Spacing.Regular16,
    padding: Spacing.Regular16,
    borderRadius: Spacing.Small12,
    backgroundColor: Colors.gray1,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: Spacing.Smallest8 },
  rowLabel: { ...typeScale.bodySmall, color: Colors.gray4 },
  rowValue: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  quoteNote: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  countdown: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Regular16 },
  fieldGap: { marginTop: Spacing.Regular16 },
  pickerValue: { ...typeScale.bodyMedium, color: Colors.black },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: Spacing.Regular16 },
  consentCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: Colors.gray3,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: Spacing.Small12,
  },
  consentCheckboxChecked: { backgroundColor: Colors.black, borderColor: Colors.black },
  consentCheckmark: { ...typeScale.labelSmall, color: Colors.white },
  consentTextBlock: { flex: 1 },
  consentLabel: { ...typeScale.bodySmall, color: Colors.black },
  consentLink: { ...typeScale.labelSmall, color: Colors.accent, marginTop: Spacing.Tiny4 },
  cta: { marginTop: Spacing.Thick24 },
  secondaryCta: { marginTop: Spacing.Small12 },
})

export default BridgeRampWithdraw
