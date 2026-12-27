import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { partyCanTransact } from 'src/bridgeramp/api'
import { applyClientLimits, useUsdcTierRange } from 'src/bridgeramp/limits'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import { bridgeRampPartySelector } from 'src/bridgeramp/selectors'
import { useBridgeRampAvailability } from 'src/bridgeramp/useBridgeRampAvailability'
import { COPM_DECIMALS } from 'src/bridgeramp/mentoRouter'
import { usePrimaryWithdrawRoute, useWithdrawRouteTokens } from 'src/bridgeramp/withdrawRoute'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import Touchable from 'src/components/Touchable'
import ChooserRow from 'src/fiatExchanges/ChooserRow'
import RampPinCancelled from 'src/fiatExchanges/RampPinCancelled'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import RampWhichOneSheet from 'src/fiatExchanges/RampWhichOneSheet'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import {
  directPrefill,
  maskBreBKey,
  outsideDirectRange,
  outsideServiceLimits,
  p2pPrefill,
} from 'src/fiatExchanges/withdrawDraft'
import Help from 'src/icons/settings/Help'
import Clipboard from 'src/icons/ui/Clipboard'
import User from 'src/icons/user/User'
import { navigate, popToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { USDC_RAMP_GATES } from 'src/usdcramp/gates'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import { levelRefusalShort, useClientLimitsState } from 'src/tucopramp/clientLimits'
import { useHasActiveP2POfframp } from 'src/fiatExchanges/useHasActiveP2POfframp'
import { isBreBKeyPayoutEnabled } from 'src/tucopramp/payoutMethods'
import { offrampSavedPayoutProfilesSelector } from 'src/tucopramp/selectors'
import { unlockWallet } from 'src/tucopramp/unlock'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.WithdrawMethod>

// Retirar v5, step 3 of 4 (s3-30 / s3-30c): which service pays the draft. The chosen
// service opens with the amount and the destination already filled in.
export default function WithdrawMethod({ route }: Props) {
  const { draft } = route.params
  const { t } = useTranslation()
  const walletAddress = useSelector(walletAddressSelector)
  const party = useSelector(bridgeRampPartySelector)
  const profiles = useSelector(offrampSavedPayoutProfilesSelector)
  const p2pShown = getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
  const bridgeShown = getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP)
  const verified = !!party.value && partyCanTransact(party.value)
  // Retirar's entry already asked the server; this reads its answer.
  const p2pActive = useHasActiveP2POfframp(false)
  const { status: unlockStatus, retry: retryUnlock } = useRampUnlock(
    'rampProviders.pinReason.withdraw'
  )
  const unlocked = unlockStatus === 'unlocked'
  const p2pLimits = useClientLimitsState('p2p', unlocked && p2pShown)
  const directLimits = useClientLimitsState('direct', unlocked && bridgeShown)
  const tierRange = useUsdcTierRange('withdraw')
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0)
  const sheetRef = useRef<BottomSheetModalRefType>(null)
  const opening = useRef(false)

  const copm = useTokenInfo(networkConfig.copmTokenId)
  const usdc = useTokenInfo(networkConfig.usdcTokenId)
  const hasDollars = !!usdc && usdc.balance.gt(0)
  const amount = new BigNumber(draft.amount)
  const amountText = draft.currency === 'pesos' ? copLabel(amount) : usdLabel(amount)
  const destination = draft.destination
  const subtitle =
    destination.kind === 'p2p_account'
      ? t('rampWithdraw.method.subtitleAccount', {
          amount: amountText,
          last4: destination.accountNumber.slice(-4),
        })
      : t('rampWithdraw.method.subtitleKey', {
          amount: amountText,
          key:
            destination.kind === 'direct_key'
              ? destination.keyMasked
              : maskBreBKey(destination.key),
        })

  const p2p = p2pPrefill(draft)
  const direct = directPrefill(draft)

  // Last used: where this destination comes from (a key verified by TuCOP Ramp, or a payout
  // profile saved by an earlier TuCOP Ramp P2P withdrawal).
  const savedForP2P =
    destination.kind !== 'direct_key' &&
    profiles.some((profile) =>
      destination.kind === 'p2p_key'
        ? profile.bre_b_key?.trim().toLowerCase() === destination.key.trim().toLowerCase()
        : profile.bank_code === destination.bankCode &&
          profile.bank_account_number === destination.accountNumber
    )
  const lastUsed = destination.kind === 'direct_key' ? 'direct' : savedForP2P ? 'p2p' : null

  // The unlock lasts 600 s: a service opened later may need the PIN again.
  const openAfterPin = (service: string, open: () => void) => {
    if (opening.current) return
    opening.current = true
    unlockWallet(walletAddress, t('rampProviders.pinReason.openService', { service }))
      .then((ok) => {
        if (ok) open()
      })
      .catch(() => undefined)
      .finally(() => {
        opening.current = false
      })
  }

  const openP2P = () => {
    if (!p2p) return
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_p2p',
      direction: 'offramp',
    })
    openAfterPin(t('rampProviders.tucopramp.name'), () =>
      navigate(Screens.TuCOPRampOfframpFlow, { prefill: p2p })
    )
  }

  const openDirect = () => {
    if (!direct) return
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_bridge',
      direction: 'offramp',
    })
    openAfterPin(t('rampProviders.bridgeramp.name'), () =>
      navigate(Screens.BridgeRampFlow, { direction: 'offramp', prefill: direct })
    )
  }

  // A typed key the direct service does not know yet: open it to verify the identity or add the
  // key there, with the amount kept. Not a dead end.
  const directSetup =
    bridgeShown && destination.kind === 'p2p_key' && !direct
      ? verified
        ? 'addKey'
        : 'verify'
      : null
  const openDirectSetup = () => {
    AppAnalytics.track(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_bridge',
      direction: 'offramp',
    })
    openAfterPin(t('rampProviders.bridgeramp.name'), () =>
      navigate(Screens.BridgeRampFlow, {
        direction: 'offramp',
        prefill: {
          currency: draft.currency,
          amount: draft.amount,
          destinationId: '',
          // The key typed in Retirar is verified there, not typed again.
          ...(destination.kind === 'p2p_key' ? { breBKey: destination.key } : {}),
        },
      })
    )
  }

  // Pesos are swapped first: the primary route prices them at any hour, the on-chain market
  // (oracle) only in its hours. Dollars need no swap, so neither check applies to them.
  const pesos = draft.currency === 'pesos'
  const checkDirect = bridgeShown && unlocked && pesos
  const availability = useBridgeRampAvailability(checkDirect, availabilityAttempt)
  const routeTokens = useWithdrawRouteTokens()
  const copmIn = pesos
    ? BigInt(amount.shiftedBy(COPM_DECIMALS).integerValue(BigNumber.ROUND_DOWN).toFixed(0))
    : null
  const primaryRoute = usePrimaryWithdrawRoute(
    walletAddress,
    copmIn,
    routeTokens,
    checkDirect && destination.kind === 'direct_key',
    availabilityAttempt
  )
  const oracleClosed = availability.state === 'unavailable' || availability.state === 'error'
  const bridgeBlocked =
    pesos && oracleClosed && destination.kind === 'direct_key' && primaryRoute !== true
  // 'unavailable' is the pesos price closed outside banking hours: retrying does not help.
  const bridgeOffHours = bridgeBlocked && availability.state === 'unavailable'
  const bridgeError = bridgeBlocked && availability.state === 'error'
  const directChecking =
    checkDirect &&
    (availability.state === 'checking' ||
      (oracleClosed && destination.kind === 'direct_key' && primaryRoute === null))

  if (unlockStatus === 'cancelled') {
    return (
      <RampPinCancelled
        title={t('rampWithdraw.pinCancelled.title')}
        body={t('rampWithdraw.pinCancelled.body')}
        onRetry={retryUnlock}
        testID="WithdrawMethod/PinCancelled"
      />
    )
  }

  const p2pLevelRefusal = levelRefusalShort(t, p2pLimits.limits, 'p2p_offramp')
  const p2pReason = p2pActive
    ? t('rampWithdraw.method.p2pActive')
    : draft.currency === 'dollars'
      ? t('rampWithdraw.method.p2pNoDollars')
      : p2pLevelRefusal
        ? p2pLevelRefusal
        : destination.kind !== 'p2p_account' && !isBreBKeyPayoutEnabled()
          ? t('rampWithdraw.method.p2pBankOnly')
          : !p2p
            ? t('rampWithdraw.method.p2pNeedsFullKey')
            : outsideServiceLimits(amount, draft.currency, p2pLimits.limits?.services.p2p_offramp)
              ? t('rampWithdraw.method.outOfLimits')
              : null
  const directReason =
    destination.kind === 'p2p_account'
      ? t('rampWithdraw.method.directKeysOnly')
      : !direct && !directSetup
        ? t('rampWithdraw.method.directNeedsVerifiedKey')
        : bridgeOffHours
          ? // The pill already says it is not available: the reason gives the way out, and
            // points to Dolares only when the user has some.
            getFeatureGate(USDC_RAMP_GATES.offramp) && hasDollars
            ? t('pesosUnavailable.tryDollars')
            : t('pesosUnavailable.plain')
          : bridgeError
            ? t('rampProviders.unreachableShort')
            : outsideServiceLimits(
                  amount,
                  draft.currency,
                  directLimits.limits?.services.withdraw
                ) ||
                outsideDirectRange(amount, draft.currency, {
                  usd: applyClientLimits(tierRange, directLimits.limits, 'withdraw'),
                  copPerUsd:
                    copm?.priceUsd && copm.priceUsd.gt(0)
                      ? new BigNumber(1).dividedBy(copm.priceUsd)
                      : null,
                })
              ? t('rampWithdraw.method.outOfLimits')
              : null
  const shown = [p2pShown ? p2pReason : undefined, bridgeShown ? directReason : undefined].filter(
    (reason) => reason !== undefined
  )
  const noneUsable = shown.length > 0 && shown.every((reason) => !!reason)
  // The way out matches the cause: another destination helps when a service refuses this one
  // (an account, a key it does not know); otherwise it is the amount or the currency, both on
  // step 1. Either way, what was typed is kept.
  const destinationReasons = [
    t('rampWithdraw.method.directKeysOnly'),
    t('rampWithdraw.method.directNeedsVerifiedKey'),
    t('rampWithdraw.method.p2pNeedsFullKey'),
    t('rampWithdraw.method.p2pBankOnly'),
  ]
  const exitToDestination = noneUsable && shown.some((r) => destinationReasons.includes(r!))
  // Pesos cannot be priced now but Dolares can go out: the way out is one tap to step 1 in Dolares.
  const exitToDollars =
    noneUsable &&
    draft.currency === 'pesos' &&
    bridgeShown &&
    bridgeOffHours &&
    getFeatureGate(USDC_RAMP_GATES.offramp) &&
    hasDollars
  const loading = !unlocked || directChecking

  const p2pRow = p2pShown ? (
    <ChooserRow
      key="p2p"
      testID="WithdrawMethod/P2P"
      icon={<Clipboard color={Colors.primary} size={20} />}
      serviceName={t('rampProviders.tucopramp.name')}
      headline={t('rampWithdraw.method.p2pHeadline')}
      body={t('rampWithdraw.method.p2pBody')}
      summary={t('rampWithdraw.method.p2pSummary')}
      pill={lastUsed === 'p2p' ? t('rampProviders.v5.lastUsed') : null}
      disabledPill={t('rampProviders.v5.unavailable')}
      disabledReason={p2pReason}
      onPress={openP2P}
    />
  ) : null
  const directRow = bridgeShown ? (
    <ChooserRow
      key="direct"
      testID="WithdrawMethod/Direct"
      icon={<User color={Colors.primary} size={20} />}
      serviceName={t('rampProviders.bridgeramp.name')}
      headline={
        verified
          ? t('rampWithdraw.method.directHeadlineVerified')
          : t('rampProviders.v5.direct.headline')
      }
      body={
        verified ? t('rampWithdraw.method.directBodyVerified') : t('rampWithdraw.method.directBody')
      }
      summary={
        directSetup === 'verify'
          ? t('rampWithdraw.method.directVerifyFirst')
          : directSetup === 'addKey'
            ? t('rampWithdraw.method.directVerifyKey')
            : t('rampWithdraw.method.directSummary')
      }
      pill={lastUsed === 'direct' ? t('rampProviders.v5.lastUsed') : null}
      disabledPill={t('rampProviders.v5.unavailable')}
      disabledReason={directReason}
      onPress={directSetup ? openDirectSetup : openDirect}
      footer={
        bridgeError && destination.kind === 'direct_key' ? (
          <TextButton
            onPress={() => setAvailabilityAttempt((value) => value + 1)}
            style={styles.link}
            containerStyle={styles.linkContainer}
            testID="WithdrawMethod/DirectRetry"
          >
            {t('rampProviders.retry')}
          </TextButton>
        ) : null
      }
    />
  ) : null
  // With one service unavailable the usable one goes first; otherwise the last used leads.
  const p2pUsable = p2pShown && !p2pReason
  const directUsable = bridgeShown && !directReason
  const directFirst =
    p2pShown && bridgeShown && p2pUsable !== directUsable ? directUsable : lastUsed === 'direct'
  const rows = directFirst ? [directRow, p2pRow] : [p2pRow, directRow]

  return (
    <Screen edges={['bottom']} padding={0}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <RampStepBadge action="withdraw" step={{ step: 3, total: 4 }} />
        <Text style={styles.title}>{t('rampWithdraw.method.title')}</Text>
        <Text style={styles.subtitle} testID="WithdrawMethod/Subtitle">
          {subtitle}
        </Text>
        {loading ? (
          <View testID="WithdrawMethod/Loading">
            <SkeletonPlaceholder>
              <View style={styles.rows}>
                <View style={styles.skeletonRow} />
                <View style={styles.skeletonRow} />
              </View>
            </SkeletonPlaceholder>
          </View>
        ) : (
          <View style={styles.rows}>
            {rows}
            {!p2pShown && !bridgeShown ? (
              <Text style={styles.subtitle} testID="WithdrawMethod/None">
                {t('rampProviders.noneAvailable')}
              </Text>
            ) : null}
          </View>
        )}
        {/* With no service usable there is nothing to choose, and the rows need the room at 320. */}
        {noneUsable && !loading ? null : (
          <Touchable
            onPress={() => sheetRef.current?.snapToIndex(0)}
            accessibilityRole="button"
            accessibilityLabel={t('rampProviders.v5.whichOne')}
            style={styles.linkContainer}
            testID="WithdrawMethod/WhichOne"
          >
            <View style={styles.linkRow}>
              <Help size={16} color={Colors.primary} />
              <Text style={styles.link}>{t('rampProviders.v5.whichOne')}</Text>
            </View>
          </Touchable>
        )}
      </ScrollView>
      {noneUsable && !loading ? (
        <StickyCtaBottom>
          {exitToDollars ? (
            <Button
              text={t('rampWithdraw.amount.useDollars')}
              onPress={() =>
                popToScreen(Screens.SelectRampProvider, {
                  direction: 'offramp',
                  useDollars: Date.now(),
                })
              }
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="WithdrawMethod/UseDollars"
            />
          ) : exitToDestination ? (
            <Button
              text={t('rampWithdraw.method.changeDestination')}
              onPress={() => popToScreen(Screens.WithdrawDestination, { draft })}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID="WithdrawMethod/ChangeDestination"
            />
          ) : (
            <Button
              text={t('rampWithdraw.method.changeAmount')}
              onPress={() => popToScreen(Screens.SelectRampProvider, { direction: 'offramp' })}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID="WithdrawMethod/ChangeAmount"
            />
          )}
        </StickyCtaBottom>
      ) : null}
      <RampWhichOneSheet
        forwardedRef={sheetRef}
        direction="offramp"
        p2pShown={p2pShown}
        directShown={bridgeShown}
        onViewLevel={() => {
          sheetRef.current?.dismiss()
          navigate(Screens.RampLevelScreen)
        }}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  title: { ...typeScale.titleMedium, color: Colors.black },
  subtitle: { ...typeScale.bodyMedium, color: Colors.gray4 },
  rows: { gap: Spacing.Small12 },
  skeletonRow: { height: 72, borderRadius: Spacing.Small12 },
  link: { ...typeScale.labelSemiBoldSmall, color: Colors.primary },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.Tiny4 },
  linkContainer: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
})
