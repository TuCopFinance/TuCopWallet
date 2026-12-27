import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import { COPM_DECIMALS, USDC_DECIMALS } from 'src/bridgeramp/mentoRouter'
import {
  checkBridgeRampDeposit,
  keepBridgeRampDepositInUsdc,
  retryBridgeRampDepositConversion,
} from 'src/bridgeramp/saga'
import { bridgeRampDepositSelector, bridgeRampSwapSelector } from 'src/bridgeramp/selectors'
import { depositDoneDismissed } from 'src/bridgeramp/slice'
import { useDepositRoute } from 'src/bridgeramp/depositRoute'
import { rampLossMoneyLabel } from 'src/bridgeramp/priceRefusal'
import { DetailLine, lossRowLabel, ReviewDetails } from 'src/swap/ReviewDetails'
import { showsPriceCost } from 'src/swap/quoteGuards'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { isCompactScreen } from 'src/styles/screenSize'
import { Spacing } from 'src/styles/styles'
import { transactionsSelector } from 'src/transactions/selectors'
import { formatHourMinute, getDatetimeDisplayString } from 'src/utils/time'
import { walletAddressSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.DepositArrived>

// How often the "Recibes aprox." quote is refreshed while the screen is open.
const QUOTE_REFRESH_MS = 30_000

// The ramp's dollars arrived (redesign v5 s3-17, s3-17b, s3-17c, s3-18). Nothing converts
// on its own: "Recibir mis Pesos" asks for the PIN and converts at the current rate,
// "Dejar en Dolares" keeps the dollars and goes home.
export default function DepositArrived(_props: Props) {
  const { t, i18n } = useTranslation()
  const dispatch = useDispatch()
  const deposit = useSelector(bridgeRampDepositSelector)
  const swap = useSelector(bridgeRampSwapSelector)
  const transactions = useSelector(transactionsSelector)
  const walletAddress = useSelector(walletAddressSelector)
  const leaving = useRef(false)

  const pending = deposit.pending
  // Stored with the deposit, so the result is still here after an app restart.
  const done = pending ? null : deposit.done

  // A conversion that was broadcast before the app closed only waits for its receipt.
  useEffect(() => {
    dispatch(checkBridgeRampDeposit())
  }, [])

  // Nothing pending and nothing finished: the deposit was kept in dollars (or there
  // never was one, from a stale link).
  useEffect(() => {
    if (!pending && !done && !leaving.current) navigateHome()
  }, [!!pending, !!done])

  const finish = () => {
    leaving.current = true
    dispatch(depositDoneDismissed())
    navigateHome()
  }
  const arrivedAtLabel = (at: number | null | undefined) => {
    if (!at) return null
    return new Date(at).toDateString() === new Date().toDateString()
      ? t('bridgeramp.v5.arrived.arrivedToday', { time: formatHourMinute(at, i18n) })
      : t('bridgeramp.v5.arrived.arrivedAt', { date: getDatetimeDisplayString(at, i18n) })
  }

  const thisFlow = !!pending && swap.flowId === pending.flowId
  const failed = thisFlow && swap.status === 'failed'
  const busy =
    deposit.converting ||
    (thisFlow && (swap.status === 'submitting' || swap.status === 'broadcast'))
  const amountIn = pending ? BigInt(pending.convertAmount ?? pending.usdcAmount) : null
  // The same price the conversion would use (no signing). Asked while nothing is under way,
  // and after a tap that found no price, so the normal screen comes back once a route prices it.
  const closedByTap = failed && swap.errorCode === 'market_closed'
  const routeQuote = useDepositRoute(
    walletAddress,
    pending && (!failed || closedByTap) && !busy ? amountIn : null,
    QUOTE_REFRESH_MS,
    // Past the cache: an answer from before the tap would bring the convert button back at once.
    closedByTap ? 1 : 0
  )
  const marketClosed =
    !busy &&
    ((closedByTap && routeQuote.state !== 'ready') ||
      (!failed && routeQuote.state === 'unavailable'))
  // A broadcast swap may still land: keeping the dollars now would forget a conversion
  // that can still spend them.
  const mayStillLand = failed && swap.errorCode === 'receipt_unknown'
  // The network fee comes out of the same dollars: retrying now fails the same way.
  const noGas = failed && swap.errorCode === 'insufficient_gas'

  if (done) {
    const dollars = done.kind === 'dollars'
    const usdDone = usdLabel(new BigNumber(done.usdcAmount).shiftedBy(-USDC_DECIMALS))
    const amount =
      done.copmAmount !== null
        ? copLabel(new BigNumber(done.copmAmount).shiftedBy(-COPM_DECIMALS))
        : null
    const doneTxHash = done.txHash?.toLowerCase()
    const openActivity = () => {
      leaving.current = true
      dispatch(depositDoneDismissed())
      const tx = doneTxHash
        ? transactions.find((item) => item.transactionHash.toLowerCase() === doneTxHash)
        : undefined
      if (tx) {
        navigate(Screens.TransactionDetailsScreen, { transaction: tx })
      } else {
        navigate(Screens.TabActivity)
      }
    }
    const title = dollars
      ? t('bridgeramp.v5.arrivedDollars.title')
      : amount
        ? t('rampCommon.doneDeposit.title', { amount })
        : t('rampCommon.doneDeposit.titleNoAmount')
    const body = dollars
      ? t('bridgeramp.v5.arrivedDollars.body', { usd: usdDone })
      : t('rampCommon.doneDeposit.body')
    const arrivedAt = arrivedAtLabel(done.arrivedAt)
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.stateContent}>
          <StateCard
            variant="success"
            title={title}
            subtitle={arrivedAt ? `${body}\n${arrivedAt}` : body}
            testID="deposit-arrived-done"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={finish}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="deposit-arrived-done/Done"
          />
          <Button
            text={t('bridgeramp.v5.arrived.viewInActivity')}
            onPress={openActivity}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.secondary}
            testID="deposit-arrived-done/Activity"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  if (!pending) return null

  const usd = usdLabel(new BigNumber(pending.usdcAmount).shiftedBy(-USDC_DECIMALS))

  const convert = () => {
    AppAnalytics.track(FiatExchangeEvents.ramp_deposit_convert_tap)
    dispatch(retryBridgeRampDepositConversion())
  }
  const keep = () => {
    AppAnalytics.track(FiatExchangeEvents.ramp_deposit_keep_usdc)
    dispatch(keepBridgeRampDepositInUsdc())
  }

  // Small phones: the secondary choice is a text link so the footer fits (DESIGN_SYSTEM 13.5).
  const keepButton = isCompactScreen ? (
    <TextButton
      onPress={keep}
      disabled={busy}
      style={[styles.keepLink, busy && styles.keepLinkBusy]}
      containerStyle={styles.keepLinkContainer}
      testID="deposit-arrived-keep"
    >
      {t('bridgeramp.deposit.keepUsdc')}
    </TextButton>
  ) : (
    <Button
      text={t('bridgeramp.deposit.keepUsdc')}
      onPress={keep}
      disabled={busy}
      type={BtnTypes.SECONDARY}
      size={BtnSizes.FULL}
      style={styles.secondary}
      testID="deposit-arrived-keep"
    />
  )

  if (noGas) {
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.stateContent}>
          <StateCard
            variant="warning"
            title={t('bridgeramp.v5.convertNoGas.title')}
            subtitle={t('bridgeramp.v5.convertNoGas.body', { usd })}
            testID="deposit-arrived-no-gas"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('bridgeramp.deposit.keepUsdc')}
            onPress={keep}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="deposit-arrived-keep"
          />
          <Button
            text={t('bridgeramp.v5.convertNoGas.later')}
            onPress={() => navigateHome()}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.secondary}
            testID="deposit-arrived-no-gas/Later"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  if (failed && !marketClosed && !closedByTap) {
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.stateContent}>
          <StateCard
            variant="error"
            title={t('bridgeramp.v5.convertFailed.title')}
            subtitle={t('bridgeramp.v5.convertFailed.body', { usd })}
            testID="deposit-arrived-failed"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('common.retry')}
            onPress={convert}
            showLoading={busy}
            disabled={busy}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="deposit-arrived-retry"
          />
          {mayStillLand ? null : keepButton}
        </StickyCtaBottom>
      </Screen>
    )
  }

  if (marketClosed) {
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.stateContent} testID="deposit-arrived-closed">
          <RampStepBadge action="buy" label={t('rampProviders.bridgeramp.name')} />
          <StateCard
            variant="warning"
            compact
            title={t('bridgeramp.v5.closed.title')}
            subtitle={t('bridgeramp.v5.closed.body', { usd })}
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('bridgeramp.v5.closed.later')}
            onPress={() => navigateHome()}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="deposit-arrived-closed/Done"
          />
          {mayStillLand ? null : keepButton}
        </StickyCtaBottom>
      </Screen>
    )
  }

  const readyCost =
    routeQuote.state === 'ready' && showsPriceCost(routeQuote.quote.priceCost)
      ? routeQuote.quote.priceCost
      : null
  const approx =
    routeQuote.state === 'ready'
      ? copLabel(new BigNumber(routeQuote.quote.amountOut.toString()).shiftedBy(-COPM_DECIMALS))
      : null

  return (
    <Screen edges={['bottom']} padding={0} scroll>
      <View style={styles.content} testID="deposit-arrived">
        <RampStepBadge action="buy" label={t('rampProviders.bridgeramp.name')} />
        <Text style={styles.title}>{t('bridgeramp.v5.arrived.title')}</Text>
        <Text style={styles.subtitle} testID="deposit-arrived-at">
          {[arrivedAtLabel(pending.detectedAt), t('bridgeramp.v5.arrived.inDollarsUntil')]
            .filter(Boolean)
            .join('. ')}
        </Text>
        <AmountRow
          label={t('bridgeramp.v5.arrived.receiveApprox')}
          value={approx ?? '...'}
          note={t('bridgeramp.v5.arrived.atRateNow')}
          testID="deposit-arrived-approx"
        />
        {readyCost && (
          <AmountRow
            label={t('swapFlow.review.loss')}
            value={lossRowLabel(t, readyCost)}
            testID="deposit-arrived-price-cost"
          />
        )}
        <AmountRow
          label={t('bridgeramp.v5.arrived.arrived')}
          value={usd}
          testID="deposit-arrived-usd"
        />
        {routeQuote.state === 'ready' && (
          <ReviewDetails unmeasured={!readyCost} testID="deposit-arrived-details">
            {readyCost && (
              <DetailLine
                label={t('swapFlow.review.lossAmount')}
                value={rampLossMoneyLabel(t, readyCost)}
                testID="deposit-arrived-loss-amount"
              />
            )}
          </ReviewDetails>
        )}
      </View>
      <StickyCtaBottom>
        <Button
          text={t('bridgeramp.v5.arrived.receivePesos')}
          onPress={convert}
          showLoading={busy}
          disabled={busy}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="deposit-arrived-convert"
        />
        {keepButton}
      </StickyCtaBottom>
    </Screen>
  )
}

