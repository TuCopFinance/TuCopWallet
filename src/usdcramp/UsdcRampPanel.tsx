import Clipboard from '@react-native-clipboard/clipboard'
import BigNumber from 'bignumber.js'
import React, { useEffect, useRef, useState } from 'react'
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
import { partyCanTransact } from 'src/bridgeramp/api'
import {
  DestinationSection,
  PartySection,
  Row,
  withSupportCode,
} from 'src/bridgeramp/BridgeRampWithdraw'
import DepositPausedNotice, { useDepositPause } from 'src/bridgeramp/DepositPausedNotice'
import { dollarsLabel, pesosLabel } from 'src/bridgeramp/display'
import { usdcInRange, useUsdcRange } from 'src/bridgeramp/limits'
import { USDC_DECIMALS } from 'src/bridgeramp/mentoRouter'
import {
  fetchBridgeRampDestinations,
  fetchBridgeRampParty,
  pollBridgeRampWithdrawal,
  startBridgeRampDeposit,
  startBridgeRampWithdraw,
} from 'src/bridgeramp/saga'
import {
  bridgeRampDepositSelector,
  bridgeRampDestinationsSelector,
  bridgeRampPartySelector,
  bridgeRampSwapSelector,
  bridgeRampWithdrawSelector,
} from 'src/bridgeramp/selectors'
import { BridgeRampWithdrawStatus, withdrawReset } from 'src/bridgeramp/slice'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import { RampDirection } from 'src/fiatExchanges/rampProviders'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { clientLimitCopyForCode } from 'src/tucopramp/clientLimits'
import { useTokenInfo } from 'src/tokens/hooks'
import { sendUsdcToBridgeWithdrawal, usdcToBaseUnits } from 'src/usdcramp/saga'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

// Withdraw and deposit dollars (USDC on Celo) with TuCOP Ramp's On/Off Ramp
// service, without converting through Mento. Same party, keys and Bre-B
// account as the COPm flow: BridgeRampFlow shows this panel when the user picks
// dollars instead of digital pesos. It spends the user's own USDC, so it does
// not depend on the COPm oracle.
function UsdcRampPanel({ direction }: { direction: RampDirection }) {
  return direction === 'offramp' ? <UsdcWithdraw /> : <UsdcDeposit />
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
    return <UsdcProgressStep />
  }
  return <UsdcAmountStep />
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
  const baseUnits = usdcToBaseUnits(amount)
  const balance = usdc?.balance ?? new BigNumber(0)
  const exceedsBalance =
    !!baseUnits && new BigNumber(baseUnits).shiftedBy(-USDC_DECIMALS).isGreaterThan(balance)
  const outOfRange =
    !!baseUnits && !usdcInRange(new BigNumber(baseUnits).shiftedBy(-USDC_DECIMALS), range)
  const creating = withdraw.status === 'creating'
  const canContinue = !!selected && !!baseUnits && !outOfRange && !exceedsBalance && !creating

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
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          placeholder="0.00"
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
      <Text style={styles.hint}>{t('usdcRamp.balance', { amount: dollarsLabel(t, balance) })}</Text>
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
          variant={NotificationVariant.Error}
          description={withSupportCode(
            t,
            clientLimitCopyForCode(t, withdraw.errorCode, 'withdraw') ??
              t(`usdcRamp.startErrors.${withdraw.errorCode}`, {
                defaultValue: t('usdcRamp.startErrors.generic', {
                  code: withdraw.errorCode ?? 'unknown',
                }),
                minUsd: dollarsLabel(t, range.min),
                maxUsd: dollarsLabel(t, range.max),
              }),
            withdraw.errorRequestId
          )}
          style={styles.notice}
          testID="usdcramp-start-error"
        />
      )}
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
  const sending = swap.status === 'submitting' || swap.status === 'broadcast'
  const window = withdrawal.settlement_time

  return (
    <View testID="usdcramp-review">
      <Text style={styles.stepTitle}>{t('usdcRamp.offramp.reviewTitle')}</Text>
      <Row
        label={t('usdcRamp.offramp.youSend')}
        value={dollarsLabel(t, new BigNumber(amountBase).shiftedBy(-USDC_DECIMALS))}
      />
      <Row
        label={t('usdcRamp.offramp.youReceive')}
        value={pesosLabel(t, withdraw.estimatedCop ?? 0)}
      />
      {!!destination && <Row label={t('usdcRamp.offramp.toKey')} value={destination.key_masked} />}
      {withdrawal.fee_bps !== null && (
        <Row
          label={t('usdcRamp.offramp.fee')}
          value={t('usdcRamp.percent', {
            value: new BigNumber(withdrawal.fee_bps).div(100).toFixed(),
          })}
        />
      )}
      {!!withdraw.quote && (
        <Row
          label={t('usdcRamp.offramp.rate')}
          value={t('bridgeramp.units.rate', {
            rate: new BigNumber(withdraw.quote.rate.value).toFormat(0),
          })}
        />
      )}
      <Text style={styles.hint}>
        {window
          ? t('usdcRamp.offramp.window', { min: window.min_minutes, max: window.max_minutes })
          : t('usdcRamp.offramp.windowUnknown')}
      </Text>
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
      <Button
        text={sending ? t('usdcRamp.offramp.sending') : t('usdcRamp.offramp.confirm')}
        onPress={() => dispatch(sendUsdcToBridgeWithdrawal({ amount: amountBase }))}
        disabled={sending}
        showLoading={sending}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        style={styles.cta}
        testID="usdcramp-confirm"
      />
      {!sending && (
        <Button
          text={t('usdcRamp.back')}
          onPress={() => dispatch(withdrawReset())}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.ctaSecondary}
          testID="usdcramp-back"
        />
      )}
    </View>
  )
}

