import { NativeStackNavigationProp } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import { openUrl } from 'src/app/actions'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import { SMALL_SCREEN_HEIGHT } from 'src/components/NumberKeypad'
import { LabelValueRow } from 'src/components/Row'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import CustomHeader from 'src/components/header/CustomHeader'
import ReviewBox, { ReviewBoxRow } from 'src/earn/components/ReviewBox'
import { usePrepareEnterAmountTransactionsCallback } from 'src/earn/hooks'
import {
  FLEXIBLE_CATEGORY,
  estimateEarnings,
  formatRate,
  isPesosTermPool,
  termDays,
  termLabel,
  termRateEa,
  usdToCop,
} from 'src/earn/investments'
import { neeruCatalogueCategoryByIdSelector } from 'src/earn/neeru/configSelectors'
import { useNeeruTerms } from 'src/earn/neeru/useNeeruTerms'
import { categoryIdFromPositionId } from 'src/earn/neeru/constants'
import { extractNeeruErrorCode, mapNeeruErrorToI18nKey } from 'src/earn/neeru/errorMapping'
import { goToActivity, goToMyInvestments, useResultBackGuard } from 'src/earn/resultNavigation'
import { investmentProvider } from 'src/earn/providers'
import { depositStatusSelector } from 'src/earn/selectors'
import { depositCancel, depositStart } from 'src/earn/slice'
import { getSwapToAmountInDecimals, getTotalYieldRate } from 'src/earn/utils'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import i18n from 'src/i18n'
import InfoIcon from 'src/icons/status/InfoIcon'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { hooksApiUrlSelector } from 'src/positions/selectors'
import { EarnPosition } from 'src/positions/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useCOPm, useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { getTokenDisplayName } from 'src/tokens/utils'
import Logger from 'src/utils/Logger'
import { formatDayMonthYear, formatShortDayMonth } from 'src/utils/time'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { walletAddressSelector } from 'src/web3/selectors'
import { isAddress } from 'viem'

const TAG = 'earn/EarnDepositReview'

export interface EarnDepositReviewParams {
  pool: EarnPosition
  mode: 'deposit' | 'swap-deposit'
  inputAmount?: string
  inputTokenId?: string
  useMax: boolean
  step?: { current: number; total: number }
  returnTo?: 'detail'
}

type Navigation = NativeStackNavigationProp<StackParamList, Screens.EarnConfirmationScreen>

const DEFAULT_STEP = { current: 3, total: 3 }

