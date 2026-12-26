import BigNumber from 'bignumber.js'
import type { TFunction } from 'i18next'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useAsyncCallback } from 'react-async-hook'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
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
  copLabel,
  digitalPesosLabel,
  dollarsLabel,
  feeUnitLabel,
  formatCop,
} from 'src/bridgeramp/display'
import { usdcInRange, useUsdcRange } from 'src/bridgeramp/limits'
import { COPM_DECIMALS, USDC_ADDRESS_CELO, USDC_DECIMALS } from 'src/bridgeramp/mentoRouter'
import DirectWithdrawStatus from 'src/bridgeramp/DirectWithdrawStatus'
import { prepareBridgeRampCalls } from 'src/bridgeramp/prepare'
import {
  checkBridgeRampWithdrawSwap,
  estimateWithdrawCop,
  executeBridgeRampSwap,
  fetchBridgeRampDestinations,
  fetchBridgeRampParty,
  finishBridgeRampWithdraw,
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
import TextButton from 'src/components/TextButton'
import {
  formatSecondsLeft,
  useQuoteDeadline,
  useSecondsLeft,
} from 'src/fiatExchanges/quoteDeadline'
import { ReviewCard, ReviewDivider, ReviewRow } from 'src/fiatExchanges/ReviewCard'
import { useDirectWithdrawPrefill } from 'src/fiatExchanges/withdrawPrefill'
import { navigateBack } from 'src/navigator/NavigationService'
import PartySection from 'src/bridgeramp/party/PartySection'
import { withSupportCode } from 'src/bridgeramp/supportCode'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { NetworkId } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { PreparedTransactionsResult, getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { clientLimitCopyForCode } from 'src/tucopramp/clientLimits'
import { serviceErrorCopy } from 'src/tucopramp/serviceErrors'
import { COPM_TOKEN_ID_MAINNET } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

const TAG = 'bridgeramp/BridgeRampWithdraw'

export { default as PartySection } from 'src/bridgeramp/party/PartySection'
export { withSupportCode } from 'src/bridgeramp/supportCode'

// A Bre-B key is a phone, a document, an email or an alphanumeric key; the
// server validates for real, this only stops obvious typos.
const BRE_B_KEY_MIN_LENGTH = 6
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

  const prefill = useDirectWithdrawPrefill()
  const [amountCop, setAmountCop] = useState(() =>
    prefill?.currency === 'pesos'
      ? new BigNumber(prefill.amount).integerValue(BigNumber.ROUND_DOWN).toFixed(0)
      : ''
  )
  const [selectedDestinationId, setSelectedDestinationId] = useState<string | null>(
    prefill?.currency === 'pesos' ? prefill.destinationId : null
  )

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

  // Opened from Retirar with the amount and a verified key already chosen: show them, do not
  // ask again. A key that is no longer verified falls back to the full form.
  const prefilledPesos = prefill?.currency === 'pesos'
  const prefilledDestination = prefilledPesos
    ? verifiedDestinations.find((d) => d.id === prefill.destinationId)
    : undefined
  const waitingPrefill =
    prefilledPesos && (destinations.status === 'idle' || destinations.status === 'loading')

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
      {partyReady && prefilledDestination ? (
        <PrefilledWithdraw
          amount={copLabel(amountNum)}
          destination={prefilledDestination.key_masked}
        />
      ) : partyReady && waitingPrefill ? (
        <ActivityIndicator style={styles.spinner} testID="bridgeramp-prefill-loading" />
      ) : (
        <>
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
        </>
      )}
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
            clientLimitCopyForCode(t, withdraw.errorCode, 'withdraw') ??
              serviceErrorCopy(t, withdraw.errorCode) ??
              (withdraw.errorCode === 'amount_below_minimum' && withdraw.errorMinimumUsd
                ? t('bridgeramp.withdraw.startError.amount_below_minimum_usd', {
                    minUsd: dollarsLabel(t, withdraw.errorMinimumUsd),
                  })
                : null) ??
              t(`bridgeramp.withdraw.startError.${withdraw.errorCode}`, {
                defaultValue: t('bridgeramp.withdraw.startFailed', { code: withdraw.errorCode }),
                min: formatCop(
                  withdraw.withdrawal?.deposit.minimum_destination_amount?.amount ?? 0
                ),
                minUsd: dollarsLabel(t, range.min),
                maxUsd: dollarsLabel(t, range.max),
              }),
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
      <Text style={styles.body}>{t('rampWithdraw.review.subtitle')}</Text>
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
            sub={t('rampWithdraw.review.fromPesos')}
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
          {withdrawal.fee_bps !== null && withdrawal.fee_bps !== undefined && (
            <ReviewRow
              label={t('rampCommon.fee')}
              value={t('rampCommon.feePercent', {
                percent: new BigNumber(withdrawal.fee_bps).dividedBy(100).toFormat(),
              })}
              muted={expired}
            />
          )}
          <ReviewRow
            label={t('rampCommon.dollarPrice')}
            value={t('rampCommon.dollarPriceValue', { cop: copLabel(quote.rate.value) })}
            sub={t('rampWithdraw.review.pesosToDollars')}
            muted={expired}
            testID="bridgeramp-review-rate"
          />
          {feeCurrency && estimatedFeeAmount && (
            <ReviewRow
              label={t('rampCommon.networkFee')}
              value={`${estimatedFeeAmount.toFormat(4)} ${feeUnitLabel(t, feeCurrency.symbol)}`}
              sub={t('rampWithdraw.review.feeApart')}
              muted={expired}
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
      <Text style={styles.quoteNote}>{t('bridgeramp.review.note')}</Text>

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
          onPressCta={receiptUnknown ? undefined : () => dispatch(withdrawReset())}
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
        onPress={() => dispatch(withdrawReset())}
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

// What Retirar already chose, with a way back to change it there.
export function PrefilledWithdraw({
  amount,
  destination,
}: {
  amount: string
  destination: string
}) {
  const { t } = useTranslation()
  return (
    <View style={styles.quoteBox} testID="withdraw-prefilled">
      <Row label={t('rampWithdraw.youWithdraw')} value={amount} />
      <Row label={t('rampWithdraw.arrivesAt')} value={destination} />
      <TextButton
        onPress={navigateBack}
        style={styles.prefilledLink}
        testID="withdraw-prefilled-change"
      >
        {t('bridgeramp.prefilled.change')}
      </TextButton>
    </View>
  )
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
  prefilledLink: { ...typeScale.labelSemiBoldSmall, color: Colors.primary },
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
  cta: { marginTop: Spacing.Thick24 },
  secondaryCta: { marginTop: Spacing.Small12 },
})

export default BridgeRampWithdraw
