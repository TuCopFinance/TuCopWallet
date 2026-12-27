import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SendEvents } from 'src/analytics/Events'
import { copLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import FullAddress from 'src/components/FullAddress'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import StepProgress from 'src/components/StepProgress'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import Touchable from 'src/components/Touchable'
import CustomHeader from 'src/components/header/CustomHeader'
import InfoIcon from 'src/icons/status/InfoIcon'
import { getLocalCurrencyCode, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { noHeader } from 'src/navigator/Headers'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { setNextPinPrompt } from 'src/pincode/pinPrompt'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { formatSendAmount, useSendTokenName } from 'src/send/SendTokenChoices'
import { sendPayment } from 'src/send/actions'
import { isSendingSelector } from 'src/send/selectors'
import { usePrepareSendTransactions } from 'src/send/usePrepareSendTransactions'
import DisconnectBanner from 'src/shared/DisconnectBanner'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useAmountAsUsd, useTokenInfo, useTokenToLocalAmount } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { convertTokenToLocalAmount } from 'src/tokens/utils'
import useBackHandler from 'src/utils/useBackHandler'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransaction } from 'src/viem/preparedTransactionSerialization'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<
  StackParamList,
  Screens.SendConfirmation | Screens.SendConfirmationModal
>

const DEBOUNCE_TIME_MS = 250

export const sendConfirmationScreenNavOptions = noHeader

