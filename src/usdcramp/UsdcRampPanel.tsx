import BigNumber from 'bignumber.js'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import { v4 as uuidv4 } from 'uuid'
import { partyCanTransact } from 'src/bridgeramp/api'
import {
  DestinationSection,
  PartySection,
  RetirarKeyCheck,
  RetirarPreparing,
  RetirarStartFailed,
  costsLabel,
  networkFeeLabel,
  withSupportCode,
} from 'src/bridgeramp/BridgeRampWithdraw'
import DirectWithdrawStatus from 'src/bridgeramp/DirectWithdrawStatus'
import { copLabel, dollarsBalanceLabel, dollarsLabel, usdLabel } from 'src/bridgeramp/display'
import { usdcInRange, useUsdcRange } from 'src/bridgeramp/limits'
import { USDC_DECIMALS } from 'src/bridgeramp/mentoRouter'
import {
  fetchBridgeRampDestinations,
  fetchBridgeRampParty,
  pollBridgeRampWithdrawal,
  refreshBridgeRampWithdrawQuote,
  startBridgeRampWithdraw,
} from 'src/bridgeramp/saga'
import {
  bridgeRampDestinationsSelector,
  bridgeRampPartySelector,
  bridgeRampSwapSelector,
  bridgeRampWithdrawSelector,
} from 'src/bridgeramp/selectors'
import { BridgeRampWithdrawStatus, withdrawReset } from 'src/bridgeramp/slice'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import {
  formatSecondsLeft,
  useQuoteDeadline,
  useSecondsLeft,
} from 'src/fiatExchanges/quoteDeadline'
import { ReviewCard, ReviewDivider, ReviewRow } from 'src/fiatExchanges/ReviewCard'
import { useDirectWithdrawPrefill } from 'src/fiatExchanges/withdrawPrefill'
import { navigateBack, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { usePrepareSendTransactions } from 'src/send/usePrepareSendTransactions'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { clientLimitCopyForCode } from 'src/tucopramp/clientLimits'
import IdentityLimitNotice from 'src/tucopramp/IdentityLimitNotice'
import { isIdentityRateLimited, useIdentityLimitLock } from 'src/tucopramp/identityLimit'
import { serviceErrorCopy } from 'src/tucopramp/serviceErrors'
import { useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { sendUsdcToBridgeWithdrawal, usdcToBaseUnits } from 'src/usdcramp/saga'
import {
  DECIMAL_SEPARATOR,
  GROUPING_SEPARATOR,
  normalizeTypedDecimal,
} from 'src/utils/numberFormat'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

// The field shows Colombian format ("1.500,25"); the state keeps a plain machine
// string ("1500.25") that usdcToBaseUnits reads.
function amountDisplay(machine: string) {
  if (!machine) return ''
  const [whole, ...rest] = machine.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, GROUPING_SEPARATOR)
  return rest.length ? `${grouped}${DECIMAL_SEPARATOR}${rest.join('')}` : grouped
}

function amountFromDisplay(display: string) {
  const cleaned = display.replace(new RegExp(`[^0-9${DECIMAL_SEPARATOR}]`, 'g'), '')
  const [whole, ...rest] = cleaned.split(DECIMAL_SEPARATOR)
  if (!rest.length) return whole
  return `${whole || '0'}.${rest.join('').slice(0, USDC_DECIMALS)}`
}

// Withdraw dollars (USDC on Celo) with TuCOP Ramp's On/Off Ramp service, without
// converting through Mento (deposits in dollars go through DepositKey). Same party, keys and Bre-B
// account as the COPm flow: BridgeRampFlow shows this panel when the user picks
// dollars instead of digital pesos. It spends the user's own USDC, so it does
// not depend on the COPm oracle.
function UsdcRampPanel() {
  return <UsdcWithdraw />
}

// Statuses in which nothing was signed yet (or everything is over), so leaving
// the screen can drop the operation.
const RESETTABLE: ReadonlySet<BridgeRampWithdrawStatus> = new Set([
  'start_failed',
  'review',
  'completed',
  'failed',
])

function usePartyReady() {
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  const ready = party.status === 'loaded' && !!party.value && partyCanTransact(party.value)
  useEffect(() => {
    dispatch(fetchBridgeRampParty())
  }, [])
  return ready
}

// ---------------------------------------------------------------------------
// Withdraw: USDC -> pesos to the user's own Bre-B key
// ---------------------------------------------------------------------------

function UsdcWithdraw() {
  const dispatch = useDispatch()
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const swap = useSelector(bridgeRampSwapSelector)
  const partyReady = usePartyReady()
  const prefill = useDirectWithdrawPrefill()

  useEffect(() => {
    if (withdraw.status === 'awaiting_payout' && withdraw.withdrawal) {
      dispatch(pollBridgeRampWithdrawal({ withdrawalId: withdraw.withdrawal.id }))
    }
  }, [])

  useEffect(() => {
    if (partyReady) dispatch(fetchBridgeRampDestinations())
  }, [partyReady])

  const statusRef = useRef(withdraw.status)
  statusRef.current = withdraw.status
  const swapStatusRef = useRef(swap.status)
  swapStatusRef.current = swap.status
  useEffect(
    () => () => {
      const sending =
        swapStatusRef.current === 'submitting' || swapStatusRef.current === 'broadcast'
      if (RESETTABLE.has(statusRef.current) && !sending) dispatch(withdrawReset())
    },
    []
  )

  if (!partyReady) return <PartySection />
  if (withdraw.status === 'review' && withdraw.withdrawal) return <UsdcReviewStep />
  if (
    withdraw.status === 'awaiting_payout' ||
    withdraw.status === 'completed' ||
    withdraw.status === 'failed'
  ) {
    return <DirectWithdrawStatus currency="dollars" testIDPrefix="usdcramp" />
  }
  if (prefill?.currency === 'dollars') return <UsdcRetirarStart />
  return <UsdcAmountStep />
}

function usdcStartErrorCopy(
  t: ReturnType<typeof useTranslation>['t'],
  withdraw: ReturnType<typeof bridgeRampWithdrawSelector>,
  range: { min: BigNumber.Value; max: BigNumber.Value }
) {
  return (
    clientLimitCopyForCode(t, withdraw.errorCode, 'withdraw') ??
    serviceErrorCopy(t, withdraw.errorCode) ??
    t(`usdcRamp.startErrors.${withdraw.errorCode}`, {
      defaultValue: t('usdcRamp.startErrors.generic', {
        code: withdraw.errorCode ?? 'unknown',
      }),
      minUsd: dollarsLabel(t, range.min),
      maxUsd: dollarsLabel(t, range.max),
    })
  )
}

// Step 4 of Retirar in Dollars: same as the pesos one, without a swap to price.
function UsdcRetirarStart() {
  const range = useUsdcRange('withdraw')
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const prefill = useDirectWithdrawPrefill()
  const destinations = useSelector(bridgeRampDestinationsSelector)
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const usdc = useTokenInfo(networkConfig.usdcTokenId)
  const started = useRef(false)

  const baseUnits = usdcToBaseUnits(prefill?.amount ?? '')
  const whole = baseUnits ? new BigNumber(baseUnits).shiftedBy(-USDC_DECIMALS) : null
  const exceedsBalance = !!whole && whole.isGreaterThan(usdc?.balance ?? 0)
  const outOfRange = !!whole && !usdcInRange(whole, range)
  const verified = destinations.items.filter(
    (d) => d.ownership === 'first_party' && d.status === 'verified'
  )
  const registeredId =
    destinations.registering.status === 'idle' ? destinations.registering.destinationId : null
  const destination =
    verified.find((d) => d.id === prefill?.destinationId) ??
    (prefill?.breBKey ? verified.find((d) => d.id === registeredId) : undefined)
  const destinationsLoading = destinations.status === 'idle' || destinations.status === 'loading'
  const blocked = !baseUnits || outOfRange || exceedsBalance
  const canStart = !!destination && !blocked && withdraw.status === 'idle'

  useEffect(() => {
    if (!canStart || started.current || !destination || !baseUnits) return
    started.current = true
    dispatch(
      startBridgeRampWithdraw({
        destinationId: destination.id,
        copmAmountIn: baseUnits,
        usdcMinOut: new BigNumber(baseUnits).shiftedBy(-USDC_DECIMALS).toFixed(),
        idempotencyKey: uuidv4(),
        currency: 'dollars',
      })
    )
  }, [canStart])

  if (withdraw.status === 'start_failed' || blocked) {
    const reason =
      withdraw.status === 'start_failed'
        ? usdcStartErrorCopy(t, withdraw, range)
        : exceedsBalance
          ? t('usdcRamp.exceedsBalance')
          : t('usdcRamp.outOfRange', {
              min: dollarsLabel(t, range.min),
              max: dollarsLabel(t, range.max),
            })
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
  if (!destination && !destinationsLoading) {
    return <RetirarStartFailed reason={t('rampWithdraw.method.directNeedsVerifiedKey')} />
  }
  return <RetirarPreparing />
}

function UsdcAmountStep() {
  const range = useUsdcRange('withdraw')
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const destinations = useSelector(bridgeRampDestinationsSelector)
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const usdc = useTokenInfo(networkConfig.usdcTokenId)
  const [amount, setAmount] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const verified = destinations.items.filter(
    (d) => d.ownership === 'first_party' && d.status === 'verified'
  )
  const selected =
    verified.find((d) => d.id === selectedId) ?? (verified.length === 1 ? verified[0] : undefined)
  const baseUnits = usdcToBaseUnits(amount.replace(/\.$/, ''))
  const balance = usdc?.balance ?? new BigNumber(0)
  const exceedsBalance =
    !!baseUnits && new BigNumber(baseUnits).shiftedBy(-USDC_DECIMALS).isGreaterThan(balance)
  const outOfRange =
    !!baseUnits && !usdcInRange(new BigNumber(baseUnits).shiftedBy(-USDC_DECIMALS), range)
  const creating = withdraw.status === 'creating'
  const startLocked = useIdentityLimitLock('direct')
  const canContinue =
    !!selected && !!baseUnits && !outOfRange && !exceedsBalance && !creating && !startLocked

  const onContinue = () => {
    if (!canContinue || !selected || !baseUnits) return
    dispatch(
      startBridgeRampWithdraw({
        destinationId: selected.id,
        // The Bridge withdraw state keeps the funding amount here; for this
        // flow it is USDC base units, sent as is by sendUsdcToBridgeWithdrawal.
        copmAmountIn: baseUnits,
        usdcMinOut: new BigNumber(baseUnits).shiftedBy(-USDC_DECIMALS).toFixed(),
        idempotencyKey: uuidv4(),
        currency: 'dollars',
      })
    )
  }

  return (
    <View testID="usdcramp-amount">
      <DestinationSection
        destinations={verified}
        selectedId={selected?.id ?? null}
        onSelect={setSelectedId}
      />
      <Text style={styles.label}>{t('usdcRamp.offramp.amountLabel')}</Text>
      <View style={styles.amountRow}>
        <TextInput
          style={[styles.input, styles.amountInput]}
          value={amountDisplay(amount)}
          onChangeText={(text) =>
            setAmount(amountFromDisplay(normalizeTypedDecimal(text, amountDisplay(amount))))
          }
          keyboardType="decimal-pad"
          placeholder="0,00"
          placeholderTextColor={Colors.gray3}
          testID="usdcramp-amount-input"
        />
        <TouchableOpacity
          onPress={() =>
            setAmount(balance.decimalPlaces(USDC_DECIMALS, BigNumber.ROUND_DOWN).toFixed())
          }
          style={styles.maxButton}
          testID="usdcramp-max"
        >
          <Text style={styles.link}>{t('usdcRamp.max')}</Text>
        </TouchableOpacity>
      </View>
      <Text style={styles.hint}>
        {t('usdcRamp.balance', { amount: dollarsBalanceLabel(t, balance) })}
      </Text>
      {outOfRange && (
        <Text style={styles.error} testID="usdcramp-out-of-range">
          {t('usdcRamp.outOfRange', {
            min: dollarsLabel(t, range.min),
            max: dollarsLabel(t, range.max),
          })}
        </Text>
      )}
      {exceedsBalance && (
        <Text style={styles.error} testID="usdcramp-exceeds-balance">
          {t('usdcRamp.exceedsBalance')}
        </Text>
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
            usdcStartErrorCopy(t, withdraw, range),
            withdraw.errorRequestId
          )}
          style={styles.notice}
          testID="usdcramp-start-error"
        />
      )}
      <IdentityLimitNotice
        group="direct"
        hidden={withdraw.status === 'start_failed' && isIdentityRateLimited(withdraw.errorCode)}
        style={styles.notice}
      />
      <Button
        text={t('usdcRamp.continue')}
        onPress={onContinue}
        disabled={!canContinue}
        showLoading={creating}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="usdcramp-continue"
      />
    </View>
  )
}

function UsdcReviewStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const swap = useSelector(bridgeRampSwapSelector)
  const destinations = useSelector(bridgeRampDestinationsSelector)
  const withdrawal = withdraw.withdrawal!
  const destination = destinations.items.find((d) => d.id === withdrawal.destination_id)
  const amountBase = withdraw.copmAmountIn ?? '0'
  const amountWhole = new BigNumber(amountBase).shiftedBy(-USDC_DECIMALS)
  const sending = swap.status === 'submitting' || swap.status === 'broadcast'
  const window = withdrawal.settlement_time
  const quote = withdraw.quote
  // Same rule as the pesos review: the price is valid for the server's TTL counted on this device
  // from its arrival, then it is refreshed before the dollars are sent (s3-31b).
  const deadline = useQuoteDeadline(
    quote ? { id: quote.id, expiresAt: quote.expires_at, createdAt: quote.created_at } : null
  )
  const secondsLeft = useSecondsLeft(deadline)
  const expired = secondsLeft === 0 && !sending
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => setRefreshing(false), [quote?.id, withdraw.status, withdraw.errorCode])
  const refreshFailed = withdraw.status === 'review' && !!withdraw.errorCode

  // Fee estimate only, for the review: the saga prepares the transfer it signs on its own.
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  const walletAddress = useSelector(walletAddressSelector)
  const feeCurrencies = useSelector((state) =>
    usdcToken ? feeCurrenciesSelector(state, usdcToken.networkId) : []
  )
  const depositAddress = withdrawal.deposit.address
  const { prepareTransactionsResult, refreshPreparedTransactions } = usePrepareSendTransactions()
  useEffect(() => {
    if (!usdcToken || !walletAddress || !depositAddress || amountWhole.lte(0)) return
    refreshPreparedTransactions({
      amount: amountWhole,
      token: usdcToken,
      recipientAddress: depositAddress,
      walletAddress,
      feeCurrencies,
    }).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usdcToken?.tokenId, walletAddress, depositAddress, amountBase])
  const { feeCurrency, estimatedFeeAmount } = getFeeCurrencyAndAmounts(prepareTransactionsResult)
  const costs = costsLabel(
    t,
    withdrawal.fee_bps,
    networkFeeLabel(t, feeCurrency, estimatedFeeAmount, null)
  )
  const prefill = useDirectWithdrawPrefill()

  const onRequote = () => {
    if (refreshing) return
    setRefreshing(true)
    dispatch(
      refreshBridgeRampWithdrawQuote({
        usdcMinOut: amountWhole.toFixed(),
        idempotencyKey: uuidv4(),
      })
    )
  }

  return (
    <View testID="usdcramp-review">
      <Text style={styles.stepTitle}>{t('rampWithdraw.review.title')}</Text>
      {expired && (
        <InLineNotification
          variant={NotificationVariant.Warning}
          title={t('rampWithdraw.review.expiredTitle')}
          description={t('rampWithdraw.review.expiredBody')}
          style={styles.reviewNotice}
          testID="usdcramp-review-expired"
        />
      )}
      {expired && refreshFailed && !refreshing && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t('rampWithdraw.review.refreshFailed')}
          style={styles.reviewNotice}
          testID="usdcramp-review-refresh-failed"
        />
      )}
      <ReviewCard testID="usdcramp-review-rows">
        <ReviewRow
          label={t('rampWithdraw.youWithdraw')}
          value={usdLabel(amountWhole)}
          muted={expired}
        />
        {!!destination && (
          <ReviewRow
            label={t('rampWithdraw.arrivesAt')}
            value={destination.key_masked}
            muted={expired}
            testID="usdcramp-review-destination"
          />
        )}
        {!!costs && (
          <ReviewRow
            label={t('rampWithdraw.review.costs')}
            value={costs}
            muted={expired}
            testID="usdcramp-review-costs"
          />
        )}
        <ReviewDivider />
        <ReviewRow
          label={t('rampWithdraw.review.receiveApprox')}
          value={copLabel(withdraw.estimatedCop ?? 0)}
          sub={
            window
              ? t('rampWithdraw.review.window', {
                  min: window.min_minutes,
                  max: window.max_minutes,
                })
              : null
          }
          emphasis
          muted={expired}
          testID="usdcramp-review-receive"
        />
      </ReviewCard>
      <Text style={styles.hint}>{t('rampWithdraw.review.subtitle')}</Text>
      {swap.status === 'failed' && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t(`usdcRamp.sendErrors.${swap.errorCode}`, {
            defaultValue: t('usdcRamp.sendErrors.generic'),
          })}
          style={styles.notice}
          testID="usdcramp-send-error"
        />
      )}
      {!expired && !sending && secondsLeft !== null && (
        <Text style={styles.hint} testID="usdcramp-review-countdown">
          {t('bridgeRampPay.review.expiresIn', { time: formatSecondsLeft(secondsLeft) })}
        </Text>
      )}
      {expired ? (
        <Button
          text={t('bridgeRampPay.review.requote')}
          onPress={onRequote}
          disabled={refreshing}
          showLoading={refreshing}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="usdcramp-requote"
        />
      ) : (
        <Button
          text={
            sending
              ? t('usdcRamp.offramp.sending')
              : t('rampWithdraw.review.cta', { amount: usdLabel(amountWhole) })
          }
          onPress={() => {
            if (expired || refreshing) return
            dispatch(sendUsdcToBridgeWithdrawal({ amount: amountBase }))
          }}
          disabled={sending || refreshing}
          showLoading={sending}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="usdcramp-confirm"
        />
      )}
      {!sending && (
        <Button
          text={t('usdcRamp.back')}
          onPress={() => {
            dispatch(withdrawReset())
            // Nothing moved: back to step 3, where the draft is still chosen. From the home card
            // there is no draft, so a new withdrawal starts at Retirar.
            if (prefill) navigateBack()
            else replace(Screens.SelectRampProvider, { direction: 'offramp' })
          }}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.ctaSecondary}
          testID="usdcramp-back"
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  stepTitle: { ...typeScale.titleSmall, color: Colors.black, marginBottom: Spacing.Small12 },
  label: { ...typeScale.labelSmall, color: Colors.gray4, marginBottom: Spacing.Smallest8 },
  hint: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  error: { ...typeScale.bodySmall, color: Colors.errorDark, marginTop: Spacing.Smallest8 },
  notice: { marginTop: Spacing.Regular16 },
  reviewNotice: { marginBottom: Spacing.Regular16 },
  input: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: Spacing.Smallest8,
    padding: Spacing.Small12,
  },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Small12 },
  amountInput: { flex: 1 },
  maxButton: { paddingHorizontal: Spacing.Smallest8 },
  link: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  cta: { marginTop: Spacing.Thick24 },
  ctaSecondary: { marginTop: Spacing.Small12 },
})

export default UsdcRampPanel
