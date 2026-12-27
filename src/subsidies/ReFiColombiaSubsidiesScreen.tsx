import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SubsidiesEvents, TabHomeEvents } from 'src/analytics/Events'
import { copLabel } from 'src/bridgeramp/display'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import { LabelValueRow } from 'src/components/Row'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import ReviewBox, { ReviewBoxRow } from 'src/earn/components/ReviewBox'
import RulesSteps from 'src/earn/components/RulesSteps'
import { feeLabels } from 'src/earn/feeLabels'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { goToActivity, useResultBackGuard } from 'src/earn/resultNavigation'
import i18n from 'src/i18n'
import { classifyError } from 'src/lib/errors'
import { useTransactionInFlight } from 'src/lib/useTransactionInFlight'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import { useFeatureGate } from 'src/statsig/hooks'
import { StatsigFeatureGates } from 'src/statsig/types'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { isClaimBlocked } from 'src/subsidies/claimBlocked'
import ReFiColombiaSubsidiesContract, {
  UBIClaimStatus,
} from 'src/subsidies/ReFiColombiaSubsidiesContract'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useCOPm } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { NetworkId } from 'src/transactions/types'
import { unlockWallet } from 'src/tucopramp/unlock'
import Logger from 'src/utils/Logger'
import { formatWeekdayDayMonthTime } from 'src/utils/time'
import { PreparedTransactionsResult } from 'src/viem/prepareTransactions'
import { walletAddressSelector } from 'src/web3/selectors'
import { Address } from 'viem'

const TAG = 'ReFiColombiaSubsidiesScreen'
const WEEK_SECONDS = 7 * 24 * 60 * 60
const APPLY_URL = 'https://tinyurl.com/SubsidiosReFiCol'
const CONTACT_URL = 'https://linktr.ee/reficolombia'

type Props = NativeStackScreenProps<StackParamList, Screens.ReFiColombiaSubsidies>

type ClaimPhase =
  | { kind: 'idle' }
  | { kind: 'claiming' }
  | { kind: 'success'; amount?: string; nextAt: number }
  | { kind: 'pending' }
  | { kind: 'failed' }

const formatDate = (seconds: number) => formatWeekdayDayMonthTime(seconds * 1000, i18n)

const openUrl = (url: string) => {
  Linking.openURL(url).catch((error) => Logger.warn(TAG, `Could not open ${url}`, error))
}