// "Revisa tu envio" (s2-14, s2-58) with the fee sheet (s2-30) and the fee
// error state (s2-28).
function SendConfirmation(props: Props) {
  const { t } = useTranslation()

  const {
    origin,
    totalSteps = 4,
    amountFromCode = false,
    isFromScan,
    transactionData: { recipient, tokenAmount, tokenAddress, tokenId },
  } = props.route.params

  const {
    prepareTransactionsResult,
    refreshPreparedTransactions,
    clearPreparedTransactions,
    prepareTransactionError,
    prepareTransactionLoading,
  } = usePrepareSendTransactions()

  const { maxFeeAmount, feeCurrency: feeTokenInfo } =
    getFeeCurrencyAndAmounts(prepareTransactionsResult)

  const tokenInfo = useTokenInfo(tokenId)
  const isSending = useSelector(isSendingSelector)
  // While the payment is being sent, leaving would let the review be opened
  // and sent again.
  useBackHandler(() => isSending, [isSending])
  useLayoutEffect(() => {
    props.navigation.setOptions({ gestureEnabled: !isSending })
  }, [props.navigation, isSending])
  const fromModal = props.route.name === Screens.SendConfirmationModal
  const localCurrencyCode = useSelector(getLocalCurrencyCode)
  const localAmount = useTokenToLocalAmount(tokenAmount, tokenId)
  const usdAmount = useAmountAsUsd(tokenAmount, tokenId)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const tokenName = useSendTokenName()
  const feeSheetRef = useRef<BottomSheetModalRefType>(null)

  const walletAddress = useSelector(walletAddressSelector)
  const feeCurrencies = useSelector((state) => feeCurrenciesSelector(state, tokenInfo!.networkId))

  const dispatch = useDispatch()

  const refresh = () => {
    if (!walletAddress || !tokenInfo) {
      return // should never happen
    }
    return refreshPreparedTransactions({
      amount: tokenAmount,
      token: tokenInfo,
      recipientAddress: recipient.address,
      walletAddress,
      feeCurrencies,
    })
  }

  useEffect(() => {
    if (!walletAddress || !tokenInfo) {
      return
    }
    clearPreparedTransactions()
    const debouncedRefreshTransactions = setTimeout(refresh, DEBOUNCE_TIME_MS)
    return () => clearTimeout(debouncedRefreshTransactions)
  }, [tokenInfo, tokenAmount, recipient, walletAddress, feeCurrencies])

  // The PIN context is one-shot; drop it if the wallet was unlocked and no PIN
  // screen consumed it.
  useEffect(() => {
    if (!isSending) {
      setNextPinPrompt(null)
    }
  }, [isSending])

  if (!tokenInfo) {
    return null
  }

  const isPesos = tokenId === networkConfig.copmTokenId
  const amountLabel = formatSendAmount(tokenInfo, tokenAmount)
  const amountLocalLabel = !isPesos && localAmount ? `\u2248 ${copLabel(localAmount)}` : null

  const feeLocal =
    maxFeeAmount && feeTokenInfo
      ? convertTokenToLocalAmount({
          tokenAmount: maxFeeAmount,
          tokenInfo: feeTokenInfo,
          usdToLocalRate,
        })
      : null
  const feeLabel = feeLocal
    ? copLabel(feeLocal.integerValue(BigNumber.ROUND_UP))
    : maxFeeAmount && feeTokenInfo
      ? formatSendAmount(feeTokenInfo, maxFeeAmount)
      : null

  const prepareDone = !prepareTransactionLoading && !!prepareTransactionsResult
  const feeFailed =
    !prepareTransactionLoading &&
    (!!prepareTransactionError || (prepareDone && prepareTransactionsResult?.type !== 'possible'))
  const feeLoading = !feeFailed && !feeLabel

  const feePaidFromSent = !!feeTokenInfo && feeTokenInfo.tokenId === tokenId
  const totalLabel =
    !feeFailed && feePaidFromSent && maxFeeAmount
      ? `\u2248 ${formatSendAmount(tokenInfo, tokenAmount.plus(maxFeeAmount))}`
      : null
  const feeCoin = feeTokenInfo ? tokenName(feeTokenInfo) : tokenName(tokenInfo)

  const disableSend =
    isSending || !prepareTransactionsResult || prepareTransactionsResult.type !== 'possible'

  const onCancel = () => {
    AppAnalytics.track(SendEvents.send_cancel)
    navigateHome()
  }

  const onSend = () => {
    const preparedTransaction =
      prepareTransactionsResult &&
      prepareTransactionsResult.type === 'possible' &&
      prepareTransactionsResult.transactions[0]
    if (!preparedTransaction) {
      return // the button is disabled without a prepared transaction
    }

    AppAnalytics.track(SendEvents.send_confirm_send, {
      origin,
      recipientType: recipient.recipientType,
      isScan: props.route.params.isFromScan,
      localCurrency: localCurrencyCode,
      usdAmount: usdAmount?.toString() ?? null,
      localCurrencyAmount: localAmount?.toString() ?? null,
      tokenAmount: tokenAmount.toString(),
      tokenSymbol: tokenInfo.symbol,
      tokenAddress: tokenAddress ?? null,
      networkId: tokenInfo.networkId,
      tokenId,
      isTokenManuallyImported: !!tokenInfo.isManuallyImported,
    })

    setNextPinPrompt({ subtitle: t('sendFlow.pin.context', { amount: amountLabel }) })
    const startedAt = Date.now()
    dispatch(
      sendPayment(
        tokenAmount,
        tokenId,
        usdAmount,
        recipient,
        fromModal,
        getSerializablePreparedTransaction(preparedTransaction)
      )
    )
    navigate(Screens.SendStatus, {
      tokenId,
      amount: tokenAmount.toString(),
      recipientName: recipient.name || undefined,
      startedAt,
    })
  }

  // From a code, an unsaved recipient is shown by address only.
  const name = recipient.name || (amountFromCode ? null : t('sendFlow.recipient.unnamed'))

  const onChangeAmount = () => {
    navigate(Screens.SendEnterAmount, {
      recipient,
      isFromScan,
      origin,
      defaultTokenIdOverride: tokenId,
      forceTokenId: true,
      initialAmount: tokenAmount.toString(),
    })
  }

  return (
    <Screen
      // No modal display on android so we fall back to the Screen default (top+bottom)
      edges={
        props.route.name === Screens.SendConfirmationModal && Platform.OS === 'ios'
          ? ['bottom']
          : undefined
      }
    >
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton eventName={SendEvents.send_confirm_back} disabled={isSending} />}
        title={t('review')}
      />
      {!amountFromCode && (
        <View style={styles.stepProgress}>
          <StepProgress step={totalSteps} totalSteps={totalSteps} />
        </View>
      )}
      <DisconnectBanner />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{t('sendFlow.review.title')}</Text>
        <Text style={styles.body}>
          {amountFromCode ? t('sendFlow.review.fromCode') : t('sendFlow.review.irreversible')}
        </Text>

        <View style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.label}>{t('sendFlow.review.youSend')}</Text>
            <View style={styles.valueColumn}>
              <Text style={styles.amount} testID="SendConfirmation/Amount">
                {amountLabel}
              </Text>
              {!!amountLocalLabel && (
                <Text style={styles.sub} testID="SendConfirmation/AmountLocal">
                  {amountLocalLabel}
                </Text>
              )}
              {amountFromCode && (
                <Touchable
                  onPress={onChangeAmount}
                  disabled={isSending}
                  style={styles.changeAmount}
                  testID="SendConfirmation/ChangeAmount"
                  accessibilityRole="button"
                >
                  <Text style={styles.link}>{t('sendFlow.review.changeAmount')}</Text>
                </Touchable>
              )}
            </View>
          </View>

          <View style={styles.recipient}>
            <View style={styles.row}>
              <Text style={styles.label}>{t('sendFlow.review.to')}</Text>
              {!!name && (
                <Text style={styles.value} testID="SendConfirmation/RecipientName">
                  {name}
                </Text>
              )}
            </View>
            <FullAddress
              address={recipient.address}
              emphasizeEnds
              style={styles.address}
              testID="SendConfirmation/Address"
            />
          </View>

          {!isPesos && (
            <>
              <View style={styles.row}>
                <Text style={styles.label}>{t('sendFlow.review.coin')}</Text>
                <View style={styles.coin}>
                  <TokenIcon token={tokenInfo} size={IconSize.XSMALL} />
                  <Text style={styles.value} testID="SendConfirmation/Coin">
                    {tokenName(tokenInfo)}
                  </Text>
                </View>
              </View>
              <View style={styles.row}>
                <Text style={styles.label}>{t('sendFlow.review.network')}</Text>
                <Text style={styles.value}>{t('sendFlow.review.networkCelo')}</Text>
              </View>
            </>
          )}

          <View style={styles.divider} />

          <View style={styles.row}>
            <Touchable
              onPress={() => feeSheetRef.current?.snapToIndex(0)}
              accessibilityRole="button"
              accessibilityLabel={t('sendFlow.networkFee')}
              testID="SendConfirmation/FeeInfo"
            >
              <View style={styles.feeLabel}>
                <Text style={styles.label}>{t('sendFlow.networkFee')}</Text>
                <InfoIcon size={16} color={colors.gray4} />
              </View>
            </Touchable>
            {feeLoading ? (
              <ActivityIndicator color={colors.primary} testID="SendConfirmation/FeeLoading" />
            ) : feeFailed ? (
              <Text style={styles.muted} testID="SendConfirmation/FeeUnknown">
                {t('sendFlow.review.feeUnknown')}
              </Text>
            ) : (
              <Text style={styles.value} testID="SendConfirmation/Fee">
                {`\u2248 ${feeLabel}`}
              </Text>
            )}
          </View>

          {!!totalLabel && (
            <>
              <View style={styles.divider} />
              <View style={styles.row}>
                <Text style={styles.label}>
                  {t('sendFlow.review.total', { coin: tokenName(tokenInfo) })}
                </Text>
                <View style={styles.valueColumn}>
                  <Text style={styles.value} testID="SendConfirmation/Total">
                    {totalLabel}
                  </Text>
                  <Text style={styles.sub}>
                    {t('sendFlow.review.totalDetail', { amount: amountLabel })}
                  </Text>
                </View>
              </View>
            </>
          )}
        </View>

        {feeFailed && (
          <InLineNotification
            variant={NotificationVariant.Error}
            description={t('sendFlow.review.feeError')}
            testID="SendConfirmation/FeeError"
          />
        )}
      </ScrollView>

      <View style={styles.buttons}>
        {feeFailed ? (
          <Button
            text={t('sendFlow.retry')}
            onPress={refresh}
            size={BtnSizes.FULL}
            testID="SendConfirmation/Retry"
          />
        ) : (
          <Button
            text={t('sendFlow.review.cta', { amount: amountLabel })}
            onPress={onSend}
            disabled={disableSend}
            showLoading={isSending}
            size={BtnSizes.FULL}
            testID="ConfirmButton"
          />
        )}
        <Button
          text={t('cancel')}
          onPress={onCancel}
          disabled={isSending}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          testID="SendConfirmation/Cancel"
        />
      </View>

      <BottomSheet
        forwardedRef={feeSheetRef}
        title={t('sendFlow.networkFee')}
        testId="SendConfirmation/FeeSheet"
      >
        <View style={styles.sheet}>
          <Text style={styles.body}>{t('sendFlow.feeSheet.body')}</Text>
          {!!feeLabel && (
            <View style={styles.row}>
              <Text style={styles.label}>{t('sendFlow.networkFee')}</Text>
              <View style={styles.valueColumn}>
                <Text style={styles.value}>{`\u2248 ${feeLabel}`}</Text>
                <Text style={styles.sub}>{t('sendFlow.feeSheet.paidFrom', { coin: feeCoin })}</Text>
              </View>
            </View>
          )}
          <Button
            text={t('swapScreen.transactionDetails.networkFeeInfoDismissButton')}
            onPress={() => feeSheetRef.current?.close()}
            size={BtnSizes.FULL}
            testID="SendConfirmation/FeeSheet/Dismiss"
          />
        </View>
      </BottomSheet>
    </Screen>
  )
}