function AmountRow({
  label,
  value,
  note,
  testID,
}: {
  label: string
  value: string
  note?: string
  testID: string
}) {
  return (
    <View style={styles.amountRow} testID={testID}>
      <View style={styles.amountTexts}>
        <Text style={styles.amountLabel}>{label}</Text>
        {!!note && <Text style={styles.amountNote}>{note}</Text>}
      </View>
      <Text style={styles.amountValue} testID={`${testID}/Value`}>
        {value}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: Spacing.Regular16, gap: Spacing.Small12 },
  stateContent: { flex: 1, justifyContent: 'center', padding: Spacing.Regular16 },
  title: { ...typeScale.titleMedium, color: Colors.black },
  subtitle: { ...typeScale.bodyMedium, color: Colors.gray4, marginBottom: Spacing.Smallest8 },
  secondary: { marginTop: Spacing.Small12 },
  keepLink: { textAlign: 'center' },
  keepLinkBusy: { color: Colors.gray3 },
  keepLinkContainer: {
    alignSelf: 'center',
    marginTop: Spacing.Smallest8,
    paddingVertical: Spacing.Smallest8,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    paddingVertical: Spacing.Small12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray2,
  },
  amountTexts: { flex: 1 },
  amountLabel: { ...typeScale.bodyMedium, color: Colors.black },
  amountNote: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
  amountValue: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
})
