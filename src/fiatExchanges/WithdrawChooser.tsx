import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { partyCanTransact } from 'src/bridgeramp/api'
import { copLabel } from 'src/bridgeramp/display'
import { bridgeRampPartySelector } from 'src/bridgeramp/selectors'
import {
  BridgeRampAvailability,
  useBridgeRampAvailability,
} from 'src/bridgeramp/useBridgeRampAvailability'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import Touchable from 'src/components/Touchable'
import ChooserRow from 'src/fiatExchanges/ChooserRow'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { useHasActiveP2POfframp } from 'src/fiatExchanges/useHasActiveP2POfframp'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import Clipboard from 'src/icons/ui/Clipboard'
import User from 'src/icons/user/User'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import {
  offrampActiveCheckStatusSelector,
  offrampActiveOrderDetailSelector,
} from 'src/tucopramp/selectors'
import { unlockWallet } from 'src/tucopramp/unlock'
import { getDatetimeDisplayString } from 'src/utils/time'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

// Remounting (new key) restarts the availability check right away: that is the retry.
function BridgeAvailability({
  enabled,
  children,
}: {
  enabled: boolean
  children: (availability: BridgeRampAvailability) => React.ReactElement
}) {
  const availability = useBridgeRampAvailability(enabled)
  return children(availability)
}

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
  const party = useSelector(bridgeRampPartySelector)
  const activeCheckStatus = useSelector(offrampActiveCheckStatusSelector)
  const activeOrder = useSelector(offrampActiveOrderDetailSelector)
  const copm = useTokenInfo(networkConfig.copmTokenId)
  const usdc = useTokenInfo(networkConfig.usdcTokenId)
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0)
  const opening = useRef(false)

  const p2pShown = getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
  const bridgeShown = getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP)
  const dollarsShown = getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)
  const verified = !!party.value && partyCanTransact(party.value)

  const hasActiveOrder = useHasActiveP2POfframp(unlocked && p2pShown)

  useEffect(() => {
    if (unlocked) AppAnalytics.track(FiatExchangeEvents.ramp_chooser_open, { direction: 'offramp' })
  }, [unlockStatus])

  // The unlock lasts 600 s: a flow opened later may need the PIN again.
  const openAfterPin = (open: () => void) => {
    if (opening.current) return
    opening.current = true
    unlockWallet(walletAddress)
      .then((ok) => {
        if (ok) open()
      })
      .catch(() => undefined)
      .finally(() => {
        opening.current = false
      })
  }

  const openP2P = () => {
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_p2p',
      direction: 'offramp',
    })
    openAfterPin(() => navigate(Screens.TuCOPRampOfframpFlow))
  }

  const openBridge = () => {
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_bridge',
      direction: 'offramp',
    })
    openAfterPin(() => navigate(Screens.BridgeRampFlow, { direction: 'offramp' }))
  }

  if (unlockStatus === 'cancelled') {
    return (
      <StateScreen>
        <View style={styles.stateContent}>
          <StateCard
            variant="info"
            title={t('rampWithdraw.pinCancelled.title')}
            subtitle={t('rampWithdraw.pinCancelled.body')}
            testID="withdraw-pin-cancelled"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('rampOrders.pinRequired.cta')}
            onPress={retryUnlock}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="withdraw-pin-cancelled/EnterPin"
          />
          <Button
            text={t('rampCommon.backHome')}
            onPress={navigateHome}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="withdraw-pin-cancelled/Home"
          />
        </StickyCtaBottom>
      </StateScreen>
    )
  }

  const checkingActive =
    p2pShown && (activeCheckStatus === 'idle' || activeCheckStatus === 'checking')

  if (unlocked && !checkingActive && hasActiveOrder) {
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
          <Text style={styles.body}>{t('rampWithdraw.active.body')}</Text>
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
            onPress={() => openAfterPin(() => navigate(Screens.TuCOPRampOfframpFlow))}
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

  const pesosEmpty = !copm?.balance || copm.balance.lte(0)
  const dollarsEmpty = !dollarsShown || !usdc?.balance || usdc.balance.lte(0)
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

  return (
    <BridgeAvailability key={availabilityAttempt} enabled={bridgeShown && unlocked}>
      {(availability) => {
        const bridgeUnreachable =
          availability.state === 'unavailable' || availability.state === 'error'
        const loading =
          !unlocked || checkingActive || (bridgeShown && availability.state === 'checking')
        return (
          <Screen edges={['bottom']} padding={0}>
            <View style={styles.content}>
              <Text style={styles.title}>{t('rampWithdraw.method.title')}</Text>
              {loading ? (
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
              ) : (
                <View style={styles.rows}>
                  {p2pShown ? (
                    <ChooserRow
                      testID="ramp-provider-tucopramp"
                      icon={<Clipboard color={Colors.primary} size={20} />}
                      serviceName={t('rampProviders.tucopramp.name')}
                      headline={t('rampWithdraw.method.p2pHeadline')}
                      body={t('rampWithdraw.method.p2pBody')}
                      onPress={openP2P}
                    />
                  ) : null}
                  {bridgeShown ? (
                    <ChooserRow
                      testID="ramp-provider-bridgeramp"
                      icon={<User color={Colors.primary} size={20} />}
                      serviceName={t('rampProviders.bridgeramp.name')}
                      headline={
                        verified
                          ? t('rampWithdraw.method.directHeadlineVerified')
                          : t('rampProviders.v5.direct.headline')
                      }
                      body={
                        verified
                          ? t('rampWithdraw.method.directBodyVerified')
                          : t('rampWithdraw.method.directBody')
                      }
                      disabledPill={t('rampProviders.v5.unavailable')}
                      disabledReason={
                        bridgeUnreachable ? t('rampProviders.unreachableShort') : null
                      }
                      onPress={openBridge}
                      footer={
                        bridgeUnreachable ? (
                          <TextButton
                            onPress={() => setAvailabilityAttempt((value) => value + 1)}
                            style={styles.link}
                            containerStyle={styles.linkContainer}
                            testID="ramp-provider-bridgeramp-retry"
                          >
                            {t('rampProviders.retry')}
                          </TextButton>
                        ) : null
                      }
                    />
                  ) : null}
                  {!p2pShown && !bridgeShown ? (
                    <Text style={styles.body} testID="ramp-provider-none">
                      {t('rampProviders.noneAvailable')}
                    </Text>
                  ) : null}
                </View>
              )}

              <Touchable
                onPress={() => navigate(Screens.TuCOPRampOrdersScreen)}
                accessibilityRole="button"
                testID="ramp-orders"
                style={styles.ordersLinkTouchable}
              >
                <Text style={styles.ordersLink}>{t('rampOrders.entry')}</Text>
              </Touchable>
            </View>
          </Screen>
        )
      }}
    </BridgeAvailability>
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
  linkContainer: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
  },
  centerLink: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  ordersLinkTouchable: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
  ordersLink: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.primary,
  },
})