function UsdcProgressStep() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const swap = useSelector(bridgeRampSwapSelector)
  const txHash = withdraw.swapTxHash ?? swap.swapTxHash
  const state =
    withdraw.status === 'completed'
      ? 'completed'
      : withdraw.status === 'failed'
        ? 'failed'
        : 'paying'
  const amount = withdraw.payout?.destination_amount?.amount ?? withdraw.estimatedCop ?? 0

  return (
    <View testID={`usdcramp-progress-${state}`}>
      <Text style={styles.stepTitle}>{t(`usdcRamp.progress.${state}Title`)}</Text>
      <Text style={styles.body}>
        {state === 'failed'
          ? t(`bridgeramp.payoutError.${withdraw.errorCode}`, {
              defaultValue: t('bridgeramp.payoutError.generic', { code: withdraw.errorCode }),
            })
          : t(`usdcRamp.progress.${state}Body`, { amount: pesosLabel(t, amount) })}
      </Text>
      {state === 'paying' && <ActivityIndicator style={styles.spinner} color={Colors.primary} />}
      {!!txHash && (
        <View style={styles.hashBlock}>
          <Text style={styles.label}>{t('usdcRamp.progress.tx')}</Text>
          <Text style={styles.hash} selectable>
            {txHash}
          </Text>
        </View>
      )}
      {!!withdraw.payout && (
        <Row label={t('usdcRamp.progress.operationId')} value={withdraw.payout.id} />
      )}
      {withdraw.errorCode === 'poll_timeout' && withdraw.withdrawal && (
        <InLineNotification
          variant={NotificationVariant.Info}
          description={t('bridgeramp.progress.pollTimeout')}
          ctaLabel={t('bridgeramp.progress.refresh')}
          onPressCta={() =>
            dispatch(pollBridgeRampWithdrawal({ withdrawalId: withdraw.withdrawal!.id }))
          }
          style={styles.notice}
        />
      )}
      {state !== 'paying' && (
        <Button
          text={t('usdcRamp.done')}
          onPress={() => dispatch(withdrawReset())}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="usdcramp-done"
        />
      )}
    </View>
  )
}

// ---------------------------------------------------------------------------
// Deposit: pesos over Bre-B -> USDC kept as dollars in the wallet
// ---------------------------------------------------------------------------

