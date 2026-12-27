import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import LineItemRow from 'src/components/LineItemRow'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CustomHeader from 'src/components/header/CustomHeader'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { LossCheck, LossNotice } from 'src/swap/LossAcceptance'
import { exchangeAmountLabel, localAmountLabel, priceCostLabel } from 'src/swap/exchangeFormat'
import { offerAtQuoteCost } from 'src/swap/quoteGuards'
import { currentSwapSelector } from 'src/swap/selectors'
import { useSwapFinish } from 'src/swap/twoStep/useSwapFinish'
import { convertTokenToLocalAmount } from 'src/tokens/utils'

type Props = NativeStackScreenProps<StackParamList, Screens.SwapFinish>

// "Falta un paso": step 1 is done and the Dolares wait for the person to
// confirm step 2. Nothing here signs by itself.
export default function SwapFinish({ route }: Props) {
  const { t } = useTranslation()
  const { id } = route.params
  const finish = useSwapFinish(id)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const currentSwap = useSelector(currentSwapSelector)
  const [swapId, setSwapId] = useState<string | null>(null)
  // Reopened while step 2 runs (left with back): follow that swap here too.
  const sentSwapId = finish.record?.step2SwapId
  useEffect(() => {
    if (!swapId && sentSwapId) setSwapId(sentSwapId)
  }, [swapId, sentSwapId])
  const activeSwapId = swapId ?? sentSwapId ?? null
  const swapStatus = activeSwapId && currentSwap?.id === activeSwapId ? currentSwap.status : null

  const { dollars, pesos } = finish
  const leaveInDollars = () => navigateHome()

  // A failed step 2 leaves the Dolares where they were: say so and ask a
  // fresh quote, never sign the same one again.
  const [step2Failed, setStep2Failed] = useState(false)
  const failedSeen = useRef<string | null>(null)
  useEffect(() => {
    if (swapStatus === 'error' && activeSwapId && failedSeen.current !== activeSwapId) {
      failedSeen.current = activeSwapId
      setStep2Failed(true)
      setSwapId(null)
      finish.refresh()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swapStatus, activeSwapId])

  // Step 2 confirmed: the record goes, this screen says it is done.
  if (swapStatus === 'success') {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="success"
            title={t('swapFlow.twoStep.step2DoneTitle')}
            subtitle={t('swapFlow.twoStep.step2DoneBody')}
            testID="SwapFinish/Step2Done"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={leaveInDollars}
            size={BtnSizes.FULL}
            testID="SwapFinish/Step2Done/Button"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  if (swapStatus === 'started') {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="loading"
            title={t('swapFlow.twoStep.progressStep2')}
            subtitle={t('swapFlow.progress.keepOpen')}
            testID="SwapFinish/Progress"
          />
        </View>
      </Screen>
    )
  }

  // Sent and not settled (receipt late, or after a restart): never offered again.
  if (swapStatus === 'pending' || (finish.record && finish.step2Sent)) {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="info"
            title={t('swapFlow.twoStep.step2SentTitle')}
            subtitle={
              swapStatus === 'pending' || finish.step2Hash
                ? t('swapFlow.twoStep.step2SentBody')
                : t('swapFlow.twoStep.step2UnknownBody')
            }
            testID="SwapFinish/Sent"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={leaveInDollars}
            size={BtnSizes.FULL}
            testID="SwapFinish/Sent/Done"
          />
          {swapStatus !== 'pending' && !finish.step2Hash && (
            // No hash anywhere (e.g. a restart before it was kept): the app
            // can't tell if it went out, so the person checks and decides.
            <Button
              text={t('swapFlow.twoStep.remove')}
              onPress={() => {
                finish.remove()
                navigateHome()
              }}
              type={BtnTypes.TERTIARY}
              size={BtnSizes.FULL}
              testID="SwapFinish/Sent/Remove"
            />
          )}
        </StickyCtaBottom>
      </Screen>
    )
  }

  if (!finish.record || finish.issue?.kind === 'failed' || !dollars || !pesos) {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="error"
            title={t('swapFlow.twoStep.goneTitle')}
            subtitle={t('swapFlow.twoStep.goneBody')}
            testID="SwapFinish/Gone"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={leaveInDollars}
            size={BtnSizes.FULL}
            testID="SwapFinish/Done"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  const blocked =
    finish.issue?.kind === 'refused' ||
    finish.issue?.kind === 'feeMissing' ||
    finish.issue?.kind === 'unavailable'
  const sellLabel = exchangeAmountLabel(dollars, finish.sellAmount)
  const receiveLabel = finish.receiveAmount
    ? t('swapFlow.review.approx', { amount: exchangeAmountLabel(pesos, finish.receiveAmount) })
    : undefined
  const firstQuoted = new BigNumber(finish.record.nextLeg.expectedBuyAmount).shiftedBy(
    -pesos.decimals
  )
  const beforeLabel =
    finish.receiveAmount &&
    !finish.lossToAccept &&
    exchangeAmountLabel(pesos, finish.receiveAmount) !== exchangeAmountLabel(pesos, firstQuoted)
      ? t('swapFlow.review.before', { amount: exchangeAmountLabel(pesos, firstQuoted) })
      : null
  const feeLocal = finish.networkFee
    ? convertTokenToLocalAmount({
        tokenAmount: finish.networkFee.amount,
        tokenInfo: finish.networkFee.token,
        usdToLocalRate,
      })
    : null
  const feeLabel = feeLocal
    ? t('swapFlow.review.approx', { amount: localAmountLabel(localCurrencySymbol, feeLocal) })
    : undefined
  const offer = finish.lossToAccept ? offerAtQuoteCost(finish.lossToAccept, finish.priceCost) : null

  const onConfirm = () => {
    setStep2Failed(false)
    const started = finish.confirm(
      t('swapFlow.pin.purpose', { amount: sellLabel, token: t('swapFlow.twoStep.pesos') })
    )
    if (started) setSwapId(started)
  }

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('review')}
      />
      <ScrollView contentContainerStyle={styles.contentContainer}>
        <View>
          <Text style={styles.title}>{t('swapFlow.twoStep.finishTitle')}</Text>
          <Text style={styles.subtitle}>{t('swapFlow.twoStep.finishSubtitle')}</Text>
        </View>
        {finish.issue?.kind === 'refused' && (
          <InLineNotification
            variant={NotificationVariant.Error}
            title={t('swapFlow.twoStep.priceChanged')}
            description={t('swapFlow.twoStep.refusedBody')}
            testID="SwapFinish/Refused"
          />
        )}
        {finish.issue?.kind === 'unavailable' && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('swapFlow.twoStep.unavailableTitle')}
            description={t('swapFlow.twoStep.unavailableBody')}
            ctaLabel={t('swapFlow.retry')}
            onPressCta={finish.refresh}
            testID="SwapFinish/Unavailable"
          />
        )}
        {step2Failed && !finish.issue && (
          <InLineNotification
            variant={NotificationVariant.Error}
            title={t('swapFlow.twoStep.step2FailedTitle')}
            description={t('swapFlow.twoStep.step2FailedBody')}
            testID="SwapFinish/Step2Failed"
          />
        )}
        {finish.issue?.kind === 'feeMissing' && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('swapFlow.twoStep.feeMissingTitle')}
            description={t('swapFlow.twoStep.feeMissingBody')}
            testID="SwapFinish/FeeMissing"
          />
        )}
        {!!offer && (
          <LossNotice
            offer={offer}
            changed={finish.lossChanged}
            sellToken={dollars}
            buyToken={pesos}
            testID="SwapFinish/Loss"
          />
        )}
        <View style={styles.box}>
          <LineItemRow
            title={t('swapFlow.twoStep.step1')}
            amount={t('swapFlow.twoStep.done')}
            testID="SwapFinish/Step1"
          />
          <View style={styles.divider} />
          <LineItemRow
            title={t('swapFlow.review.youSwap')}
            amount={sellLabel}
            testID="SwapFinish/Sell"
          />
          <View>
            <LineItemRow
              title={t('swapFlow.review.youReceive')}
              amount={receiveLabel}
              isLoading={finish.loading}
              testID="SwapFinish/Receive"
            />
            {!!beforeLabel && (
              <View style={styles.subContainer}>
                <Text style={styles.before} testID="SwapFinish/Before">
                  {beforeLabel}
                </Text>
              </View>
            )}
          </View>
          {!!finish.priceCost && (
            <View>
              <LineItemRow
                title={t('swapFlow.review.priceCost')}
                amount={priceCostLabel(
                  t,
                  finish.priceCost,
                  finish.priceCost.side === 'buy' ? pesos : dollars
                )}
                isLoading={finish.loading}
                testID="SwapFinish/PriceCost"
              />
              {finish.bothSteps && (
                <View style={styles.subContainer}>
                  <Text style={styles.sub}>{t('swapFlow.twoStep.bothSteps')}</Text>
                </View>
              )}
            </View>
          )}
          <LineItemRow
            title={t('swapFlow.review.networkFee')}
            amount={feeLabel}
            isLoading={finish.loading}
            testID="SwapFinish/NetworkFee"
          />
        </View>
        <View style={styles.spacer} />
      </ScrollView>
      <StickyCtaBottom>
        {!!offer && !blocked && (
          <LossCheck
            offer={offer}
            accepted={finish.lossAccepted}
            sellToken={dollars}
            buyToken={pesos}
            onAccept={finish.acceptLoss}
            onUnaccept={finish.unacceptLoss}
            testID="SwapFinish/LossCheck"
          />
        )}
        {!blocked && (
          <Button
            text={t('swapFlow.twoStep.confirmStep2')}
            onPress={onConfirm}
            size={BtnSizes.FULL}
            disabled={!finish.canConfirm}
            showLoading={finish.loading}
            testID="SwapFinish/Confirm"
          />
        )}
        <Button
          text={t('swapFlow.twoStep.leaveInDollars')}
          onPress={leaveInDollars}
          type={blocked ? BtnTypes.PRIMARY : BtnTypes.TERTIARY}
          size={BtnSizes.FULL}
          testID="SwapFinish/Leave"
        />
        <Button
          text={t('swapFlow.twoStep.remove')}
          onPress={() => {
            finish.remove()
            navigateHome()
          }}
          type={BtnTypes.TERTIARY}
          size={BtnSizes.FULL}
          testID="SwapFinish/Remove"
        />
      </StickyCtaBottom>
    </Screen>
  )
}

const styles = StyleSheet.create({
  contentContainer: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
    flexGrow: 1,
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    marginTop: Spacing.Tiny4,
  },
  box: {
    backgroundColor: Colors.gray1,
    borderColor: Colors.gray2,
    borderWidth: 1,
    borderRadius: 12,
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  subContainer: {
    alignItems: 'flex-end',
  },
  sub: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  before: {
    ...typeScale.labelSmall,
    color: Colors.black,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.gray2,
  },
  spacer: {
    flex: 1,
  },
  stateContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
})
