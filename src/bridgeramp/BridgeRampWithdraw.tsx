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
import { copLabel, feeUnitLabel, formatCopBalance, usdLabel } from 'src/bridgeramp/display'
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
  WithdrawRouteState,
} from 'src/bridgeramp/withdrawRoute'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import TextButton from 'src/components/TextButton'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import {
  formatSecondsLeft,
  useQuoteDeadline,
  useSecondsLeft,
} from 'src/fiatExchanges/quoteDeadline'
import { ReviewCard, ReviewDivider, ReviewRow } from 'src/fiatExchanges/ReviewCard'
import { maskBreBKey } from 'src/fiatExchanges/withdrawDraft'
import { useDirectWithdrawPrefill } from 'src/fiatExchanges/withdrawPrefill'
import { navigateBack, popToScreen, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import PartySection from 'src/bridgeramp/party/PartySection'
import { withSupportCode } from 'src/bridgeramp/supportCode'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { pesosUnavailableText } from 'src/fiatExchanges/pesosUnavailable'
import { rampLossMoneyLabel, rampPriceRefusalText } from 'src/bridgeramp/priceRefusal'
import {
  acceptRampLoss,
  rampLossChanged,
  unacceptRampLoss,
  useRampAcceptedLoss,
} from 'src/bridgeramp/lossAcceptance'
import { LossCheck, LossNotice, lossAmountLabel } from 'src/swap/LossAcceptance'
import { DetailLine, lossRowLabel, ReviewDetails } from 'src/swap/ReviewDetails'
import { SWAP_LOSS_TIERS } from 'src/swap/priceLimits'
import { offerAtQuoteCost, showsPriceCost } from 'src/swap/quoteGuards'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { compact, isCompactScreen } from 'src/styles/screenSize'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { NetworkId } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { PreparedTransactionsResult, getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { clientLimitCopyForCode } from 'src/tucopramp/clientLimits'
import { isIdentityRateLimited, useIdentityLimitLock } from 'src/tucopramp/identityLimit'
import IdentityLimitNotice from 'src/tucopramp/IdentityLimitNotice'
import { serviceErrorCopy } from 'src/tucopramp/serviceErrors'
import networkConfig, { COPM_TOKEN_ID_MAINNET } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'
import { formatPesos } from 'src/utils/numberFormat'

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
  const lossKey = withdrawLossKey(amountIn)
  const acceptedLoss = useRampAcceptedLoss(lossKey)
  const quoteState = useWithdrawRoute(
    walletAddress,
    amountIn,
    routeTokens,
    undefined,
    undefined,
    acceptedLoss?.totalBps
  )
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
  const startLocked = useIdentityLimitLock('direct')
  const canContinue =
    partyReady &&
    !!selectedDestination &&
    quoteState.state === 'ready' &&
    !outOfRange &&
    !exceedsBalance &&
    !marketBlocked &&
    withdraw.status !== 'creating' &&
    !startLocked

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
    marketBlocked &&
    quoteState.state !== 'idle' &&
    quoteState.state !== 'loading' &&
    quoteState.state !== 'price-refused'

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
            min: usdLabel(range.min),
            max: usdLabel(range.max),
            minCop: copLabel(
              quoteState.quote.copPerUsd.times(range.min).integerValue(BigNumber.ROUND_CEIL)
            ),
            maxCop: copLabel(
              quoteState.quote.copPerUsd.times(range.max).integerValue(BigNumber.ROUND_FLOOR)
            ),
          })}
        </Text>
      )}
      {exceedsBalance && (
        <Text style={styles.helperError} testID="bridgeramp-insufficient">
          {t('bridgeramp.insufficientBalance', {
            balance: formatCopBalance(copmTokenInfo?.balance ?? 0),
          })}
        </Text>
      )}

      {quoteState.state === 'loading' && <ActivityIndicator style={styles.spinner} />}
      {quoteState.state === 'ready' && (
        <View style={styles.quoteBox} testID="bridgeramp-quote">
          <Row
            label={t('bridgeramp.offramp.quoteIn')}
            value={copLabel(quoteState.quote.amountInWhole)}
          />
          <Row
            label={t('bridgeramp.offramp.quoteOut')}
            value={usdLabel(quoteState.quote.amountOutWhole)}
          />
          <Row
            label={t('bridgeramp.rateLabel')}
            value={t('bridgeramp.units.rate', { rate: formatPesos(quoteState.quote.copPerUsd) })}
          />
          <Text style={styles.quoteNote}>{t('bridgeramp.quoteNote')}</Text>
        </View>
      )}
      {quoteState.state === 'error' && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={pesosUnavailableText(t, 'offramp')}
          style={styles.notice}
        />
      )}
      <WithdrawLossAccept
        quoteState={quoteState}
        lossKey={lossKey}
        onTryUpTo={(max) => setAmountCop(max.toFixed(0, BigNumber.ROUND_DOWN))}
      />
      {quoteState.state === 'price-refused' && !quoteState.offer && (
        <InLineNotification
          variant={NotificationVariant.Warning}
          description={rampPriceRefusalText(t, quoteState.refusal, {
            hasTryUpTo: !!quoteState.maxAmount,
          })}
          ctaLabel={
            quoteState.maxAmount
              ? t('swapFlow.amount.tryUpTo', { amount: copLabel(quoteState.maxAmount) })
              : undefined
          }
          onPressCta={
            quoteState.maxAmount
              ? () => setAmountCop(quoteState.maxAmount!.toFixed(0, BigNumber.ROUND_DOWN))
              : undefined
          }
          style={styles.notice}
          testID="bridgeramp-price-refused"
        />
      )}
      {withdraw.status === 'start_failed' && (
        <InLineNotification
          variant={
            isIdentityRateLimited(withdraw.errorCode)
              ? NotificationVariant.Warning
              : NotificationVariant.Error
          }
          description={withSupportCode(
            t,
            startErrorCopy(t, withdraw, range),
            withdraw.errorRequestId
          )}
          style={styles.noticeTop}
          testID="bridgeramp-start-failed"
        />
      )}
      <IdentityLimitNotice
        group="direct"
        hidden={withdraw.status === 'start_failed' && isIdentityRateLimited(withdraw.errorCode)}
        style={styles.noticeTop}
      />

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
          minUsd: usdLabel(withdraw.errorMinimumUsd),
        })
      : null) ??
    t(`bridgeramp.withdraw.startError.${withdraw.errorCode}`, {
      defaultValue: t('bridgeramp.withdraw.startFailed', { code: withdraw.errorCode }),
      min: copLabel(
        new BigNumber(
          withdraw.withdrawal?.deposit.minimum_destination_amount?.amount ?? 0
        ).integerValue(BigNumber.ROUND_CEIL)
      ),
      minUsd: usdLabel(range.min),
      maxUsd: usdLabel(range.max),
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
  const [retryKey, setRetryKey] = useState(0)
  const lossKey = withdrawLossKey(amountIn)
  const acceptedLoss = useRampAcceptedLoss(lossKey)
  const quoteState = useWithdrawRoute(
    walletAddress,
    amountIn,
    routeTokens,
    undefined,
    retryKey,
    acceptedLoss?.totalBps
  )
  const usdcMinOutWhole =
    quoteState.state === 'ready'
      ? new BigNumber(quoteState.quote.minOut.toString()).shiftedBy(-USDC_DECIMALS)
      : null
  const marketBlocked =
    oracleStale && (quoteState.state !== 'ready' || quoteState.quote.route === 'mento')
  // No route priced these Pesos: the user's rule is the same text whatever the reason.
  const pesosUnpriced =
    quoteState.state === 'error' ||
    quoteState.state === 'oracle-unavailable' ||
    quoteState.state === 'price-refused' ||
    (marketBlocked && quoteState.state !== 'idle' && quoteState.state !== 'loading')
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

  const blocked = pesosUnpriced || outOfRange || exceedsBalance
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
              balance: formatCopBalance(copmTokenInfo?.balance ?? 0),
            })
          : outOfRange && quoteState.state === 'ready'
            ? t('bridgeramp.amountOutOfRangeUsd', {
                min: usdLabel(range.min),
                max: usdLabel(range.max),
                minCop: copLabel(
                  quoteState.quote.copPerUsd.times(range.min).integerValue(BigNumber.ROUND_CEIL)
                ),
                maxCop: copLabel(
                  quoteState.quote.copPerUsd.times(range.max).integerValue(BigNumber.ROUND_FLOOR)
                ),
              })
            : quoteState.state === 'price-refused'
              ? rampPriceRefusalText(t, quoteState.refusal)
              : marketBlocked && staleMessage
                ? staleMessage
                : pesosUnavailableText(t, 'offramp')
    const amountRefused = withdraw.status !== 'start_failed' && quoteState.state === 'price-refused'
    const retryQuote =
      withdraw.status !== 'start_failed' &&
      !exceedsBalance &&
      !outOfRange &&
      pesosUnpriced &&
      !amountRefused
    const lossOffered = amountRefused && quoteState.state === 'price-refused' && !!quoteState.offer
    return (
      <RetirarStartFailed
        reason={reason}
        requestId={withdraw.status === 'start_failed' ? withdraw.errorRequestId : null}
        onRetry={retryQuote ? () => setRetryKey((k) => k + 1) : undefined}
        amountRefused={amountRefused}
        loss={
          lossOffered ? <WithdrawLossAccept quoteState={quoteState} lossKey={lossKey} /> : undefined
        }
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

function withdrawLossKey(amountIn: bigint | null) {
  return amountIn === null ? null : `withdraw:${amountIn.toString()}`
}

// Over 5% the person may accept the loss for this amount (up to 15%): the
// notice and the checkbox, then the accepted quote with the box ticked.
function WithdrawLossAccept({
  quoteState,
  lossKey,
  onTryUpTo,
}: {
  quoteState: WithdrawRouteState
  lossKey: string | null
  onTryUpTo?: (max: BigNumber) => void
}) {
  const { t } = useTranslation()
  const copmToken = useTokenInfo(COPM_TOKEN_ID_MAINNET)
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  const accepted = useRampAcceptedLoss(lossKey)
  const offer = quoteState.state === 'price-refused' ? quoteState.offer : null
  const maxAmount = quoteState.state === 'price-refused' ? quoteState.maxAmount : null
  // Refused again after accepting: the price moved, so the person decides again.
  useEffect(() => {
    if (offer && accepted && lossKey) unacceptRampLoss(lossKey)
  }, [offer])
  if (!lossKey) return null
  if (offer) {
    return (
      <View style={styles.lossBlock}>
        <LossNotice
          offer={offer}
          changed={rampLossChanged(lossKey, offer)}
          sellToken={copmToken}
          buyToken={usdcToken}
          testID="withdraw-loss-notice"
        />
        <LossCheck
          offer={offer}
          accepted={false}
          sellToken={copmToken}
          buyToken={usdcToken}
          tryUpTo={
            onTryUpTo && maxAmount
              ? {
                  label: t('swapFlow.amount.tryUpTo', { amount: copLabel(maxAmount) }),
                  onPress: () => onTryUpTo(maxAmount),
                }
              : undefined
          }
          onAccept={(next) => acceptRampLoss(lossKey, next)}
          onUnaccept={() => unacceptRampLoss(lossKey)}
          testID="withdraw-loss"
        />
      </View>
    )
  }
  // As in Cambiar: once the price is back at 5% or less there is nothing to accept.
  const priceCost = quoteState.state === 'ready' ? quoteState.quote.priceCost : null
  const stillOverStop =
    !!priceCost && new BigNumber(priceCost.percent).gt(SWAP_LOSS_TIERS.acceptPercent)
  if (quoteState.state === 'ready' && accepted && stillOverStop) {
    return (
      <View style={styles.lossBlock}>
        <LossCheck
          offer={offerAtQuoteCost(accepted, quoteState.quote.priceCost)}
          accepted
          sellToken={copmToken}
          buyToken={usdcToken}
          onAccept={(next) => acceptRampLoss(lossKey, next)}
          onUnaccept={() => unacceptRampLoss(lossKey)}
          testID="withdraw-loss"
        />
      </View>
    )
  }
  return null
}

// A start the service refused, or one the app cannot ask for now. The way out keeps the draft:
// back to step 3 (the other service) or to step 1 (the amount).
export function RetirarStartFailed({
  reason,
  requestId,
  onRetry,
  amountRefused = false,
  loss,
}: {
  reason: string
  requestId?: string | null
  onRetry?: () => void
  // The amount itself was refused: the same amount would be refused again.
  amountRefused?: boolean
  // A loss the person may accept, shown instead of the reason.
  loss?: React.ReactNode
}) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const p2pShown = getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
  const leave = (go: () => void) => {
    dispatch(withdrawReset())
    go()
  }
  const changeAmount = () =>
    leave(() => popToScreen(Screens.SelectRampProvider, { direction: 'offramp' }))
  return (
    <View testID="withdraw-start-failed">
      <Text style={styles.stepTitle}>
        {t(loss ? 'rampWithdraw.start.lossTitle' : 'rampWithdraw.start.failedTitle')}
      </Text>
      {loss ?? (
        <Text style={styles.body} testID="withdraw-start-failed-reason">
          {reason}
        </Text>
      )}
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
      {/* Two actions at most. The main one is the one that works: P2P TuCOP, else Reintentar.
          With P2P TuCOP shown, back already changes the amount. */}
      {!!onRetry && (
        <Button
          text={t('bridgeramp.retry')}
          onPress={onRetry}
          type={p2pShown ? BtnTypes.SECONDARY : BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={p2pShown ? styles.secondaryCta : styles.cta}
          testID="withdraw-start-failed-retry"
        />
      )}
      {amountRefused && p2pShown && (
        <Button
          text={t('rampWithdraw.method.changeAmount')}
          onPress={changeAmount}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.secondaryCta}
          testID="withdraw-start-failed-amount"
        />
      )}
      {!p2pShown &&
        (onRetry ? (
          <TextButton
            onPress={changeAmount}
            style={styles.link}
            containerStyle={styles.linkContainer}
            testID="withdraw-start-failed-amount"
          >
            {t('rampWithdraw.method.changeAmount')}
          </TextButton>
        ) : (
          <Button
            text={t('rampWithdraw.method.changeAmount')}
            onPress={changeAmount}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            style={styles.cta}
            testID="withdraw-start-failed-amount"
          />
        ))}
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
  const usdcTokenInfo = useTokenInfo(networkConfig.usdcTokenId)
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
  const lossKey = withdrawLossKey(copmAmountIn)
  const acceptedLoss = useRampAcceptedLoss(lossKey)
  const quoteState = useWithdrawRoute(
    walletAddress,
    copmAmountIn,
    routeTokens,
    undefined,
    retryKey,
    acceptedLoss?.totalBps
  )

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
  // A loss still to accept has no quote behind it: the rows come from the offer, so the
  // person sees what they withdraw, what it costs and about what arrives before deciding.
  const shownOffer = quoteState.state === 'price-refused' ? quoteState.offer : null
  const readyCost =
    quoteState.state === 'ready' && showsPriceCost(quoteState.quote.priceCost)
      ? quoteState.quote.priceCost
      : null
  const rowsCop =
    quoteState.state === 'ready'
      ? estimatedCop
      : shownOffer?.receive && quote
        ? estimateWithdrawCop(shownOffer.receive, quote.rate.value, withdrawal.fee_bps ?? 0)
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

  const cancelReview = () => {
    dispatch(withdrawReset())
    // Nothing moved: back to step 3, where the draft is still chosen. From the home card
    // there is no draft, so a new withdrawal starts at Retirar.
    if (prefill) navigateBack()
    else replace(Screens.SelectRampProvider, { direction: 'offramp' })
  }

  const startOver = () => {
    dispatch(withdrawReset())
    // From the home card there is no draft: a new withdrawal starts at Retirar.
    if (prefill) popToScreen(Screens.SelectRampProvider, { direction: 'offramp' })
    else replace(Screens.SelectRampProvider, { direction: 'offramp' })
  }

  return (
    <View testID="bridgeramp-review">
      {marketBlocked && quoteState.state !== 'loading' && quoteState.state !== 'price-refused' && (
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
      {(quoteState.state === 'ready' || (!!shownOffer && !receiptUnknown)) && quote && (
        <ReviewCard testID="bridgeramp-review-rows">
          <ReviewRow
            label={t('rampWithdraw.youWithdraw')}
            value={copLabel(
              quoteState.state === 'ready'
                ? quoteState.quote.amountInWhole
                : new BigNumber(withdraw.copmAmountIn ?? 0).shiftedBy(-COPM_DECIMALS)
            )}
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
          {rowsCop !== null && <ReviewDivider />}
          {rowsCop !== null && (
            <ReviewRow
              label={t('rampWithdraw.review.receiveApprox')}
              value={copLabel(rowsCop)}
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
          )}
          {readyCost && (
            <ReviewRow
              label={t('swapFlow.review.loss')}
              value={lossRowLabel(t, readyCost)}
              muted={expired}
              testID="bridgeramp-review-price-cost"
            />
          )}
          {!!shownOffer && (
            <ReviewRow
              label={t('swapFlow.review.loss')}
              value={lossRowLabel(t, shownOffer)}
              muted={expired}
              testID="bridgeramp-review-price-cost"
            />
          )}
          <ReviewDetails
            unmeasured={quoteState.state === 'ready' && !readyCost}
            testID="bridgeramp-review-details"
          >
            {readyCost && (
              <DetailLine
                label={t('swapFlow.review.lossAmount')}
                value={rampLossMoneyLabel(t, readyCost)}
                testID="bridgeramp-review-loss-amount"
              />
            )}
            {!!shownOffer && (
              <DetailLine
                label={t('swapFlow.review.lossAmount')}
                value={lossAmountLabel(shownOffer, copmTokenInfo, usdcTokenInfo)}
                testID="bridgeramp-review-loss-amount"
              />
            )}
            {!!costs && (
              <DetailLine
                label={t('swapFlow.review.rampCosts')}
                value={costs}
                testID="bridgeramp-review-costs"
              />
            )}
          </ReviewDetails>
        </ReviewCard>
      )}
      {(quoteState.state === 'ready' || (!!shownOffer && !receiptUnknown)) && quote && (
        <Text style={styles.quoteNote} testID="bridgeramp-review-rate">
          {t('rampWithdraw.review.rateLine', { cop: copLabel(quote.rate.value) })}
        </Text>
      )}

      {quoteState.state === 'oracle-unavailable' && (
        <InLineNotification
          variant={NotificationVariant.Warning}
          description={pesosUnavailableText(t, 'offramp')}
          ctaLabel={t('bridgeramp.retry')}
          onPressCta={retry}
          style={styles.noticeTop}
          testID="bridgeramp-review-market-closed"
        />
      )}
      {!receiptUnknown && <WithdrawLossAccept quoteState={quoteState} lossKey={lossKey} />}
      {quoteState.state === 'price-refused' && !quoteState.offer && !receiptUnknown && (
        <InLineNotification
          variant={NotificationVariant.Warning}
          description={rampPriceRefusalText(t, quoteState.refusal)}
          ctaLabel={t('bridgeramp.review.startOver')}
          onPressCta={startOver}
          style={styles.noticeTop}
          testID="bridgeramp-review-price-refused"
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
              ? t('bridgeramp.review.rateMoved', {
                  min: copLabel(new BigNumber(minCop).integerValue(BigNumber.ROUND_CEIL)),
                })
              : t('bridgeramp.review.rateMovedUsd', {
                  min: usdLabel(range.min),
                  max: usdLabel(range.max),
                })
          }
          ctaLabel={receiptUnknown ? undefined : t('bridgeramp.review.startOver')}
          onPressCta={receiptUnknown ? undefined : startOver}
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
      {isCompactScreen ? (
        <TextButton
          onPress={cancelReview}
          disabled={submitting || receiptUnknown}
          style={styles.cancelLink}
          containerStyle={styles.cancelLinkContainer}
          testID="bridgeramp-cancel"
        >
          {t('bridgeramp.review.cancelCta')}
        </TextButton>
      ) : (
        <Button
          text={t('bridgeramp.review.cancelCta')}
          onPress={cancelReview}
          disabled={submitting || receiptUnknown}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.secondaryCta}
          testID="bridgeramp-cancel"
        />
      )}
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
  return `${feeCurrency.symbol === 'COPm' ? amount.toFormat(0, BigNumber.ROUND_CEIL) : amount.toFormat(4)} ${feeUnitLabel(t, feeCurrency.symbol)}`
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
  lossBlock: { gap: Spacing.Small12, marginBottom: Spacing.Regular16 },
  label: { ...typeScale.labelSmall, color: Colors.gray4, marginBottom: Spacing.Smallest8 },
  input: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: Spacing.Smallest8,
    padding: Spacing.Small12,
  },
  // Small phones: Agregar goes under the field instead of being pushed off the edge.
  addRow: {
    flexDirection: compact('row', 'column'),
    alignItems: compact('center', 'flex-end'),
    gap: Spacing.Smallest8,
    marginTop: Spacing.Smallest8,
  },
  addInput: compact({ flex: 1 }, { alignSelf: 'stretch' }),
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
  cta: { marginTop: Spacing.Thick24 },
  secondaryCta: { marginTop: Spacing.Small12 },
  cancelLink: { textAlign: 'center' },
  cancelLinkContainer: { alignSelf: 'center', paddingVertical: Spacing.Smallest8 },
  link: { ...typeScale.labelSemiBoldSmall, color: Colors.primary },
  linkContainer: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
    marginTop: Spacing.Small12,
  },
})

export default BridgeRampWithdraw