// Subsidio (redesign v5 s7-01..s7-09, s7-17, s7-22): one screen for the
// status, the claim review and the claim result in place.
export default function ReFiColombiaSubsidiesScreen({ navigation }: Props) {
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const walletAddress = useSelector(walletAddressSelector)
  const copm = useCOPm()
  const { start, advance, fail, abort } = useTransactionInFlight({ scopeToFlowKind: 'subsidy' })
  const [ubiStatus, setUbiStatus] = useState<UBIClaimStatus | null>(null)
  const [isChecking, setIsChecking] = useState(true)
  const [phase, setPhase] = useState<ClaimPhase>({ kind: 'idle' })
  const [prepared, setPrepared] = useState<PreparedTransactionsResult | null>(null)
  const busy = useRef(false)
  const feeSheetRef = useRef<BottomSheetModalRefType>(null)
  const feeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, NetworkId['celo-mainnet'])
  )
  // The selector returns a new array on every render; key the fee preview on
  // its contents instead.
  const feeCurrenciesKey = useMemo(
    () => feeCurrencies.map((tok) => `${tok.tokenId}:${tok.balance.toString()}`).join('|'),
    [feeCurrencies]
  )

  const inProgress = phase.kind === 'claiming'
  const finished = phase.kind === 'success' || phase.kind === 'pending'

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: t('reFiColombiaSubsidies.headerTitle'),
      headerShown: !inProgress && !finished && phase.kind !== 'failed',
      gestureEnabled: !inProgress && !finished,
    })
  }, [navigation, t, inProgress, finished, phase.kind])

  const onPressDone = useResultBackGuard({ inProgress, finished, onLeave: navigateHome })

  const checkUBIStatus = useCallback(async () => {
    if (!walletAddress) return
    setIsChecking(true)
    try {
      const status = await ReFiColombiaSubsidiesContract.getUBIStatus(walletAddress as Address)
      setUbiStatus(status)
      AppAnalytics.track(SubsidiesEvents.subsidies_screen_view, {
        claimableAmountCopm: status.isBeneficiary && !status.hasClaimedThisWeek ? 'claimable' : '0',
        hasHistory: !!status.lastClaimTimestamp,
      })
    } catch (error) {
      Logger.warn(TAG, 'Error checking UBI status', error)
      setUbiStatus(null)
    } finally {
      setIsChecking(false)
    }
  }, [walletAddress])

  useEffect(() => {
    void checkUBIStatus()
  }, [checkUBIStatus])

  const canClaim = !!ubiStatus?.isBeneficiary && !ubiStatus.hasClaimedThisWeek

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      if (!walletAddress || !canClaim || feeCurrencies.length === 0) {
        setPrepared(null)
        return
      }
      try {
        const result = await ReFiColombiaSubsidiesContract.prepareClaimTransaction(
          walletAddress as Address,
          feeCurrencies
        )
        if (!cancelled) setPrepared(result)
      } catch (error) {
        if (cancelled) return
        Logger.warn(TAG, 'Fee preview failed')
        captureBusinessError(error, {
          feature: 'reficolombia',
          provider: 'refi-colombia',
          action: 'preview_claim_fee',
          errorCode: 'rpc_error',
        })
        setPrepared(null)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletAddress, canClaim, feeCurrenciesKey])

  const fee = feeLabels(prepared, copm)
  // With both deposit services off, Recargar would ask for the PIN and then say not available.
  const pesosRechargeOn = useFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP)
  const dollarsRechargeOn = useFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP)
  const canRecharge = pesosRechargeOn || dollarsRechargeOn
  const noFeeBalance =
    prepared?.type === 'not-enough-balance-for-gas' ||
    (feeCurrencies.length > 0 && feeCurrencies.every((token) => !token.balance.gt(0)))

  const openReceive = () => navigate(Screens.QRNavigator, { screen: Screens.QRCode })

  const claim = async () => {
    if (!walletAddress || busy.current) return
    busy.current = true
    try {
      AppAnalytics.track(SubsidiesEvents.subsidies_claim_press, {
        claimableAmountCopm: 'claimable',
      })
      const unlocked = await unlockWallet(walletAddress, t('pinReason.claimSubsidy'))
      // A cancelled PIN keeps the review, with no error.
      if (!unlocked) return
      await send(walletAddress as Address)
    } finally {
      busy.current = false
    }
  }

  const send = async (wallet: Address) => {
    AppAnalytics.track(SubsidiesEvents.subsidies_claim_start, {
      claimableAmountCopm: 'claimable',
    })
    const flowId = start({
      flowKind: 'subsidy',
      steps: 1,
      preparedTransactions: [],
      networkId: NetworkId['celo-mainnet'],
    })
    advance(flowId, 'submitting')
    setPhase({ kind: 'claiming' })
    const claimedAt = Math.floor(Date.now() / 1000)
    try {
      const result = await ReFiColombiaSubsidiesContract.claimSubsidy(wallet)
      if (result.status === 'success') {
        ReFiColombiaSubsidiesContract.recordClaim(wallet, claimedAt)
        AppAnalytics.track(TabHomeEvents.refi_medellin_ubi_pressed)
        AppAnalytics.track(SubsidiesEvents.subsidies_claim_success, {
          claimableAmountCopm: 'claimable',
          transactionHash: result.txHash,
        })
        advance(flowId, 'succeeded')
        setPhase({ kind: 'success', amount: result.amount, nextAt: claimedAt + WEEK_SECONDS })
        return
      }
      if (result.status === 'pending') {
        abort(flowId)
        setPhase({ kind: 'pending' })
        return
      }
      fail(flowId, classifyError(new Error(result.error)))
      if (isClaimBlocked(result.code)) {
        AppAnalytics.track(SubsidiesEvents.subsidies_claim_blocked, {
          claimableAmountCopm: 'claimable',
          reason: result.code,
        })
        // The status changed under us: show what the contract says now.
        setPhase({ kind: 'idle' })
        await checkUBIStatus()
        return
      }
      AppAnalytics.track(SubsidiesEvents.subsidies_claim_error, {
        claimableAmountCopm: 'claimable',
        error: result.error,
      })
      setPhase({ kind: 'failed' })
    } catch (error) {
      Logger.warn(TAG, 'Claim failed', error)
      AppAnalytics.track(SubsidiesEvents.subsidies_claim_error, {
        claimableAmountCopm: 'claimable',
        error: error instanceof Error ? error.message : String(error),
      })
      fail(flowId, classifyError(error))
      setPhase({ kind: 'failed' })
    }
  }

  const formatTimeRemaining = (timestamp: number): string => {
    const remaining = timestamp - Math.floor(Date.now() / 1000)
    if (remaining <= 0) return t('reFiColombiaSubsidies.timeRemaining.availableNow')
    const days = Math.floor(remaining / (24 * 60 * 60))
    const hours = Math.floor((remaining % (24 * 60 * 60)) / (60 * 60))
    if (days > 0) {
      return t('reFiColombiaSubsidies.timeRemaining.daysAndHours', {
        days,
        daysPlural: days > 1 ? 's' : '',
        hours,
        hoursPlural: hours !== 1 ? 's' : '',
      })
    }
    return t('reFiColombiaSubsidies.timeRemaining.hoursOnly', {
      hours,
      hoursPlural: hours !== 1 ? 's' : '',
    })
  }

  const bottom = (children: React.ReactNode) => (
    <View style={{ paddingBottom: insets.bottom }}>
      <StickyCtaBottom>{children}</StickyCtaBottom>
    </View>
  )

  if (phase.kind !== 'idle') {
    return (
      <Screen padding={0}>
        <ScrollView contentContainerStyle={[styles.content, styles.centered]}>
          {phase.kind === 'claiming' && (
            <StateCard
              variant="loading"
              title={t('reFiColombiaSubsidies.result.claiming')}
              subtitle={t('statusStep.dontClose')}
              testID="ReFiColombiaSubsidies/Claiming"
            />
          )}
          {phase.kind === 'success' && (
            <StateCard
              variant="success"
              title={
                phase.amount
                  ? t('reFiColombiaSubsidies.result.claimedTitle', {
                      amount: copLabel(new BigNumber(phase.amount)),
                    })
                  : t('reFiColombiaSubsidies.result.claimedTitleNoAmount')
              }
              subtitle={t('reFiColombiaSubsidies.result.claimedBody', {
                date: formatDate(phase.nextAt),
              })}
              testID="ReFiColombiaSubsidies/Success"
            />
          )}
          {phase.kind === 'pending' && (
            <StateCard
              variant="warning"
              title={t('reFiColombiaSubsidies.result.pendingTitle')}
              subtitle={t('reFiColombiaSubsidies.result.pendingBody')}
              testID="ReFiColombiaSubsidies/Pending"
            />
          )}
          {phase.kind === 'failed' && (
            <StateCard
              variant="error"
              title={t('reFiColombiaSubsidies.result.failTitle')}
              subtitle={t('reFiColombiaSubsidies.result.failBody')}
              testID="ReFiColombiaSubsidies/Failed"
            />
          )}
        </ScrollView>
        {phase.kind === 'failed' &&
          bottom(
            <>
              <Button
                text={t('reFiColombiaSubsidies.error.retry')}
                onPress={() => void claim()}
                size={BtnSizes.FULL}
                testID="ReFiColombiaSubsidies/Retry"
              />
              <Button
                text={t('cancel')}
                onPress={() => setPhase({ kind: 'idle' })}
                type={BtnTypes.TERTIARY}
                size={BtnSizes.FULL}
                style={styles.secondButton}
                testID="ReFiColombiaSubsidies/ResultCancel"
              />
            </>
          )}
        {finished &&
          bottom(
            <>
              <Button
                text={t('done')}
                onPress={onPressDone}
                size={BtnSizes.FULL}
                testID="ReFiColombiaSubsidies/Done"
              />
              <Button
                text={t('statusStep.viewActivity')}
                onPress={goToActivity}
                type={BtnTypes.SECONDARY}
                size={BtnSizes.FULL}
                style={styles.secondButton}
                testID="ReFiColombiaSubsidies/ViewActivity"
              />
            </>
          )}
      </Screen>
    )
  }

  if (isChecking) {
    return (
      <Screen padding={0}>
        <View style={[styles.content, styles.centered]}>
          <StateCard
            variant="loading"
            title={t('reFiColombiaSubsidies.checking.title')}
            testID="ReFiColombiaSubsidies/Checking"
          />
        </View>
      </Screen>
    )
  }

  if (ubiStatus === null) {
    return (
      <Screen padding={0}>
        <View style={[styles.content, styles.centered]}>
          <StateCard
            variant="error"
            title={t('reFiColombiaSubsidies.error.title')}
            subtitle={t('reFiColombiaSubsidies.error.description')}
            testID="ReFiColombiaSubsidies/LoadError"
          />
        </View>
        {bottom(
          <Button
            text={t('reFiColombiaSubsidies.error.retry')}
            onPress={() => void checkUBIStatus()}
            size={BtnSizes.FULL}
            testID="ReFiColombiaSubsidies/LoadRetry"
          />
        )}
      </Screen>
    )
  }

  if (!ubiStatus.isBeneficiary) {
    return (
      <Screen padding={0}>
        <ScrollView
          contentContainerStyle={styles.content}
          testID="ReFiColombiaSubsidies/NotEnrolled"
        >
          <View>
            <Text style={styles.title}>{t('reFiColombiaSubsidies.notEligible.title')}</Text>
            <Text style={styles.subtitle}>
              {t('reFiColombiaSubsidies.notEligible.description')}
            </Text>
          </View>
          <Text style={styles.sectionTitle}>{t('reFiColombiaSubsidies.notEnrolled.howTitle')}</Text>
          <RulesSteps
            rules={[
              t('reFiColombiaSubsidies.notEnrolled.step1'),
              t('reFiColombiaSubsidies.notEnrolled.step2'),
              t('reFiColombiaSubsidies.notEnrolled.step3'),
            ]}
            testID="ReFiColombiaSubsidies/HowSteps"
          />
          <Text style={styles.subtitle}>{t('reFiColombiaSubsidies.notEligible.contact')}</Text>
        </ScrollView>
        {bottom(
          <>
            <Button
              text={t('reFiColombiaSubsidies.notEligible.applyButton')}
              onPress={() => openUrl(APPLY_URL)}
              size={BtnSizes.FULL}
              testID="ReFiColombiaSubsidies/Apply"
            />
            <Button
              text={t('reFiColombiaSubsidies.notEnrolled.contactCta')}
              onPress={() => openUrl(CONTACT_URL)}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              style={styles.secondButton}
              testID="ReFiColombiaSubsidies/Contact"
            />
          </>
        )}
      </Screen>
    )
  }

  if (ubiStatus.hasClaimedThisWeek) {
    const rows: ReviewBoxRow[] = []
    if (ubiStatus.nextClaimAvailable) {
      rows.push({
        label: t('reFiColombiaSubsidies.claimed.next'),
        value: formatDate(ubiStatus.nextClaimAvailable),
        strong: true,
        sub: t('reFiColombiaSubsidies.claimed.inTime', {
          time: formatTimeRemaining(ubiStatus.nextClaimAvailable),
        }),
        testID: 'ReFiColombiaSubsidies/Next',
      })
    }
    if (ubiStatus.lastClaimTimestamp) {
      rows.push({
        label: t('reFiColombiaSubsidies.claimed.last'),
        value: formatDate(ubiStatus.lastClaimTimestamp),
        dividerBefore: rows.length > 0,
        testID: 'ReFiColombiaSubsidies/Last',
      })
    }
    return (
      <Screen padding={0}>
        <ScrollView contentContainerStyle={styles.content} testID="ReFiColombiaSubsidies/Claimed">
          <View>
            <Text style={styles.title}>{t('reFiColombiaSubsidies.alreadyClaimed.title')}</Text>
            <Text style={styles.subtitle}>{t('reFiColombiaSubsidies.subtitle')}</Text>
          </View>
          {rows.length > 0 && <ReviewBox rows={rows} testID="ReFiColombiaSubsidies/ClaimedBox" />}
          <Text style={styles.note}>{t('reFiColombiaSubsidies.claimed.note')}</Text>
          <TextButton
            onPress={goToActivity}
            containerStyle={styles.link}
            testID="ReFiColombiaSubsidies/SeeAmount"
          >
            {t('reFiColombiaSubsidies.claimed.seeAmount')}
          </TextButton>
        </ScrollView>
        {bottom(
          <Button
            text={t('done')}
            onPress={() => navigation.goBack()}
            size={BtnSizes.FULL}
            testID="ReFiColombiaSubsidies/ClaimedDone"
          />
        )}
      </Screen>
    )
  }

  const rows: ReviewBoxRow[] = [
    {
      label: t('reFiColombiaSubsidies.claim.status'),
      value: t('reFiColombiaSubsidies.timeRemaining.availableNow'),
      valueColor: Colors.successDark,
      strong: true,
      testID: 'ReFiColombiaSubsidies/Status',
    },
    {
      label: t('earnFlow.review.youGet'),
      value: t('reFiColombiaSubsidies.claim.amountOnClaim'),
    },
    {
      label: t('reFiColombiaSubsidies.claim.arrivesTo'),
      value: t('reFiColombiaSubsidies.claim.yourPesos'),
    },
  ]
  if (fee) {
    rows.push({
      label: t('reviewStep.networkFee'),
      value: t('reviewStep.feeApprox', { amount: fee.estimated }),
      onPress: () => feeSheetRef.current?.snapToIndex(0),
      testID: 'ReFiColombiaSubsidies/Fee',
    })
  }

  return (
    <Screen padding={0}>
      <ScrollView contentContainerStyle={styles.content} testID="ReFiColombiaSubsidies/Review">
        <View>
          <Text style={styles.title}>{t('reFiColombiaSubsidies.title')}</Text>
          <Text style={styles.subtitle}>{t('reFiColombiaSubsidies.subtitle')}</Text>
        </View>
        <ReviewBox rows={rows} testID="ReFiColombiaSubsidies/ReviewBox" />
        <Text style={styles.rule} testID="ReFiColombiaSubsidies/Rule">
          {t('reFiColombiaSubsidies.claim.rule')}
        </Text>
        {noFeeBalance && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            description={t('earnFlow.amountStep.noFeeBalance')}
            // Without a way out this is a dead end for the people with the least money.
            ctaLabel={canRecharge ? t('tabHome.addCOPm') : t('tabHome.receiveMoney')}
            onPressCta={canRecharge ? navigateToDeposit : openReceive}
            ctaLabel2={canRecharge ? t('tabHome.receiveMoney') : null}
            onPressCta2={canRecharge ? openReceive : undefined}
            testID="ReFiColombiaSubsidies/NoFeeBalance"
          />
        )}
      </ScrollView>
      {bottom(
        <Button
          text={t('reFiColombiaSubsidies.eligible.claimButton')}
          onPress={() => void claim()}
          size={BtnSizes.FULL}
          disabled={noFeeBalance}
          testID="ReFiColombiaSubsidies/Claim"
        />
      )}
      <BottomSheet
        forwardedRef={feeSheetRef}
        title={t('reviewStep.networkFee')}
        testId="ReFiColombiaSubsidies/FeeSheet"
      >
        {fee && (
          <View style={styles.sheet}>
            <View style={styles.sheetBox}>
              <LabelValueRow
                label={t('earnFlow.collect.fee')}
                value={t('reviewStep.feeApprox', { amount: fee.estimated })}
              />
              <LabelValueRow label={t('earnFlow.review.feeMax')} value={fee.max} />
            </View>
            <Text style={styles.sheetText}>
              {fee.paidInPesos
                ? t('reFiColombiaSubsidies.claim.feeExplainer')
                : t('reFiColombiaSubsidies.claim.feeExplainerOther')}
            </Text>
            <Button
              text={t('earnFlow.review.feeOk')}
              onPress={() => feeSheetRef.current?.close()}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
            />
          </View>
        )}
      </BottomSheet>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { padding: Spacing.Regular16, gap: Spacing.Regular16, flexGrow: 1 },
  centered: { justifyContent: 'center' },
  title: { ...typeScale.titleSmall, color: Colors.black },
  subtitle: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
  sectionTitle: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  // Secondary: how often you can claim, small and grey under the button area.
  rule: { ...typeScale.bodyXSmall, color: Colors.gray4 },
  note: { ...typeScale.bodySmall, color: Colors.black },
  link: { minHeight: 44, justifyContent: 'center' },
  secondButton: { marginTop: Spacing.Smallest8 },
  sheet: { gap: Spacing.Regular16 },
  sheetBox: {
    backgroundColor: Colors.gray1,
    borderRadius: 12,
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  sheetText: { ...typeScale.bodySmall, color: Colors.gray4 },
})
