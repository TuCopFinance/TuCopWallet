import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { copLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CustomHeader from 'src/components/header/CustomHeader'
import ReviewBox, { ReviewBoxRow } from 'src/earn/components/ReviewBox'
import MarranitosContract, {
  DEVELOPER_FEE_PERCENT,
  MarranitoWithdrawError,
} from 'src/earn/marranitos/MarranitosContract'
import { goToActivity, goToMyInvestments, useResultBackGuard } from 'src/earn/resultNavigation'
import { useMarranitoStakes } from 'src/earn/useInvestments'
import i18n from 'src/i18n'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { unlockWallet } from 'src/tucopramp/unlock'
import Logger from 'src/utils/Logger'
import { formatDayMonthYear } from 'src/utils/time'
import { walletAddressSelector } from 'src/web3/selectors'
import { Address, formatEther } from 'viem'

const TAG = 'earn/marranitos/MarranitoWithdrawReviewScreen'

type Props = NativeStackScreenProps<StackParamList, Screens.MarranitoWithdrawReview>

type Phase = 'review' | 'sending' | 'success' | 'pending' | 'error' | 'already'

const formatDate = (seconds: bigint) => formatDayMonthYear(Number(seconds) * 1000, i18n)

// Retiro de un Marranito (redesign v5 s6-24) with the result in place (s6-53).
// The deployed contract has no early withdraw, so a running term shows when
// the Marranito can be withdrawn instead of the v5 s6-52 early charge.
export default function MarranitoWithdrawReviewScreen({ navigation, route }: Props) {
  const { stakeIndex } = route.params
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const walletAddress = useSelector(walletAddressSelector)
  const { stakes, stakesKnown, stakesLoading, loadStakes } = useMarranitoStakes()
  const [phase, setPhase] = useState<Phase>('review')
  const busy = useRef(false)
  // Chain time decides early vs ended; the phone clock may be wrong.
  const [chainNow, setChainNow] = useState<bigint | null>(null)
  const [resultLabel, setResultLabel] = useState<string | null>(null)
  const [payout, setPayout] = useState<bigint | null>(null)
  const [payoutFailed, setPayoutFailed] = useState(false)

  const readChainTime = useCallback(() => {
    MarranitosContract.chainTime()
      .then(setChainNow)
      .catch((error) => {
        // withdrawStake checks the chain again and never takes an unseen charge.
        Logger.warn(TAG, 'Chain time read failed, using the device clock', error)
        setChainNow(BigInt(Math.floor(Date.now() / 1000)))
      })
  }, [])

  useEffect(() => {
    readChainTime()
  }, [readChainTime])

  useEffect(() => {
    if (!stakesKnown) loadStakes(false)
  }, [stakesKnown, loadStakes])

  const inProgress = phase === 'sending'
  const finished = phase === 'success' || phase === 'pending' || phase === 'already'

  useLayoutEffect(() => {
    navigation.setOptions({ headerShown: false, gestureEnabled: !inProgress && !finished })
  }, [navigation, inProgress, finished])

  const onPressDone = useResultBackGuard({ inProgress, finished, onLeave: goToMyInvestments })

  const stake = stakes.find((s) => s.index === stakeIndex)
  // Kept for the result: after a withdraw the stake leaves the list.
  const [shownStake, setShownStake] = useState(stake)
  useEffect(() => {
    if (stake && phase === 'review') setShownStake(stake)
  }, [stake, phase])
  const current = phase === 'review' ? stake : shownStake
  const early = !!current && chainNow !== null && chainNow < current.endTime

  useEffect(() => {
    if (!stake || chainNow === null || chainNow < stake.endTime || phase !== 'review') return
    let live = true
    setPayoutFailed(false)
    MarranitosContract.payout(stake)
      .then((value) => live && setPayout(value))
      .catch((error) => {
        Logger.warn(TAG, 'Could not read the Marranito earnings', error)
        if (live) setPayoutFailed(true)
      })
    return () => {
      live = false
    }
  }, [stake, chainNow, phase])

  const payoutPending = !early && phase === 'review' && payout === null && !payoutFailed

  if (!current || chainNow === null || payoutPending) {
    return (
      <Screen padding={0}>
        <CustomHeader
          style={{ paddingHorizontal: Spacing.Regular16 }}
          left={<BackButton />}
          title={t('review')}
        />
        <View style={styles.content}>
          {stakesLoading || !stakesKnown || (current && (chainNow === null || payoutPending)) ? (
            <StateCard
              variant="loading"
              title={t('earnFlow.marranito.loading')}
              testID="MarranitoWithdrawReview/Loading"
            />
          ) : (
            <StateCard
              variant="info"
              title={t('earnFlow.staking.stakeNotFound')}
              subtitle={t('earnFlow.marranito.notFoundBody')}
              testID="MarranitoWithdrawReview/NotFound"
            />
          )}
        </View>
      </Screen>
    )
  }

  const saved = formatEther(current.amount)
  const receiveLabel = copLabel(payout !== null ? formatEther(payout) : saved)
  const shownLabel = resultLabel ?? receiveLabel
  const endDate = formatDate(current.endTime)

  const submit = async () => {
    if (!walletAddress || busy.current || early) return
    busy.current = true
    try {
      const unlocked = await unlockWallet(
        walletAddress,
        t('pinReason.withdraw', { amount: receiveLabel })
      )
      if (unlocked) await send(walletAddress as Address)
    } finally {
      busy.current = false
    }
  }

  const send = async (wallet: Address) => {
    setResultLabel(receiveLabel)
    setPhase('sending')
    try {
      const result = await MarranitosContract.withdrawStake(stakeIndex, wallet)
      setPhase(result.outcome)
    } catch (error) {
      Logger.warn(TAG, 'Marranito withdraw failed', error)
      setResultLabel(null)
      if (error instanceof MarranitoWithdrawError && error.code === 'still_locked') {
        // The term has not ended on chain: show when it can be withdrawn,
        // judged by the chain time the withdraw just read.
        if (error.chainNow !== undefined) setChainNow(error.chainNow)
        else readChainTime()
        setPhase('review')
      } else {
        setPhase(
          error instanceof MarranitoWithdrawError && error.code === 'already_claimed'
            ? 'already'
            : 'error'
        )
      }
    } finally {
      loadStakes(true)
    }
  }

  if (phase !== 'review') {
    return (
      <Screen padding={0}>
        <ScrollView contentContainerStyle={[styles.content, styles.resultContent]}>
          {phase === 'sending' && (
            <StateCard
              variant="loading"
              title={t('earnFlow.result.withdrawing', { amount: shownLabel })}
              subtitle={t('statusStep.dontClose')}
              testID="MarranitoWithdrawReview/Sending"
            />
          )}
          {phase === 'success' && (
            <StateCard
              variant="success"
              title={t('earnFlow.result.withdrewTitle', { amount: shownLabel })}
              subtitle={t('earnFlow.marranito.doneBody')}
              testID="MarranitoWithdrawReview/Success"
            />
          )}
          {phase === 'pending' && (
            <StateCard
              variant="warning"
              title={t('earnFlow.result.withdrawPendingTitle')}
              subtitle={t('earnFlow.result.withdrawPendingBody')}
              testID="MarranitoWithdrawReview/Pending"
            />
          )}
          {phase === 'already' && (
            <StateCard
              variant="info"
              title={t('earnFlow.staking.alreadyClaimed')}
              subtitle={t('earnFlow.result.alreadyWithdrawnBody')}
              testID="MarranitoWithdrawReview/Already"
            />
          )}
          {phase === 'error' && (
            <StateCard
              variant="error"
              title={t('earnFlow.result.withdrawFailTitle')}
              subtitle={t('earnFlow.marranito.failBody')}
              testID="MarranitoWithdrawReview/Error"
            />
          )}
        </ScrollView>
        {phase !== 'sending' && (
          <View style={{ paddingBottom: insets.bottom }}>
            <StickyCtaBottom>
              {phase === 'error' ? (
                <>
                  <Button
                    text={t('statusStep.retry')}
                    onPress={() => void submit()}
                    size={BtnSizes.FULL}
                    testID="MarranitoWithdrawReview/Retry"
                  />
                  <Button
                    text={t('cancel')}
                    onPress={() => setPhase('review')}
                    type={BtnTypes.TERTIARY}
                    size={BtnSizes.FULL}
                    style={styles.secondButton}
                    testID="MarranitoWithdrawReview/ResultCancel"
                  />
                </>
              ) : (
                <>
                  <Button
                    text={t('done')}
                    onPress={onPressDone}
                    size={BtnSizes.FULL}
                    testID="MarranitoWithdrawReview/Done"
                  />
                  {phase !== 'already' && (
                    <Button
                      text={t('statusStep.viewActivity')}
                      onPress={goToActivity}
                      type={BtnTypes.SECONDARY}
                      size={BtnSizes.FULL}
                      style={styles.secondButton}
                      testID="MarranitoWithdrawReview/ViewActivity"
                    />
                  )}
                </>
              )}
            </StickyCtaBottom>
          </View>
        )}
      </Screen>
    )
  }

  const rows: ReviewBoxRow[] = [
    {
      label: t('earnFlow.marranito.saved'),
      value: copLabel(saved),
      strong: true,
      testID: 'MarranitoWithdrawReview/Saved',
    },
    {
      label: t('earnFlow.review.term'),
      value: t('earnFlow.staking.days', {
        days: Math.round(Number(current.duration) / 86400),
      }),
    },
    { label: t('earnFlow.marranito.started'), value: formatDate(current.startTime) },
    {
      label: early ? t('earnFlow.marranito.ends') : t('earnFlow.marranito.ended'),
      value: endDate,
      testID: 'MarranitoWithdrawReview/EndDate',
    },
  ]
  if (!early && payout !== null) {
    rows.push({
      label: t('earnFlow.marranito.earned'),
      value: copLabel(formatEther(payout - current.amount)),
      sub: t('earnFlow.marranito.feeSub', { percent: Number(DEVELOPER_FEE_PERCENT) }),
      testID: 'MarranitoWithdrawReview/Earned',
    })
  }
  if (!early) {
    rows.push({
      label: t('earnFlow.review.youGet'),
      value: receiveLabel,
      strong: true,
      sub: payout !== null ? t('earnFlow.review.toPesos') : t('earnFlow.marranito.plusEarningsSub'),
      dividerBefore: true,
      testID: 'MarranitoWithdrawReview/Receive',
    })
  }

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('review')}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>
          {early
            ? t('earnFlow.marranito.lockedTitle', { date: endDate })
            : t('earnFlow.marranito.reviewTitle')}
        </Text>
        <Text style={styles.subtitle}>
          {early ? t('earnFlow.marranito.lockedSub') : t('earnFlow.marranito.reviewSub')}
        </Text>
        <ReviewBox rows={rows} testID="MarranitoWithdrawReview/Box" />
      </ScrollView>
      <View style={{ paddingBottom: insets.bottom }}>
        <StickyCtaBottom>
          {early ? (
            <Button
              text={t('earnFlow.marranito.lockedCta')}
              onPress={() => navigation.goBack()}
              size={BtnSizes.FULL}
              testID="MarranitoWithdrawReview/Locked"
            />
          ) : (
            <>
              <Button
                text={t('earnFlow.review.ctaWithdraw', { amount: receiveLabel })}
                onPress={() => void submit()}
                size={BtnSizes.FULL}
                testID="MarranitoWithdrawReview/CTA"
              />
              <Button
                text={t('cancel')}
                onPress={() => navigation.goBack()}
                type={BtnTypes.TERTIARY}
                size={BtnSizes.FULL}
                style={styles.secondButton}
                testID="MarranitoWithdrawReview/Cancel"
              />
            </>
          )}
        </StickyCtaBottom>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { padding: Spacing.Regular16, gap: Spacing.Regular16, flexGrow: 1 },
  resultContent: { justifyContent: 'center' },
  title: { ...typeScale.titleSmall, color: Colors.black },
  subtitle: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: -Spacing.Smallest8 },
  secondButton: { marginTop: Spacing.Smallest8 },
})