function UsdcDeposit() {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const partyReady = usePartyReady()
  const deposit = useSelector(bridgeRampDepositSelector)
  const walletAddress = useSelector(walletAddressSelector)
  const [copied, setCopied] = useState(false)
  const pause = useDepositPause(deposit.account)

  // Opening the account only: no balance watch, so nothing is converted.
  useEffect(() => {
    if (partyReady && deposit.status !== 'ready') dispatch(startBridgeRampDeposit())
  }, [partyReady])

  if (!partyReady) return <PartySection />
  if (deposit.status === 'failed') {
    return (
      <InLineNotification
        variant={NotificationVariant.Error}
        description={withSupportCode(
          t,
          clientLimitCopyForCode(t, deposit.errorCode, 'deposit') ??
            t(`bridgeramp.deposit.accountErrors.${deposit.errorCode}`, {
              defaultValue: t('bridgeramp.deposit.accountError', {
                code: deposit.errorCode ?? 'unknown',
              }),
            }),
          deposit.errorRequestId
        )}
        ctaLabel={t('bridgeramp.retry')}
        onPressCta={() => dispatch(startBridgeRampDeposit())}
        style={styles.notice}
        testID="usdcramp-deposit-error"
      />
    )
  }
  if (!deposit.account) {
    return (
      <ActivityIndicator
        style={styles.spinner}
        color={Colors.primary}
        testID="usdcramp-deposit-loading"
      />
    )
  }

  if (pause.paused) {
    return (
      <DepositPausedNotice pause={pause} style={styles.notice} testID="usdcramp-deposit-paused" />
    )
  }

  const { deposit_instructions: instructions, destination, fee_bps: feeBps } = deposit.account
  if (!walletAddress || destination.address.toLowerCase() !== walletAddress.toLowerCase()) {
    return (
      <InLineNotification
        variant={NotificationVariant.Error}
        description={t('bridgeramp.deposit.wrongWallet')}
        style={styles.notice}
        testID="usdcramp-deposit-wrong-wallet"
      />
    )
  }

  return (
    <View testID="usdcramp-deposit">
      <Text style={styles.stepTitle}>{t('usdcRamp.onramp.instructionsTitle')}</Text>
      <View style={styles.keyCard}>
        <Text style={styles.label}>{t('usdcRamp.onramp.keyLabel')}</Text>
        <Text style={styles.key} selectable testID="usdcramp-deposit-key">
          {instructions.bre_b_key}
        </Text>
        <TouchableOpacity
          onPress={() => {
            Clipboard.setString(instructions.bre_b_key)
            setCopied(true)
          }}
          testID="usdcramp-deposit-copy"
        >
          <Text style={styles.link}>{copied ? t('usdcRamp.copied') : t('usdcRamp.copy')}</Text>
        </TouchableOpacity>
      </View>
      {!!instructions.account_holder_name && (
        <Row label={t('usdcRamp.onramp.holder')} value={instructions.account_holder_name} />
      )}
      <Row
        label={t('usdcRamp.onramp.fee')}
        value={t('usdcRamp.percent', { value: new BigNumber(feeBps).div(100).toFixed() })}
      />
      <Text style={styles.hint}>{t('usdcRamp.onramp.arrives')}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  body: { ...typeScale.bodyMedium, color: Colors.gray4, marginBottom: Spacing.Thick24 },
  stepTitle: { ...typeScale.titleSmall, color: Colors.black, marginBottom: Spacing.Small12 },
  label: { ...typeScale.labelSmall, color: Colors.gray4, marginBottom: Spacing.Smallest8 },
  hint: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  error: { ...typeScale.bodySmall, color: Colors.errorDark, marginTop: Spacing.Smallest8 },
  notice: { marginTop: Spacing.Regular16 },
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
  spinner: { marginVertical: Spacing.Regular16 },
  hashBlock: { marginVertical: Spacing.Small12 },
  hash: { ...typeScale.bodyXSmall, color: Colors.black },
  keyCard: {
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: Spacing.Small12,
    padding: Spacing.Regular16,
    marginBottom: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  key: { ...typeScale.titleSmall, color: Colors.black },
})

export default UsdcRampPanel
