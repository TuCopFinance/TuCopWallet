import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarthquakeDonationEvents } from 'src/analytics/Events'
import { copLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CustomHeader from 'src/components/header/CustomHeader'
import { executeEarthquakeDonation } from 'src/donation/earthquake/saga'
import {
  matchFor,
  useDonationConfig,
  useDonationPrepare,
} from 'src/donation/earthquake/useDonationPrepare'
import ReviewBox from 'src/earn/components/ReviewBox'
import { goToActivity, useResultBackGuard } from 'src/earn/resultNavigation'
import { inFlightByIdSelector } from 'src/lib/useTransactionInFlight/selectors'
import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

type Props = NativeStackScreenProps<StackParamList, Screens.EarthquakeDonationReview>

const newFlowId = () => `donation-${Date.now()}-${Math.floor(Math.random() * 1e6)}`

// Donar 3 de 3 (redesign v5 s7-12) with sending (s7-13) and failure (s7-15)
// in place. Success navigates to the thank-you screen from the saga.
export default function EarthquakeDonationReviewScreen({ navigation, route }: Props) {
  const { amountWhole } = route.params
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const dispatch = useDispatch()
  const config = useDonationConfig()
  const typedAmount = useMemo(() => new BigNumber(amountWhole), [amountWhole])
  // Bumped after a failed attempt so the fee is checked again before a retry.
  const [prepareRound, setPrepareRound] = useState(0)
  const { result, loading, feeLabel } = useDonationPrepare(typedAmount, prepareRound)
  // When the fee leaves no room for the whole amount, the review shows and
  // sends the lowered whole-peso amount, so the PIN prompt and the receipt match.
  const lowered = result?.type === 'need-decrease-spend-amount-for-gas'
  const amount = lowered
    ? result.decreasedSpendAmount.integerValue(BigNumber.ROUND_DOWN)
    : typedAmount
  const canDonate = result?.type === 'possible' || (lowered && amount.gt(0))
  const amountLabel = copLabel(amount)
  const match = matchFor(amount, config.matchPercentage)
  // One flow id per attempt; the saga records its progress under it.
  const [flowId, setFlowId] = useState<string | null>(null)
  const flow = useSelector((state) => (flowId ? inFlightByIdSelector(state, flowId) : undefined))

  const failed = flow?.status === 'failed'
  useEffect(() => {
    if (failed) setPrepareRound((round) => round + 1)
  }, [failed])
  // Sent but not confirmed in time: never offer a retry (it would donate twice).
  const unconfirmed = flow?.status === 'pending-confirmation'
  const sending = !!flow && !failed && !unconfirmed

  useLayoutEffect(() => {
    navigation.setOptions({ gestureEnabled: !sending && !unconfirmed })
  }, [navigation, sending, unconfirmed])

  useResultBackGuard({ inProgress: sending, finished: unconfirmed, onLeave: navigateHome })

  const donate = () => {
    if (sending || !canDonate || loading) return
    AppAnalytics.track(EarthquakeDonationEvents.earthquake_donation_donate_press, {
      amountUsd: amount.toFixed(0),
      source: 'card',
    })
    const id = newFlowId()
    setFlowId(id)
    dispatch(
      executeEarthquakeDonation({ amountWhole: amount.toFixed(0), source: 'card', flowId: id })
    )
  }

  if (unconfirmed) {
    return (
      <Screen padding={0}>
        <View style={[styles.content, styles.resultContent]}>
          <StateCard
            variant="info"
            title={t('earthquakeDonation.result.pendingTitle')}
            subtitle={t('earthquakeDonation.result.pendingBody', { amount: amountLabel })}
            testID="EarthquakeDonationReview/Pending"
          />
        </View>
        <View style={{ paddingBottom: insets.bottom }}>
          <StickyCtaBottom>
            <Button
              text={t('statusStep.viewActivity')}
              onPress={goToActivity}
              size={BtnSizes.FULL}
              testID="EarthquakeDonationReview/ViewActivity"
            />
            <Button
              text={t('done')}
              onPress={navigateHome}
              type={BtnTypes.TERTIARY}
              size={BtnSizes.FULL}
              style={styles.secondButton}
              testID="EarthquakeDonationReview/Done"
            />
          </StickyCtaBottom>
        </View>
      </Screen>
    )
  }

  if (sending || failed) {
    return (
      <Screen padding={0}>
        <View style={[styles.content, styles.resultContent]}>
          {sending ? (
            <StateCard
              variant="loading"
              title={t('earthquakeDonation.result.sending')}
              subtitle={t('statusStep.dontClose')}
              testID="EarthquakeDonationReview/Sending"
            />
          ) : (
            <StateCard
              variant="error"
              title={t('earthquakeDonation.result.failTitle')}
              subtitle={t('earthquakeDonation.result.failBody', { amount: amountLabel })}
              testID="EarthquakeDonationReview/Failed"
            />
          )}
        </View>
        {failed && (
          <View style={{ paddingBottom: insets.bottom }}>
            <StickyCtaBottom>
              <Button
                text={t('statusStep.retry')}
                onPress={donate}
                size={BtnSizes.FULL}
                disabled={!canDonate}
                showLoading={loading}
                testID="EarthquakeDonationReview/Retry"
              />
              <Button
                text={t('cancel')}
                onPress={() => setFlowId(null)}
                type={BtnTypes.TERTIARY}
                size={BtnSizes.FULL}
                style={styles.secondButton}
                testID="EarthquakeDonationReview/ResultCancel"
              />
            </StickyCtaBottom>
          </View>
        )}
      </Screen>
    )
  }

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('review')}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <StepProgress step={3} totalSteps={3} testID="EarthquakeDonationReview/StepProgress" />
        <View style={styles.heading}>
          <Text style={styles.title}>{t('earthquakeDonation.review.title')}</Text>
          <Text style={styles.subtitle}>{t('reviewStep.cannotUndo')}</Text>
        </View>
        <ReviewBox
          testID="EarthquakeDonationReview/Box"
          rows={[
            {
              label: t('earthquakeDonation.review.youDonate'),
              value: amountLabel,
              strong: true,
              testID: 'EarthquakeDonationReview/Amount',
            },
            {
              label: t('earthquakeDonation.review.match'),
              value: `+${copLabel(match)}`,
              valueColor: Colors.successDark,
              testID: 'EarthquakeDonationReview/Match',
            },
            {
              label: t('earthquakeDonation.review.total'),
              value: copLabel(amount.plus(match)),
              testID: 'EarthquakeDonationReview/Total',
            },
            {
              label: t('reviewStep.networkFee'),
              value: feeLabel ? t('reviewStep.feeApprox', { amount: feeLabel }) : '-',
              testID: 'EarthquakeDonationReview/Fee',
            },
          ]}
        />
        {lowered && (
          <Text style={styles.lowered} testID="EarthquakeDonationReview/Lowered">
            {t('earthquakeDonation.review.lowered', { amount: copLabel(typedAmount) })}
          </Text>
        )}
        <View style={styles.toBox} testID="EarthquakeDonationReview/To">
          <Text style={styles.toLabel}>{t('earthquakeDonation.review.to')}</Text>
          {/* Full address on one line, never cut: the one deliberate exception to 12 px. */}
          <Text
            style={styles.address}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.5}
            testID="EarthquakeDonationReview/Address"
          >
            {config.destinationAddress}
          </Text>
        </View>
      </ScrollView>
      <View style={{ paddingBottom: insets.bottom }}>
        <StickyCtaBottom>
          <Button
            text={t('earthquakeDonation.review.cta', { amount: amountLabel })}
            onPress={donate}
            size={BtnSizes.FULL}
            disabled={!canDonate}
            showLoading={loading}
            testID="EarthquakeDonationReview/Donate"
          />
          <Button
            text={t('cancel')}
            onPress={() => navigation.goBack()}
            type={BtnTypes.TERTIARY}
            size={BtnSizes.FULL}
            style={styles.secondButton}
            testID="EarthquakeDonationReview/Cancel"
          />
        </StickyCtaBottom>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { padding: Spacing.Regular16, gap: Spacing.Regular16, flexGrow: 1 },
  resultContent: { justifyContent: 'center' },
  heading: { gap: Spacing.Tiny4 },
  title: { ...typeScale.titleSmall, color: Colors.black },
  subtitle: { ...typeScale.bodySmall, color: Colors.gray4 },
  toBox: {
    backgroundColor: Colors.gray1,
    borderRadius: 12,
    padding: Spacing.Regular16,
    gap: Spacing.Tiny4,
  },
  toLabel: { ...typeScale.bodySmall, color: Colors.gray4 },
  lowered: { ...typeScale.bodySmall, color: Colors.gray4 },
  address: { ...typeScale.bodySmall, color: Colors.black },
  secondButton: { marginTop: Spacing.Smallest8 },
})
