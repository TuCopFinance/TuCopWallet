import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useLayoutEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, StyleSheet, Text, View } from 'react-native'
import Screen from 'src/components/Screen'
import { SendEvents } from 'src/analytics/Events'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { ErrorMessages } from 'src/app/ErrorMessages'
import { showErrorMessage } from 'src/components/ErrorMessage'
import BackButton from 'src/components/BackButton'
import ContactCircle from 'src/components/ContactCircle'
import FeeSummary from 'src/components/FeeSummary'
import LineItemRow from 'src/components/LineItemRow'
import ReviewFrame from 'src/components/ReviewFrame'
import ShortenedAddress from 'src/components/ShortenedAddress'
import TokenDisplay from 'src/components/TokenDisplay'
import TokenTotalLineItem from 'src/components/TokenTotalLineItem'
import CustomHeader from 'src/components/header/CustomHeader'
import { e164NumberToAddressSelector } from 'src/identity/selectors'
import { getLocalCurrencyCode } from 'src/localCurrency/selectors'
import { noHeader } from 'src/navigator/Headers'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { getDisplayName } from 'src/recipients/recipient'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { sendPayment } from 'src/send/actions'
import { isSendingSelector } from 'src/send/selectors'
import { usePrepareSendTransactions } from 'src/send/usePrepareSendTransactions'
import DisconnectBanner from 'src/shared/DisconnectBanner'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useAmountAsUsd, useTokenInfo, useTokenToLocalAmount } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransaction } from 'src/viem/preparedTransactionSerialization'
import useBackHandler from 'src/utils/useBackHandler'
import { walletAddressSelector } from 'src/web3/selectors'

type OwnProps = NativeStackScreenProps<
  StackParamList,
  Screens.SendConfirmation | Screens.SendConfirmationModal
>
type Props = OwnProps

const DEBOUNCE_TIME_MS = 250

export const sendConfirmationScreenNavOptions = noHeader

