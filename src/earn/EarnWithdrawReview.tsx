import { NativeStackNavigationProp } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useLayoutEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import { usdBalanceLabel, usdLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CustomHeader from 'src/components/header/CustomHeader'
import ReviewBox, { ReviewBoxRow } from 'src/earn/components/ReviewBox'
import { feeLabels } from 'src/earn/feeLabels'
import { usePrepareEarnConfirmationScreenTransactions } from 'src/earn/hooks'
import { rewardsUsd } from 'src/earn/investments'
import { goToActivity, goToMyInvestments, useResultBackGuard } from 'src/earn/resultNavigation'
import { withdrawStatusSelector } from 'src/earn/selectors'
import { withdrawCancel, withdrawStart } from 'src/earn/slice'
import { EarnActiveMode } from 'src/earn/types'
import { getEarnPositionBalanceValues } from 'src/earn/utils'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { hooksApiUrlSelector, positionsWithBalanceSelector } from 'src/positions/selectors'
import { EarnPosition } from 'src/positions/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useCOPm, useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { PreparedTransactionsResult } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { walletAddressSelector } from 'src/web3/selectors'
import { isAddress } from 'viem'

export type WithdrawMode = Extract<EarnActiveMode, 'claim-rewards' | 'exit' | 'withdraw'>

export interface EarnWithdrawReviewParams {
  pool: EarnPosition
  mode: WithdrawMode
  inputAmount?: string
  useMax: boolean
  step?: { current: number; total: number }
}

type Navigation = NativeStackNavigationProp<StackParamList, Screens.EarnConfirmationScreen>

// Retirar de Dolares Flexible, Revisar (redesign v5 s6-49) with the result in
// place (s6-51). A part, only the earnings, or all of it.
export default function EarnWithdrawReview({
  params,
  navigation,
}: {
  params: EarnWithdrawReviewParams
  navigation: Navigation
}) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const insets = useSafeAreaInsets()
  const { pool, mode, inputAmount, useMax, step } = params
  const { depositTokenId, withdrawTokenId, rewardsPositionIds } = pool.dataProps

  const withdrawStatus = useSelector(withdrawStatusSelector)
  const allPositionsWithBalance = useSelector(positionsWithBalanceSelector)
  const rewardsPositions = useMemo(
    () =>
      allPositionsWithBalance.filter((position) =>
        rewardsPositionIds?.includes(position.positionId)
      ),
    [allPositionsWithBalance, rewardsPositionIds]
  )
  const rewardsTokens = useMemo(
    () => rewardsPositions.flatMap((position) => position.tokens),
    [rewardsPositions]
  )
  const hooksApiUrl = useSelector(hooksApiUrlSelector)
  const walletAddress = useSelector(walletAddressSelector)
  const depositToken = useTokenInfo(depositTokenId)
  const withdrawToken = useTokenInfo(withdrawTokenId)
  const copm = useCOPm()
  const feeCurrencies = useSelector((state) => feeCurrenciesSelector(state, pool.networkId))

  if (!depositToken || !withdrawToken) {
    // should never happen
    throw new Error('Deposit token or withdraw token not found')
  }
  if (!walletAddress || !isAddress(walletAddress)) {
    // should never happen
    throw new Error('Wallet address is not valid')
  }

  const { poolBalanceInUsd, poolBalanceInDepositToken } = getEarnPositionBalanceValues({ pool })
  const withdrawAmountInDepositToken = useMemo(
    () => (inputAmount ? new BigNumber(inputAmount) : poolBalanceInDepositToken),
    [inputAmount, pool.balance, pool.pricePerShare]
  )

  const {
    result: prepareTransactionsResult,
    loading: isPreparingTransactions,
    error: prepareTransactionError,
    execute: prepareAgain,
  } = usePrepareEarnConfirmationScreenTransactions(mode, {
    amount: withdrawAmountInDepositToken.dividedBy(pool.pricePerShare[0]).toString(),
    pool,
    walletAddress,
    feeCurrencies,
    hooksApiUrl,
    rewardsPositions,
    useMax,
  })

  // Set when this screen dispatched withdrawStart; the global status may
  // still hold the result of an earlier withdrawal.
  const [submittedHere, setSubmittedHere] = useState(false)
  const [retrying, setRetrying] = useState(false)
  // Frozen at submit: the positions refresh after a withdraw drops the
  // earnings to 0, so a live value would read "US$0" in the result.
  const [submittedLabel, setSubmittedLabel] = useState<string | null>(null)

  const earningsUsd = rewardsUsd(allPositionsWithBalance, pool)
  const includesEarnings =
    earningsUsd.gt(0) && (mode !== 'withdraw' || !!pool.dataProps.withdrawalIncludesClaim)
  const withdrawUsd =
    mode === 'claim-rewards'
      ? new BigNumber(0)
      : withdrawAmountInDepositToken.times(depositToken.priceUsd ?? 0)
  const receiveUsd = withdrawUsd.plus(includesEarnings ? earningsUsd : 0)
  const receiveLabel = usdLabel(receiveUsd)
  const fee = feeLabels(prepareTransactionsResult, copm)

  const rows: ReviewBoxRow[] = []
  if (mode !== 'claim-rewards') {
    rows.push({
      label: t('earnFlow.review.youWithdraw'),
      value: usdLabel(withdrawUsd),
      strong: true,
      testID: 'EarnWithdrawReview/Withdraw',
    })
  }
  if (includesEarnings) {
    rows.push({
      label: t('earnFlow.review.earnings'),
      value: `+${usdLabel(earningsUsd)}`,
      strong: mode === 'claim-rewards',
      valueColor: Colors.successDark,
      testID: 'EarnWithdrawReview/Earnings',
    })
  }
  rows.push({
    label: t('earnFlow.review.youGet'),
    value: receiveLabel,
    strong: true,
    sub: t('earnFlow.review.toDollars'),
    dividerBefore: true,
    testID: 'EarnWithdrawReview/Receive',
  })
  if (mode !== 'exit') {
    rows.push({
      label: t('earnFlow.review.remaining'),
      value: usdBalanceLabel(BigNumber.max(poolBalanceInUsd.minus(withdrawUsd), 0)),
      testID: 'EarnWithdrawReview/Remaining',
    })
  }
  if (fee) {
    rows.push({
      label: t('reviewStep.networkFee'),
      value: t('reviewStep.feeApprox', { amount: fee.estimated }),
      testID: 'EarnWithdrawReview/Fee',
    })
  }

  const isPossible = (result: PreparedTransactionsResult | undefined) =>
    result?.type === 'possible' && result.transactions.length > 0

  const submit = (result: PreparedTransactionsResult | undefined) => {
    if (!result || result.type !== 'possible' || !isPossible(result)) return
    setSubmittedHere(true)
    setSubmittedLabel(receiveLabel)
    dispatch(
      withdrawStart({
        preparedTransactions: getSerializablePreparedTransactions(result.transactions),
        rewardsTokens,
        pool,
        mode,
        ...(mode !== 'claim-rewards' && { amount: withdrawAmountInDepositToken.toString() }),
      })
    )
    AppAnalytics.track(EarnEvents.earn_collect_earnings_press, {
      depositTokenId,
      tokenAmount: withdrawAmountInDepositToken.toString(),
      networkId: withdrawToken.networkId,
      providerId: pool.appId,
      poolId: pool.positionId,
      rewards: rewardsTokens.map((token) => ({
        amount: token.balance.toString(),
        tokenId: token.tokenId,
      })),
      mode,
    })
  }

  const showResult =
    submittedHere &&
    (withdrawStatus === 'loading' ||
      withdrawStatus === 'success' ||
      withdrawStatus === 'error' ||
      withdrawStatus === 'pending')
  const inProgress = submittedHere && withdrawStatus === 'loading'
  // Money moved, or may have: back must not return to a filled-in review.
  const finished = submittedHere && (withdrawStatus === 'success' || withdrawStatus === 'pending')
  const otherWithdrawRunning = !submittedHere && withdrawStatus === 'loading'

  useLayoutEffect(() => {
    navigation.setOptions({ headerShown: false, gestureEnabled: !inProgress && !finished })
  }, [navigation, inProgress, finished])

  const onPressDone = useResultBackGuard({ inProgress, finished, onLeave: goToMyInvestments })

  // Reintentar prepares again, so only fresh transactions are sent.
  const onPressRetry = async () => {
    dispatch(withdrawCancel())
    setSubmittedHere(false)
    setRetrying(true)
    try {
      submit(await prepareAgain())
    } finally {
      setRetrying(false)
    }
  }

  const onPressResultCancel = () => {
    dispatch(withdrawCancel())
    setSubmittedHere(false)
  }

  if (showResult) {
    return (
      <Screen padding={0}>
        <ScrollView contentContainerStyle={[styles.content, styles.resultContent]}>
          {withdrawStatus === 'loading' && (
            <StateCard
              variant="loading"
              title={t('earnFlow.result.withdrawing', { amount: submittedLabel ?? receiveLabel })}
              subtitle={t('statusStep.dontClose')}
              testID="EarnWithdrawReview/Loading"
            />
          )}
          {withdrawStatus === 'success' && (
            <StateCard
              variant="success"
              title={t('earnFlow.result.withdrewTitle', { amount: submittedLabel ?? receiveLabel })}
              subtitle={t('earnFlow.result.withdrewDollarsBody')}
              testID="EarnWithdrawReview/Success"
            />
          )}
          {withdrawStatus === 'error' && (
            <StateCard
              variant="error"
              title={t('earnFlow.result.withdrawFailTitle')}
              subtitle={t('earnFlow.result.withdrawFailDollarsBody')}
              testID="EarnWithdrawReview/Error"
            />
          )}
          {withdrawStatus === 'pending' && (
            <StateCard
              variant="warning"
              title={t('earnFlow.result.withdrawPendingTitle')}
              subtitle={t('earnFlow.result.withdrawPendingBody')}
              testID="EarnWithdrawReview/Pending"
            />
          )}
        </ScrollView>
        {withdrawStatus !== 'loading' && (
          <View style={{ paddingBottom: insets.bottom }}>
            <StickyCtaBottom>
              {withdrawStatus === 'error' ? (
                <>
                  <Button
                    text={t('statusStep.retry')}
                    onPress={onPressRetry}
                    size={BtnSizes.FULL}
                    disabled={retrying}
                    showLoading={retrying}
                    testID="EarnWithdrawReview/Retry"
                  />
                  <Button
                    text={t('cancel')}
                    onPress={onPressResultCancel}
                    type={BtnTypes.TERTIARY}
                    size={BtnSizes.FULL}
                    style={styles.secondButton}
                    testID="EarnWithdrawReview/ResultCancel"
                  />
                </>
              ) : (
                <>
                  <Button
                    text={t('done')}
                    onPress={onPressDone}
                    size={BtnSizes.FULL}
                    testID="EarnWithdrawReview/Done"
                  />
                  <Button
                    text={t('statusStep.viewActivity')}
                    onPress={goToActivity}
                    type={BtnTypes.SECONDARY}
                    size={BtnSizes.FULL}
                    style={styles.secondButton}
                    testID="EarnWithdrawReview/ViewActivity"
                  />
                </>
              )}
            </StickyCtaBottom>
          </View>
        )}
      </Screen>
    )
  }

  const noFeeBalance =
    !isPreparingTransactions && prepareTransactionsResult?.type === 'not-enough-balance-for-gas'

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('review')}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {!!step && (
          <StepProgress
            step={step.current}
            totalSteps={step.total}
            testID="EarnWithdrawReview/StepProgress"
          />
        )}
        <Text style={styles.title}>{t('earnFlow.review.titleWithdraw')}</Text>
        <Text style={styles.subtitle}>{t('reviewStep.cannotUndo')}</Text>
        <ReviewBox rows={rows} testID="EarnWithdrawReview/Box" />
        {isPreparingTransactions && (
          <Text style={styles.preparing} testID="EarnWithdrawReview/Preparing">
            {t('earnFlow.review.preparingWithdraw')}
          </Text>
        )}
        {!!prepareTransactionError && !isPreparingTransactions && (
          <InLineNotification
            variant={NotificationVariant.Error}
            title={t('earnFlow.collect.errorTitle')}
            description={t('earnFlow.collect.errorDescription')}
            ctaLabel={t('statusStep.retry')}
            onPressCta={() => void prepareAgain()}
            testID="EarnWithdrawReview/PrepareError"
          />
        )}
        {noFeeBalance && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            description={t('earnFlow.amountStep.noFeeBalance')}
            ctaLabel={t('earnFlow.review.addFunds')}
            onPressCta={() => {
              AppAnalytics.track(EarnEvents.earn_withdraw_add_gas_press, {
                gasTokenId: feeCurrencies[0]?.tokenId,
                depositTokenId,
                networkId: pool.networkId,
                providerId: pool.appId,
                poolId: pool.positionId,
              })
              navigateToDeposit()
            }}
            testID="EarnWithdrawReview/NoFeeBalance"
          />
        )}
      </ScrollView>
      <View style={{ paddingBottom: insets.bottom }}>
        <StickyCtaBottom>
          <Button
            text={t('earnFlow.review.ctaWithdraw', { amount: receiveLabel })}
            onPress={() => submit(prepareTransactionsResult)}
            size={BtnSizes.FULL}
            disabled={
              !isPossible(prepareTransactionsResult) ||
              !!prepareTransactionError ||
              isPreparingTransactions ||
              otherWithdrawRunning
            }
            showLoading={isPreparingTransactions}
            testID="EarnWithdrawReview/CTA"
          />
          <Button
            text={t('cancel')}
            onPress={() => navigation.goBack()}
            type={BtnTypes.TERTIARY}
            size={BtnSizes.FULL}
            style={styles.secondButton}
            testID="EarnWithdrawReview/Cancel"
          />
        </StickyCtaBottom>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  resultContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: -Spacing.Smallest8,
  },
  preparing: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  secondButton: {
    marginTop: Spacing.Smallest8,
  },
})