export default function EarnDepositReview({
  params,
  navigation,
}: {
  params: EarnDepositReviewParams
  navigation: Navigation
}) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const insets = useSafeAreaInsets()
  const { pool, mode, useMax, step = DEFAULT_STEP, returnTo } = params
  const inputAmount = useMemo(() => new BigNumber(params.inputAmount ?? 0), [params.inputAmount])

  const inputToken = useTokenInfo(params.inputTokenId ?? pool.dataProps.depositTokenId)
  const copm = useCOPm()
  const hooksApiUrl = useSelector(hooksApiUrlSelector)
  const walletAddress = useSelector(walletAddressSelector)
  const feeCurrencies = useSelector((state) => feeCurrenciesSelector(state, pool.networkId))
  const depositStatus = useSelector(depositStatusSelector)

  const categoryId = isPesosTermPool(pool) ? categoryIdFromPositionId(pool.positionId) : null
  const catalogueCategory = useSelector((state) =>
    categoryId !== null ? neeruCatalogueCategoryByIdSelector(state, categoryId) : null
  )
  const terms = useNeeruTerms(categoryId)
  const isFlexible = categoryId === FLEXIBLE_CATEGORY
  const isPesosPool = categoryId !== null
  const provider = isPesosPool ? investmentProvider(pool) : null
  // Under 740 pt the footer shrinks (cancel as a link) so the rows above stay visible.
  const small = useWindowDimensions().height < SMALL_SCREEN_HEIGHT

  const {
    prepareTransactionsResult: { prepareTransactionsResult, swapTransaction } = {},
    refreshPreparedTransactions,
    clearPreparedTransactions,
    prepareTransactionError,
    isPreparingTransactions,
  } = usePrepareEnterAmountTransactionsCallback(mode)

  // Set when this screen dispatched depositStart; the global deposit status
  // may still hold the result of an earlier deposit.
  const [submittedHere, setSubmittedHere] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const feeSheetRef = useRef<BottomSheetModalRefType>(null)

  const prepare = () => {
    if (!inputToken || !walletAddress || !isAddress(walletAddress) || !inputAmount.gt(0)) {
      Logger.error(TAG, 'Cannot prepare the deposit: missing token, wallet or amount')
      return false
    }
    void refreshPreparedTransactions({
      amount: inputAmount.toString(),
      token: inputToken,
      walletAddress,
      feeCurrencies,
      pool,
      hooksApiUrl,
      shortcutId: mode,
      useMax,
    })
    return true
  }

  // Prices (the swap quote above all) are taken fresh here, never from the
  // amount screen.
  useEffect(() => {
    if (depositStatus !== 'loading') dispatch(depositCancel())
    prepare()
  }, [])

  const isPossible =
    !prepareTransactionError &&
    prepareTransactionsResult?.type === 'possible' &&
    prepareTransactionsResult.transactions.length > 0

  const depositAmount = useMemo(
    () =>
      mode === 'swap-deposit' && swapTransaction
        ? getSwapToAmountInDecimals({ swapTransaction, fromAmount: inputAmount })
        : inputAmount,
    [mode, swapTransaction, inputAmount]
  )

  const inputIsPesos = !!inputToken && getTokenDisplayName(inputToken.symbol) === 'Pesos'
  const inputUsd = inputAmount.times(inputToken?.priceUsd ?? 0)
  const inputLabel = inputIsPesos ? copLabel(inputAmount) : usdLabel(inputUsd)
  // What lands in the pool, in the unit the pool is shown in.
  const depositLabel = isPesosPool ? copLabel(depositAmount) : usdLabel(inputUsd)

  const commonAnalyticsProperties = {
    providerId: pool.appId,
    depositTokenId: pool.dataProps.depositTokenId,
    depositTokenAmount: depositAmount.toString(),
    fromTokenId: inputToken?.tokenId ?? '',
    fromTokenAmount: inputAmount.toString(),
    networkId: pool.networkId,
    poolId: pool.positionId,
    mode,
  }

  const submit = () => {
    if (!isPossible || prepareTransactionsResult?.type !== 'possible' || !inputToken) return
    setSubmittedHere(true)
    dispatch(
      depositStart({
        amount: depositAmount.toString(),
        pool,
        preparedTransactions: getSerializablePreparedTransactions(
          prepareTransactionsResult.transactions
        ),
        mode,
        fromTokenId: inputToken.tokenId,
        fromTokenAmount: inputAmount.toString(),
      })
    )
  }

  // Reintentar: the old prepared txs (and swap quote) are cleared first, so
  // only a fresh prepare result can be sent.
  useEffect(() => {
    if (!retrying || isPreparingTransactions) return
    if (prepareTransactionError) {
      setRetrying(false)
      return
    }
    if (!prepareTransactionsResult) return
    setRetrying(false)
    if (isPossible) submit()
  }, [retrying, isPreparingTransactions, prepareTransactionsResult, prepareTransactionError])

  const showResult =
    submittedHere &&
    (depositStatus === 'loading' ||
      depositStatus === 'success' ||
      depositStatus === 'error' ||
      depositStatus === 'pending')
  const inProgress = submittedHere && depositStatus === 'loading'
  // Money moved, or may have: back must not return to a filled-in review.
  const finished = submittedHere && (depositStatus === 'success' || depositStatus === 'pending')
  // Another deposit is still running: never send a second one from here, and
  // never show its result as this one's.
  const otherDepositRunning = !submittedHere && depositStatus === 'loading'

  useLayoutEffect(() => {
    navigation.setOptions({ headerShown: false, gestureEnabled: !inProgress && !finished })
  }, [navigation, inProgress, finished])

  // Fee in COP$ when the Pesos price is known, else in US$.
  const fee = useMemo(() => {
    const { estimatedFeeAmount, maxFeeAmount, feeCurrency } =
      getFeeCurrencyAndAmounts(prepareTransactionsResult)
    if (!estimatedFeeAmount || !maxFeeAmount || !feeCurrency) return null
    const label = (amount: BigNumber) => {
      const usd = amount.times(feeCurrency.priceUsd ?? 0)
      const cop = usdToCop(usd, copm)
      return cop
        ? copLabel(cop.integerValue(BigNumber.ROUND_UP))
        : usdLabel(BigNumber.max(usd, 0.01))
    }
    return {
      estimated: label(estimatedFeeAmount),
      max: label(maxFeeAmount),
      paidInPesos: getTokenDisplayName(feeCurrency.symbol) === 'Pesos',
    }
  }, [prepareTransactionsResult, copm])

  const appFeeLabel = useMemo(() => {
    const pct = swapTransaction?.appFeePercentageIncludedInPrice
    if (mode !== 'swap-deposit' || !pct || !new BigNumber(pct).gt(0)) return null
    const feeInInput = inputAmount.times(new BigNumber(pct).shiftedBy(-2))
    return inputIsPesos
      ? copLabel(feeInInput)
      : usdLabel(feeInInput.times(inputToken?.priceUsd ?? 0))
  }, [mode, swapTransaction, inputAmount, inputIsPesos, inputToken])

  const termName =
    categoryId !== null ? termLabel(t, categoryId, pool, catalogueCategory?.secs) : ''
  const pesosRate = categoryId !== null ? termRateEa(catalogueCategory, pool) : null
  const dollarRate = getTotalYieldRate(pool).toNumber()
  const rate = isPesosPool
    ? pesosRate
    : Number.isFinite(dollarRate) && dollarRate > 0
      ? dollarRate
      : null
  const rateValue = rate !== null ? t('earnFlow.review.rateEa', { rate: formatRate(rate) }) : '--'
  const days = isFlexible ? null : termDays(catalogueCategory?.secs)

  const rows: ReviewBoxRow[] = []
  if (mode === 'swap-deposit') {
    rows.push({
      label: t('earnFlow.review.youSwap'),
      value: inputLabel,
      strong: true,
      testID: 'EarnDepositReview/Swap',
    })
    if (isPesosPool && swapTransaction) {
      const price = new BigNumber(swapTransaction.price)
      if (price.isFinite() && price.gt(0)) {
        rows.push({
          label: t('earnFlow.review.dollarPrice'),
          value: t('earnFlow.review.dollarPriceValue', { amount: copLabel(price) }),
          testID: 'EarnDepositReview/Price',
        })
      }
    }
    rows.push({
      label: t('earnFlow.review.youInvestApprox'),
      value: isPesosPool ? copLabel(depositAmount) : usdLabel(inputUsd),
      testID: 'EarnDepositReview/Invest',
    })
  } else {
    const copValue = isPesosPool ? null : usdToCop(inputUsd, copm)
    rows.push({
      label: t('earnFlow.review.youInvest'),
      value: depositLabel,
      strong: true,
      sub: copValue ? `≈ ${copLabel(copValue)}` : undefined,
      testID: 'EarnDepositReview/Invest',
    })
  }

  if (!isPesosPool) {
    rows.push({ label: t('earnFlow.review.where'), value: t('earnFlow.review.dollarsFlexible') })
    rows.push({ label: t('earnFlow.review.withdraws'), value: t('earnFlow.holding.anytime') })
    rows.push({
      label: t('earnFlow.intro.rateLabel'),
      value: rateValue,
      sub: t('earnFlow.review.changesDaily'),
      testID: 'EarnDepositReview/Rate',
    })
  } else if (isFlexible) {
    rows.push({ label: t('earnFlow.review.term'), value: termName })
    rows.push({ label: t('earnFlow.review.withdraws'), value: t('earnFlow.holding.anytime') })
  } else {
    if (mode === 'deposit' && days !== null) {
      const earned = estimateEarnings(depositAmount, pesosRate, days)
      if (earned) {
        rows.push({
          label: t('earnFlow.review.youGetApprox'),
          value: copLabel(depositAmount.plus(earned)),
          testID: 'EarnDepositReview/GetApprox',
        })
      }
    }
    if (days !== null) {
      const endTs = Date.now() + days * 86400 * 1000
      rows.push({
        label: t('earnFlow.review.freeWithdraw'),
        value:
          terms.freeDays !== null
            ? t('earnFlow.review.freeWithdrawValue', {
                start: formatShortDayMonth(endTs, i18n),
                end: formatDayMonthYear(endTs + terms.freeDays * 86400 * 1000, i18n),
              })
            : t('earnFlow.review.freeWithdrawValueNoDays', {
                date: formatDayMonthYear(endTs, i18n),
              }),
        testID: 'EarnDepositReview/FreeWithdraw',
      })
    }
    rows.push({
      label: t('earnFlow.review.ifNotWithdrawn'),
      value: t('earnFlow.review.renews', { term: termName }),
    })
    rows.push({
      label: t('earnFlow.review.ifEarly'),
      value:
        terms.percentage !== null
          ? t('earnFlow.review.penaltyPercent', { percentage: terms.percentage })
          : t('earnFlow.review.hasPenalty'),
      testID: 'EarnDepositReview/EarlyCost',
    })
  }

  if (fee) {
    rows.push({
      label: t('reviewStep.networkFee'),
      value: t('reviewStep.feeApprox', { amount: fee.estimated }),
      icon: <InfoIcon size={16} color={Colors.gray4} />,
      onPress: () => feeSheetRef.current?.snapToIndex(0),
      testID: 'EarnDepositReview/Fee',
    })
  }

  const prepareErrorText = (): string | null => {
    if (isPreparingTransactions) return null
    if (prepareTransactionError) {
      const code = extractNeeruErrorCode(prepareTransactionError)
      return code ? t(mapNeeruErrorToI18nKey(code)) : t('neeruVaults.errors.unknown')
    }
    if (prepareTransactionsResult?.type === 'need-decrease-spend-amount-for-gas') {
      return t('earnFlow.review.feeShortReview')
    }
    return null
  }
  const errorText = prepareErrorText()
  const noFeeBalance =
    !isPreparingTransactions && prepareTransactionsResult?.type === 'not-enough-balance-for-gas'

  const onPressInvest = () => {
    AppAnalytics.track(EarnEvents.earn_deposit_complete, commonAnalyticsProperties)
    submit()
  }

  const onPressCancel = () => {
    AppAnalytics.track(EarnEvents.earn_deposit_cancel, commonAnalyticsProperties)
    navigation.goBack()
  }

  const onPressTerms = () => {
    AppAnalytics.track(EarnEvents.earn_deposit_terms_and_conditions_press, {
      type: 'providerTermsAndConditions',
      ...commonAnalyticsProperties,
    })
    pool.dataProps.termsUrl && dispatch(openUrl(pool.dataProps.termsUrl, true))
  }

  const providerTermsUrl = provider?.termsUrl ?? null
  const onPressProviderTerms = () => {
    if (!providerTermsUrl) return
    AppAnalytics.track(EarnEvents.earn_deposit_terms_and_conditions_press, {
      type: 'providerTermsAndConditions',
      ...commonAnalyticsProperties,
    })
    navigate(Screens.WebViewScreen, { uri: providerTermsUrl })
  }

  const onPressDone = useResultBackGuard({
    inProgress,
    finished,
    onLeave: () => {
      if (returnTo === 'detail') {
        navigation.popTo(Screens.NeeruVaultDetail, { pool })
      } else {
        goToMyInvestments()
      }
    },
  })

  const onPressRetry = () => {
    dispatch(depositCancel())
    setSubmittedHere(false)
    clearPreparedTransactions()
    if (prepare()) setRetrying(true)
  }

  const onPressResultCancel = () => {
    dispatch(depositCancel())
    setSubmittedHere(false)
  }

  if (showResult) {
    return (
      <Screen padding={0}>
        <ScrollView contentContainerStyle={[styles.content, styles.resultContent]}>
          {depositStatus === 'loading' && (
            <StateCard
              variant="loading"
              title={t('earnFlow.result.investing', { amount: inputLabel })}
              subtitle={t('statusStep.dontClose')}
              testID="EarnDepositReview/Loading"
            />
          )}
          {depositStatus === 'success' && (
            <StateCard
              variant="success"
              title={t('earnFlow.result.investedTitle', { amount: inputLabel })}
              subtitle={
                !isPesosPool
                  ? t('earnFlow.result.investedDollarsBody')
                  : isFlexible
                    ? t('earnFlow.result.investedFlexBody')
                    : days !== null && terms.freeDays !== null
                      ? t('earnFlow.result.investedTermBody', {
                          term: termName,
                          days: terms.freeDays,
                          date: formatDayMonthYear(Date.now() + days * 86400 * 1000, i18n),
                        })
                      : days !== null
                        ? t('earnFlow.result.investedTermBodyNoDays', {
                            term: termName,
                            date: formatDayMonthYear(Date.now() + days * 86400 * 1000, i18n),
                          })
                        : t('earnFlow.result.investedTermBodyNoDate', { term: termName })
              }
              testID="EarnDepositReview/Success"
            />
          )}
          {depositStatus === 'error' && (
            <StateCard
              variant="error"
              title={t('earnFlow.result.investFailTitle')}
              subtitle={t('earnFlow.result.investFailBody', { amount: inputLabel })}
              testID="EarnDepositReview/Error"
            />
          )}
          {depositStatus === 'pending' && (
            <StateCard
              variant="warning"
              title={t('earnFlow.result.investPendingTitle')}
              subtitle={t('earnFlow.result.investPendingBody')}
              testID="EarnDepositReview/Pending"
            />
          )}
        </ScrollView>
        {depositStatus !== 'loading' && (
          <View style={{ paddingBottom: insets.bottom }}>
            <StickyCtaBottom>
              {depositStatus === 'error' ? (
                <>
                  <Button
                    text={t('statusStep.retry')}
                    onPress={onPressRetry}
                    size={BtnSizes.FULL}
                    testID="EarnDepositReview/Retry"
                  />
                  <Button
                    text={t('cancel')}
                    onPress={onPressResultCancel}
                    type={BtnTypes.TERTIARY}
                    size={BtnSizes.FULL}
                    style={styles.secondButton}
                    testID="EarnDepositReview/ResultCancel"
                  />
                </>
              ) : (
                <>
                  <Button
                    text={t('done')}
                    onPress={onPressDone}
                    size={BtnSizes.FULL}
                    testID="EarnDepositReview/Done"
                  />
                  {finished && (
                    <Button
                      text={t('statusStep.viewActivity')}
                      onPress={goToActivity}
                      type={BtnTypes.SECONDARY}
                      size={BtnSizes.FULL}
                      style={styles.secondButton}
                      testID="EarnDepositReview/ViewActivity"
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

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('review')}
      />
      <ScrollView contentContainerStyle={[styles.content, small && styles.contentSmall]}>
        <StepProgress
          step={step.current}
          totalSteps={step.total}
          testID="EarnDepositReview/StepProgress"
        />
        <Text style={styles.title}>{t('earnFlow.review.titleInvest')}</Text>
        <Text style={styles.subtitle} testID="EarnDepositReview/Subtitle">
          {provider
            ? t('earnFlow.review.subtitleProvider', { term: termName, provider: provider.name })
            : t('reviewStep.cannotUndo')}
        </Text>
        <ReviewBox rows={rows} testID="EarnDepositReview/Box" />
        {isPreparingTransactions && (
          <Text style={styles.preparing} testID="EarnDepositReview/Preparing">
            {t('earnFlow.review.preparing')}
          </Text>
        )}
        {!isPesosPool && !!pool.dataProps.termsUrl && (
          <View style={styles.terms}>
            <TextButton onPress={onPressTerms} testID="EarnDepositReview/Terms">
              {t('earnFlow.review.terms')}
            </TextButton>
          </View>
        )}
        {!!errorText && (
          <InLineNotification
            variant={NotificationVariant.Error}
            description={errorText}
            ctaLabel={prepareTransactionError ? t('statusStep.retry') : undefined}
            onPressCta={prepareTransactionError ? prepare : undefined}
            testID="EarnDepositReview/PrepareError"
          />
        )}
        {noFeeBalance && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            description={t('earnFlow.amountStep.noFeeBalance')}
            ctaLabel={t('earnFlow.review.addFunds')}
            onPressCta={navigateToDeposit}
            testID="EarnDepositReview/NoFeeBalance"
          />
        )}
      </ScrollView>
      <View style={{ paddingBottom: insets.bottom }}>
        <StickyCtaBottom>
          {provider && !!providerTermsUrl && (
            <Text
              style={[styles.accept, small && styles.acceptSmall]}
              testID="EarnDepositReview/AcceptConditions"
            >
              <Trans
                i18nKey="earnFlow.review.acceptConditions"
                tOptions={{ provider: provider.name }}
              >
                <Text
                  style={styles.acceptLink}
                  onPress={onPressProviderTerms}
                  accessibilityRole="link"
                  testID="EarnDepositReview/ProviderTerms"
                />
              </Trans>
            </Text>
          )}
          <Button
            text={t('earnFlow.review.ctaInvest', { amount: inputLabel })}
            onPress={onPressInvest}
            size={BtnSizes.FULL}
            disabled={!isPossible || isPreparingTransactions || otherDepositRunning}
            showLoading={isPreparingTransactions}
            testID="EarnDepositReview/Invest/CTA"
          />
          {small ? (
            <TextButton
              onPress={onPressCancel}
              style={styles.cancelLink}
              containerStyle={styles.cancelLinkContainer}
              testID="EarnDepositReview/Cancel"
            >
              {t('cancel')}
            </TextButton>
          ) : (
            <Button
              text={t('cancel')}
              onPress={onPressCancel}
              type={BtnTypes.TERTIARY}
              size={BtnSizes.FULL}
              style={styles.secondButton}
              testID="EarnDepositReview/Cancel"
            />
          )}
        </StickyCtaBottom>
      </View>
      <BottomSheet
        forwardedRef={feeSheetRef}
        title={t('reviewStep.networkFee')}
        testId="EarnDepositReview/FeeSheet"
      >
        {fee && (
          <View style={styles.sheet}>
            <View style={styles.sheetBox}>
              <LabelValueRow
                label={t('earnFlow.collect.fee')}
                value={t('reviewStep.feeApprox', { amount: fee.estimated })}
                testID="EarnDepositReview/FeeSheet/Estimated"
              />
              <LabelValueRow
                label={t('earnFlow.review.feeMax')}
                value={fee.max}
                testID="EarnDepositReview/FeeSheet/Max"
              />
              {!!appFeeLabel && (
                <LabelValueRow
                  label={t('earnFlow.review.appFee')}
                  value={appFeeLabel}
                  testID="EarnDepositReview/FeeSheet/AppFee"
                />
              )}
            </View>
            <Text style={styles.sheetText}>
              {fee.paidInPesos
                ? t('earnFlow.review.feeExplainer')
                : t('earnFlow.review.feeExplainerOther')}
            </Text>
            <Button
              text={t('earnFlow.review.feeOk')}
              onPress={() => feeSheetRef.current?.close()}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID="EarnDepositReview/FeeSheet/Ok"
            />
          </View>
        )}
      </BottomSheet>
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
  terms: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
  },
  contentSmall: {
    gap: Spacing.Small12,
  },
  secondButton: {
    marginTop: Spacing.Smallest8,
  },
  cancelLink: {
    textAlign: 'center',
  },
  cancelLinkContainer: {
    alignSelf: 'center',
    paddingVertical: Spacing.Smallest8,
    minHeight: 44,
    justifyContent: 'center',
  },
  accept: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    textAlign: 'center',
    marginBottom: Spacing.Small12,
  },
  acceptSmall: {
    marginBottom: Spacing.Smallest8,
  },
  acceptLink: {
    ...typeScale.bodySmall,
    color: Colors.primary,
    textDecorationLine: 'underline',
  },
  sheet: {
    gap: Spacing.Regular16,
  },
  sheetBox: {
    backgroundColor: Colors.gray1,
    borderRadius: 16,
    padding: Spacing.Regular16,
    gap: Spacing.Small12,
  },
  sheetText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
})