const styles = StyleSheet.create({
  stepProgress: {
    paddingHorizontal: Spacing.Regular16,
  },
  content: {
    padding: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleMedium,
    color: colors.black,
  },
  body: {
    ...typeScale.bodyMedium,
    color: colors.gray4,
  },
  card: {
    backgroundColor: colors.gray1,
    borderRadius: 16,
    padding: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: Spacing.Smallest8,
    minHeight: 24,
  },
  recipient: {
    gap: Spacing.Tiny4,
  },
  valueColumn: {
    alignItems: 'flex-end',
    flexShrink: 1,
  },
  label: {
    ...typeScale.bodyMedium,
    color: colors.gray4,
  },
  value: {
    ...typeScale.labelSemiBoldMedium,
    color: colors.black,
    textAlign: 'right',
    flexShrink: 1,
  },
  muted: {
    ...typeScale.bodyMedium,
    color: colors.gray4,
  },
  amount: {
    ...typeScale.titleMedium,
    color: colors.black,
    textAlign: 'right',
  },
  sub: {
    ...typeScale.bodySmall,
    color: colors.gray4,
    textAlign: 'right',
  },
  address: {
    ...typeScale.bodySmall,
    color: colors.black,
  },
  changeAmount: {
    minHeight: 44,
    justifyContent: 'center',
  },
  link: {
    ...typeScale.labelSemiBoldMedium,
    color: colors.primary,
    textDecorationLine: 'underline',
  },
  coin: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
  },
  feeLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
    minHeight: 44,
  },
  divider: {
    height: 1,
    backgroundColor: colors.gray2,
  },
  buttons: {
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  sheet: {
    gap: Spacing.Regular16,
  },
})

export default SendConfirmation
