import BigNumber from 'bignumber.js'
import type { TFunction } from 'i18next'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { WithdrawalPayoutStatus } from 'src/bridgeramp/api'
import { copLabel, formatCop, usdLabel } from 'src/bridgeramp/display'
import { COPM_DECIMALS, USDC_DECIMALS } from 'src/bridgeramp/mentoRouter'
import { pollBridgeRampWithdrawal } from 'src/bridgeramp/saga'
import {
  bridgeRampDestinationsSelector,
  bridgeRampSwapSelector,
  bridgeRampWithdrawSelector,
} from 'src/bridgeramp/selectors'
import { withdrawReset } from 'src/bridgeramp/slice'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import StateCard from 'src/components/StateCard'
import StatusTimeline, { StatusTimelineStep } from 'src/components/StatusTimeline'
import { TechDetail, openRampHelp, useOpenActivity } from 'src/fiatExchanges/rampStatusActions'
import { useDirectWithdrawPrefill } from 'src/fiatExchanges/withdrawPrefill'
import { navigateHome, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

type DirectWithdrawCurrency = 'pesos' | 'dollars'

const FUNDS_AT_TUCOP = new Set<WithdrawalPayoutStatus>([
  'processing',
  'funds_received',
  'payment_submitted',
])
// Only these mean the USDC are already back in the wallet; the other failures are reviewed by
// TuCOP first, so the screen keeps the support copy for them.
const MONEY_BACK = new Set(['payout_refunded'])

export function directWithdrawTimeline({
  t,
  currency,
  payoutStatus,
  sent,
  keyMasked,
  window,
  receive,
}: {
  t: TFunction
  currency: DirectWithdrawCurrency
  payoutStatus: WithdrawalPayoutStatus | null
  sent: string
  keyMasked: string | null
  window: { min_minutes: number; max_minutes: number } | null
  receive: string | null
}): StatusTimelineStep[] {
  const received = !!payoutStatus && FUNDS_AT_TUCOP.has(payoutStatus)
  return [
    { title: t('rampWithdraw.tl.sent', { amount: sent }), state: 'done' },
    {
      title: t('rampWithdraw.tl.receivedDirect'),
      state: received ? 'done' : 'current',
    },
    {
      title: keyMasked
        ? t('rampWithdraw.tl.payingKey', { key: keyMasked })
        : t('rampOrders.status.paying'),
      subtitle: window
        ? t('rampWithdraw.review.window', { min: window.min_minutes, max: window.max_minutes })
        : null,
      state: received ? 'current' : 'pending',
    },
    {
      title: t('rampOrders.status.paid'),
      subtitle: receive ? t('rampWithdraw.tl.youReceive', { amount: receive }) : null,
      state: 'pending',
    },
  ]
}

// Retirar v5 status screens (s3-34, s3-35, s3-35b) for TuCOP Ramp withdrawals, shared by the
// Pesos flow (COPm swapped to USDC) and the Dolares flow (the user's own USDC).
export default function DirectWithdrawStatus({
  currency,
  testIDPrefix,
}: {
  currency: DirectWithdrawCurrency
  testIDPrefix: string
}) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const prefill = useDirectWithdrawPrefill()
  const openActivity = useOpenActivity()
  const withdraw = useSelector(bridgeRampWithdrawSelector)
  const swap = useSelector(bridgeRampSwapSelector)
  const destinations = useSelector(bridgeRampDestinationsSelector)
  const withdrawal = withdraw.withdrawal
  const txHash = withdraw.swapTxHash ?? swap.swapTxHash
  const keyMasked =
    destinations.items.find((d) => d.id === withdrawal?.destination_id)?.key_masked ?? null

  const sentWhole = new BigNumber(withdraw.copmAmountIn ?? '0').shiftedBy(
    currency === 'dollars' ? -USDC_DECIMALS : -COPM_DECIMALS
  )
  const sent = currency === 'dollars' ? usdLabel(sentWhole) : copLabel(sentWhole)
  const receivedCop = withdraw.payout?.destination_amount?.amount ?? withdraw.estimatedCop
  const receive = receivedCop ? copLabel(receivedCop) : null

  const techDetail = (
    <>
      {/* Bridge's payout id identifies this withdrawal; the address id is shared by every
          withdrawal to the same key. */}
      {!!withdraw.payout && (
        <View style={styles.hashBlock}>
          <Text style={styles.label}>{t('bridgeramp.progress.operationId')}</Text>
          <Text style={styles.hash} selectable testID={`${testIDPrefix}-operation-id`}>
            {withdraw.payout.id}
          </Text>
        </View>
      )}
      {!!txHash && <TechDetail txHash={txHash} testID={`${testIDPrefix}-swap-hash`} />}
    </>
  )

  if (withdraw.status === 'completed') {
    return (
      <View testID={`${testIDPrefix}-progress-completed`}>
        <StateCard
          variant="success"
          title={t('rampWithdraw.done.title', { amount: sent })}
          subtitle={
            keyMasked && receive
              ? t('rampWithdraw.done.bodyKey', { received: receive, key: keyMasked })
              : keyMasked
                ? t('rampWithdraw.done.bodyKeyNoAmount', { key: keyMasked })
                : receivedCop
                  ? t('bridgeramp.progress.completedBody', { amount: formatCop(receivedCop) })
                  : undefined
          }
          testID={`${testIDPrefix}-terminal`}
        />
        {techDetail}
        <Button
          text={t('bridgeramp.progress.doneCta')}
          onPress={() => {
            dispatch(withdrawReset())
            navigateHome()
          }}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID={`${testIDPrefix}-done`}
        />
        <Button
          text={t('rampCommon.viewActivity')}
          onPress={() => {
            dispatch(withdrawReset())
            openActivity(txHash)
          }}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.secondary}
          testID={`${testIDPrefix}-view-activity`}
        />
      </View>
    )
  }

  if (withdraw.status === 'failed') {
    const code = withdraw.errorCode ?? ''
    const backUsdc = withdraw.payout?.amount?.amount
    const refunded = MONEY_BACK.has(code)
    const subtitle =
      refunded && backUsdc
        ? t('rampWithdraw.failed.bodyDollars', { amount: usdLabel(backUsdc) })
        : t(`bridgeramp.payoutError.${code}`, {
            defaultValue: t('bridgeramp.payoutError.generic', { code }),
          })
    return (
      <View testID={`${testIDPrefix}-progress-failed`}>
        <StateCard
          variant="error"
          title={t('rampWithdraw.failed.title')}
          subtitle={subtitle}
          testID={`${testIDPrefix}-terminal`}
        />
        {techDetail}
        {/* Retry only once the dollars are back in the wallet. Without a confirmed refund the
            funds are still out, so support is the only way forward. When Retirar opened this
            flow, retry fills its amount and key again; nothing is sent until the user confirms. */}
        {refunded && (
          <Button
            text={t('common.retry')}
            onPress={() => {
              dispatch(withdrawReset())
              // From the home card there is no draft to fill again: start at Retirar.
              if (!prefill) replace(Screens.SelectRampProvider, { direction: 'offramp' })
            }}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            style={styles.cta}
            testID={`${testIDPrefix}-retry`}
          />
        )}
        <Button
          text={t('help')}
          onPress={() => openRampHelp(t, withdraw.payout?.id ?? withdrawal?.id)}
          type={refunded ? BtnTypes.SECONDARY : BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={refunded ? styles.secondary : styles.cta}
          testID={`${testIDPrefix}-help`}
        />
        {!refunded && (
          <Button
            text={t('bridgeramp.progress.doneCta')}
            onPress={() => {
              dispatch(withdrawReset())
              navigateHome()
            }}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.secondary}
            testID={`${testIDPrefix}-failed-done`}
          />
        )}
      </View>
    )
  }

  const pollTimedOut = withdraw.errorCode === 'poll_timeout'
  return (
    <View testID={`${testIDPrefix}-progress-paying`}>
      <Text style={styles.title} testID={`${testIDPrefix}-status-heading`}>
        {t('rampWithdraw.progress.titleDirect')}
      </Text>
      <Text style={styles.leaveHint} testID={`${testIDPrefix}-status-body`}>
        {/* A payout that cannot be made is refunded in USDC, also when the user started from
            Pesos, so this flow never promises Pesos back. */}
        {currency === 'dollars'
          ? t('rampWithdraw.progress.bodyDollars')
          : t('rampWithdraw.progress.bodyPesosToDollars')}
      </Text>
      <StatusTimeline
        steps={directWithdrawTimeline({
          t,
          currency,
          payoutStatus: withdraw.payout?.status ?? null,
          sent,
          keyMasked,
          window: withdrawal?.settlement_time ?? null,
          receive,
        })}
        testID={`${testIDPrefix}-timeline`}
      />
      {pollTimedOut && withdrawal ? (
        <InLineNotification
          variant={NotificationVariant.Info}
          description={t('bridgeramp.progress.pollTimeout')}
          ctaLabel={t('bridgeramp.progress.refresh')}
          onPressCta={() => dispatch(pollBridgeRampWithdrawal({ withdrawalId: withdrawal.id }))}
          style={styles.notice}
          testID={`${testIDPrefix}-poll-timeout`}
        />
      ) : (
        withdrawal && (
          <Button
            text={t('tucopramp.pollTimeout.refreshCta')}
            onPress={() => dispatch(pollBridgeRampWithdrawal({ withdrawalId: withdrawal.id }))}
            type={BtnTypes.TERTIARY}
            size={BtnSizes.FULL}
            style={styles.notice}
            testID={`${testIDPrefix}-progress-refresh`}
          />
        )
      )}
      {techDetail}
    </View>
  )
}

const styles = StyleSheet.create({
  title: { ...typeScale.titleMedium, color: Colors.black, marginBottom: Spacing.Small12 },
  leaveHint: { ...typeScale.bodyXSmall, color: Colors.gray4, marginBottom: Spacing.Thick24 },
  label: { ...typeScale.labelSmall, color: Colors.gray4, marginBottom: Spacing.Tiny4 },
  hashBlock: { marginTop: Spacing.Regular16 },
  hash: { ...typeScale.bodySmall, color: Colors.black },
  notice: { marginTop: Spacing.Regular16 },
  cta: { marginTop: Spacing.Thick24 },
  secondary: { marginTop: Spacing.Small12 },
})
