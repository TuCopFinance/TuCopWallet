import React, { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { copLabel } from 'src/bridgeramp/display'
import { bridgeRampWithdrawSelector } from 'src/bridgeramp/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { useHasActiveP2POfframp } from 'src/fiatExchanges/useHasActiveP2POfframp'
import RampPinCancelled from 'src/fiatExchanges/RampPinCancelled'
import WithdrawEnterAmount from 'src/fiatExchanges/WithdrawEnterAmount'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import { tokenFetchErrorSelector } from 'src/tokens/selectors'
import {
  offrampActiveCheckStatusSelector,
  offrampActiveOrderDetailSelector,
} from 'src/tucopramp/selectors'
import { unlockWallet } from 'src/tucopramp/unlock'
import { getDatetimeDisplayString } from 'src/utils/time'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

function StateScreen({ children }: { children: React.ReactNode }) {
  return (
    <Screen edges={['bottom']} padding={0}>
      {children}
    </Screen>
  )
}

// Retirar (redesign v5, s3-32 / s3-32b / s3-30b / s3-26e / s3-30). The wallet is unlocked
// on entry because the active order check is signed; nothing signed runs before that.
export default function WithdrawChooser() {
  const { t, i18n } = useTranslation()
  const { status: unlockStatus, retry: retryUnlock } = useRampUnlock(
    'rampProviders.pinReason.withdraw'
  )
  const unlocked = unlockStatus === 'unlocked'
  const walletAddress = useSelector(walletAddressSelector)
  const activeCheckStatus = useSelector(offrampActiveCheckStatusSelector)
  const activeOrder = useSelector(offrampActiveOrderDetailSelector)
  const copm = useTokenInfo(networkConfig.copmTokenId)
  const usdc = useTokenInfo(networkConfig.usdcTokenId)
  const tokenFetchError = useSelector(tokenFetchErrorSelector)
  const opening = useRef(false)

  const p2pShown = getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
  const bridgeShown = getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP)
  const dollarsShown = getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)
  const directWithdraw = useSelector(bridgeRampWithdrawSelector)

  const hasActiveOrder = useHasActiveP2POfframp(unlocked && p2pShown)

  useEffect(() => {
    if (unlocked) AppAnalytics.track(FiatExchangeEvents.ramp_chooser_open, { direction: 'offramp' })
  }, [unlockStatus])

  // The unlock lasts 600 s: a flow opened later may need the PIN again.
  const openAfterPin = (open: () => void) => {
    if (opening.current) return
    opening.current = true
    unlockWallet(walletAddress, t('rampProviders.pinReason.withdraw'))
      .then((ok) => {
        if (ok) open()
      })
      .catch(() => undefined)
      .finally(() => {
        opening.current = false
      })
  }

  if (unlockStatus === 'cancelled') {
    return (
      <RampPinCancelled
        title={t('rampWithdraw.pinCancelled.title')}
        body={t('rampWithdraw.pinCancelled.body')}
        onRetry={retryUnlock}
        testID="withdraw-pin-cancelled"
      />
    )
  }

  // With both services off there is nothing to withdraw to: say so before the amount step.
  if (unlocked && !p2pShown && !bridgeShown) {
    return (
      <StateScreen>
        <View style={styles.stateContent}>
          <StateCard
            variant="info"
            title={t('rampWithdraw.noOptions.title')}
            subtitle={t('rampWithdraw.noOptions.body')}
            testID="withdraw-no-options"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('rampWithdraw.noOptions.cta')}
            onPress={() => navigateHome()}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="withdraw-no-options/Home"
          />
        </StickyCtaBottom>
      </StateScreen>
    )
  }

  const checkingActive =
    p2pShown && (activeCheckStatus === 'idle' || activeCheckStatus === 'checking')

  const viewActiveP2P = () => openAfterPin(() => navigate(Screens.TuCOPRampOfframpFlow))

  // An open P2P withdrawal only blocks P2P: with the other service on, Retirar goes on.
  if (unlocked && !checkingActive && hasActiveOrder && !bridgeShown) {
    const payout = activeOrder?.payout
    const destination = payout
      ? payout.method === 'bre_b_key'
        ? (payout.bre_b_key ?? '')
        : t('rampWithdraw.accountLast4', { last4: payout.bank_account_number_last_4 ?? '' })
      : null
    return (
      <StateScreen>
        <View style={styles.content}>
          <Text style={styles.title}>{t('rampWithdraw.active.title')}</Text>
          <Text style={styles.body}>
            {t('rampWithdraw.active.body', { p2p: t('rampProviders.tucopramp.name') })}
          </Text>
          {activeOrder ? (
            <View style={styles.list} testID="withdraw-active-order">
              <View style={styles.row}>
                <Text style={styles.rowLabel}>{t('rampWithdraw.youWithdraw')}</Text>
                <Text style={styles.rowValue}>{copLabel(activeOrder.gross_amount_cop)}</Text>
              </View>
              {destination ? (
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>{t('rampWithdraw.arrivesAt')}</Text>
                  <Text style={styles.rowValue} numberOfLines={1}>
                    {destination}
                  </Text>
                </View>
              ) : null}
              <View style={styles.row}>
                <Text style={styles.rowLabel}>{t('p2pOrders.created')}</Text>
                <Text style={styles.rowValue}>
                  {getDatetimeDisplayString(new Date(activeOrder.created_at).getTime(), i18n)}
                </Text>
              </View>
              <Text style={styles.orderId} selectable testID="withdraw-active-order-id">
                {activeOrder.id}
              </Text>
            </View>
          ) : null}
        </View>
        <StickyCtaBottom>
          <Button
            text={t('rampOrders.v5.viewWithdrawal')}
            onPress={viewActiveP2P}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="withdraw-active-order/View"
          />
          <TextButton
            onPress={() => navigate(Screens.SupportContact)}
            style={styles.link}
            containerStyle={styles.centerLink}
            testID="withdraw-active-order/Help"
          >
            {t('rampWithdraw.help')}
          </TextButton>
        </StickyCtaBottom>
      </StateScreen>
    )
  }

  // A token without a known balance is missing from the list (cold start, store wipe): wait
  // for the fetch instead of saying there is nothing to withdraw. A failed fetch shows the
  // options; each flow checks the balance again.
  const balancesLoading = !copm && !tokenFetchError
  const pesosEmpty = !!copm && copm.balance.lte(0)
  const dollarsEmpty = !dollarsShown || (!!usdc && usdc.balance.lte(0))
  if (unlocked && !checkingActive && pesosEmpty && dollarsEmpty) {
    return (
      <StateScreen>
        <View style={styles.stateContent}>
          <StateCard
            variant="info"
            title={t('rampWithdraw.empty.title')}
            subtitle={t('rampWithdraw.empty.body')}
            testID="withdraw-empty"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('rampProviders.onramp.title')}
            onPress={navigateToDeposit}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="withdraw-empty/Deposit"
          />
          <Button
            text={t('homeActions.receive')}
            onPress={() => navigate(Screens.QRNavigator, { screen: Screens.QRCode })}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="withdraw-empty/Receive"
          />
        </StickyCtaBottom>
      </StateScreen>
    )
  }

  const loading = !unlocked || checkingActive || balancesLoading
  if (loading) {
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.content}>
          <View
            accessible
            accessibilityLabel={t('rampProviders.v5.loading')}
            accessibilityLiveRegion="polite"
            style={styles.rows}
            testID="withdraw-loading"
          >
            <SkeletonPlaceholder>
              <View style={styles.rows}>
                <View style={styles.skeletonRow} />
                <View style={styles.skeletonRow} />
              </View>
            </SkeletonPlaceholder>
            <Text style={styles.loadingText}>{t('rampProviders.v5.loading')}</Text>
          </View>
        </View>
      </Screen>
    )
  }

  // Retirar v5: amount, then destination, then the service (WithdrawMethod). A Rampa Externa
  // withdrawal on its way does not block a new one, and an open P2P one only blocks P2P: both
  // are pointed to above the amount.
  const directOnItsWay = bridgeShown && directWithdraw.status === 'awaiting_payout'
  return (
    <WithdrawEnterAmount
      notice={
        directOnItsWay ? (
          <InLineNotification
            variant={NotificationVariant.Info}
            title={t('rampWithdraw.activeDirect.title')}
            description={t('rampWithdraw.activeDirect.body')}
            ctaLabel={t('rampWithdraw.activeDirect.cta')}
            onPressCta={() =>
              openAfterPin(() => navigate(Screens.BridgeRampFlow, { direction: 'offramp' }))
            }
            testID="withdraw-active-direct"
          />
        ) : hasActiveOrder ? (
          <InLineNotification
            variant={NotificationVariant.Info}
            description={t('rampWithdraw.active.otherService', {
              p2p: t('rampProviders.tucopramp.name'),
              service: t('rampProviders.bridgeramp.name'),
            })}
            ctaLabel={t('rampOrders.v5.viewWithdrawal')}
            onPressCta={viewActiveP2P}
            testID="WithdrawEnterAmount/ActiveP2P"
          />
        ) : null
      }
    />
  )
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
    padding: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  stateContent: {
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.Thick24,
  },
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
  },
  body: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  rows: {
    gap: Spacing.Small12,
  },
  skeletonRow: {
    height: 72,
    borderRadius: Spacing.Small12,
  },
  loadingText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  list: {
    gap: Spacing.Small12,
    paddingVertical: Spacing.Regular16,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: Colors.gray2,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.Regular16,
  },
  rowLabel: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  rowValue: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    flexShrink: 1,
    textAlign: 'right',
  },
  orderId: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  link: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  centerLink: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
})