function SendConfirmation(props: Props) {
  const { t } = useTranslation()

  const {
    origin,
    transactionData: { recipient, tokenAmount, tokenAddress, tokenId },
  } = props.route.params

  const { prepareTransactionsResult, refreshPreparedTransactions, clearPreparedTransactions } =
    usePrepareSendTransactions()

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

  const walletAddress = useSelector(walletAddressSelector)
  const feeCurrencies = useSelector((state) => feeCurrenciesSelector(state, tokenInfo!.networkId))

  const dispatch = useDispatch()

  useEffect(() => {
    if (!walletAddress || !tokenInfo) {
      return // should never happen
    }
    clearPreparedTransactions()
    const debouncedRefreshTransactions = setTimeout(() => {
      return refreshPreparedTransactions({
        amount: tokenAmount,
        token: tokenInfo,
        recipientAddress: recipient.address,
        walletAddress,
        feeCurrencies,
      })
    }, DEBOUNCE_TIME_MS)
    return () => clearTimeout(debouncedRefreshTransactions)
  }, [tokenInfo, tokenAmount, recipient, walletAddress, feeCurrencies])

  const e164NumberToAddress = useSelector(e164NumberToAddressSelector)
  const showAddress =
    !!recipient.e164PhoneNumber && (e164NumberToAddress[recipient.e164PhoneNumber]?.length ?? 0) > 1

  const disableSend =
    isSending || !prepareTransactionsResult || prepareTransactionsResult.type !== 'possible'

  const feeInUsd =
    maxFeeAmount && feeTokenInfo?.priceUsd ? maxFeeAmount.times(feeTokenInfo.priceUsd) : undefined

  const FeeContainer = () => {
    return (
      <View style={styles.feeContainer}>
        <LineItemRow
          testID="SendConfirmation/fee"
          title={t('feeEstimate')}
          textStyle={typeScale.bodyMedium}
          amount={
            maxFeeAmount && feeTokenInfo ? (
              <FeeSummary
                layout="inline"
                components={[{ amount: maxFeeAmount, token: feeTokenInfo }]}
                testID="SendConfirmation/FeeSummary"
              />
            ) : undefined
          }
          isLoading={!maxFeeAmount}
        />
        <TokenTotalLineItem
          tokenAmount={tokenAmount}
          tokenId={tokenId}
          feeToAddInUsd={feeInUsd}
          showLocalAmountForTotal={false}
          showApproxTotalBalance={true}
          showApproxExchangeRate={true}
        />
      </View>
    )
  }

  const onSend = () => {
    const preparedTransaction =
      prepareTransactionsResult &&
      prepareTransactionsResult.type === 'possible' &&
      prepareTransactionsResult.transactions[0]
    if (!preparedTransaction) {
      // Defensive guard - button should be disabled when no prepared transaction.
      showErrorMessage({
        error: new Error(ErrorMessages.SEND_PAYMENT_FAILED),
        context: { screen: 'SendConfirmation', action: 'onSend' },
        variant: 'sheet',
      })
      return
    }

    AppAnalytics.track(SendEvents.send_confirm_send, {
      origin,
      recipientType: recipient.recipientType,
      isScan: props.route.params.isFromScan,
      localCurrency: localCurrencyCode,
      usdAmount: usdAmount?.toString() ?? null,
      localCurrencyAmount: localAmount?.toString() ?? null,
      tokenAmount: tokenAmount.toString(),
      tokenSymbol: tokenInfo?.symbol ?? '',
      tokenAddress: tokenAddress ?? null,
      networkId: tokenInfo?.networkId ?? null,
      tokenId,
      isTokenManuallyImported: !!tokenInfo?.isManuallyImported,
    })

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
  }

  return (
    <Screen
      padding="Smallest8"
      // No modal display on android so we fall back to the Screen default (top+bottom)
      edges={
        props.route.name === Screens.SendConfirmationModal && Platform.OS === 'ios'
          ? ['bottom']
          : undefined
      }
    >
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Smallest8 }}
        left={<BackButton eventName={SendEvents.send_confirm_back} disabled={isSending} />}
        title={t('reviewPayment')}
      />
      <DisconnectBanner />
      <ReviewFrame
        FooterComponent={FeeContainer}
        confirmButton={{
          action: onSend,
          text: t('send'),
          disabled: disableSend,
        }}
        isSending={isSending}
      >
        <View style={styles.transferContainer}>
          <View style={styles.headerContainer}>
            <ContactCircle recipient={recipient} />
            <View style={styles.recipientInfoContainer}>
              <Text style={styles.headerText} testID="HeaderText">
                {t('sending')}
              </Text>
              <Text testID="DisplayName" style={styles.displayName}>
                {getDisplayName(recipient, t)}
              </Text>
              {showAddress && (
                <View style={styles.addressContainer} testID="RecipientAddress">
                  <ShortenedAddress style={styles.address} address={recipient.address} />
                </View>
              )}
            </View>
          </View>
          <TokenDisplay
            testID="SendAmount"
            style={styles.amount}
            amount={tokenAmount}
            tokenId={tokenId}
            showLocalAmount={false}
          />
          <TokenDisplay
            testID="SendAmountFiat"
            style={styles.amountSubscript}
            amount={tokenAmount}
            tokenId={tokenInfo?.tokenId}
            showLocalAmount={true}
          />
        </View>
      </ReviewFrame>
    </Screen>
  )
}

const styles = StyleSheet.create({
  feeContainer: {
    padding: Spacing.Regular16,
    paddingBottom: Spacing.Smallest8,
  },
  transferContainer: {
    alignItems: 'flex-start',
    paddingBottom: Spacing.Thick24,
  },
  headerContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  recipientInfoContainer: {
    paddingLeft: Spacing.Smallest8,
  },
  headerText: {
    ...typeScale.labelMedium,
    color: colors.gray4,
  },
  displayName: {
    ...typeScale.labelMedium,
    color: colors.black,
  },
  addressContainer: {
    flexDirection: 'row',
  },
  address: {
    ...typeScale.labelSmall,
    color: colors.gray5,
    paddingRight: Spacing.Tiny4,
  },
  amount: {
    ...typeScale.titleLarge,
    paddingVertical: Spacing.Smallest8,
    color: colors.black,
  },
  amountSubscript: {
    ...typeScale.bodyMedium,
    color: colors.gray5,
    paddingBottom: Spacing.Regular16,
  },
})

export default SendConfirmation
