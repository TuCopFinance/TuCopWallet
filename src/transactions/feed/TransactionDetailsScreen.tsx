import BigNumber from 'bignumber.js'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useLayoutEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { addressToDisplayNameSelector } from 'src/identity/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { coinbasePaySendersSelector, rewardsSendersSelector } from 'src/recipients/reducer'
import { useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { useTokenInfo } from 'src/tokens/hooks'
import TransactionDetails from 'src/transactions/feed/TransactionDetails'
import { ClaimRewardContent } from 'src/transactions/feed/detailContent/ClaimRewardContent'
import {
  EarnClaimContent,
  EarnDepositContent,
  EarnWithdrawContent,
} from 'src/transactions/feed/detailContent/EarnContent'
import TokenApprovalDetails from 'src/transactions/feed/detailContent/TokenApprovalDetails'
import TransferSentContent from 'src/transactions/feed/detailContent/TransferSentContent'
import { TokenExchange, TokenTransaction, TokenTransactionTypeV2 } from 'src/transactions/types'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { Currency } from 'src/utils/currencies'
import networkConfig from 'src/web3/networkConfig'
import { DepositOrWithdrawContent } from './detailContent/DepositOrWithdrawContent'
import RewardReceivedContent from './detailContent/RewardReceivedContent'
import SwapContent from './detailContent/SwapContent'
import TransferReceivedContent from './detailContent/TransferReceivedContent'
import { moneyContext } from 'src/tokens/dollarGroup'

type Props = NativeStackScreenProps<StackParamList, Screens.TransactionDetailsScreen>

function useHeaderTitle(transaction: TokenTransaction) {
  const { t } = useTranslation()
  const celoTokenId = useTokenInfo(networkConfig.currencyToTokenId[Currency.Celo])?.tokenId
  const rewardsSenders = useSelector(rewardsSendersSelector)
  const addressToDisplayName = useSelector(addressToDisplayNameSelector)
  const coinbasePaySenders = useSelector(coinbasePaySendersSelector)

  switch (transaction.type) {
    case TokenTransactionTypeV2.Exchange:
      // TODO: Change this to show any exchanges, not just CELO sell/purchase.
      const isCeloSell = transaction.inAmount.tokenId === celoTokenId
      return isCeloSell ? t('soldGold') : t('purchasedGold')
    case TokenTransactionTypeV2.Sent:
      const isCeloSend = transaction.amount.tokenId === celoTokenId
      return isCeloSend ? t('transactionHeaderWithdrewCelo') : t('transactionHeaderSent')
    case TokenTransactionTypeV2.Received:
      const transfer = transaction
      const isCeloReception = transfer.amount.tokenId === celoTokenId
      const isCoinbasePaySenders = coinbasePaySenders.includes(transfer.address)
      if (
        rewardsSenders.includes(transfer.address) ||
        addressToDisplayName[transfer.address]?.isCeloRewardSender
      ) {
        return t('transactionHeaderCeloReward')
      } else {
        return isCeloReception || isCoinbasePaySenders
          ? t('transactionHeaderCeloDeposit')
          : t('transactionHeaderReceived')
      }
    case TokenTransactionTypeV2.NftReceived:
      return t('transactionHeaderNftReceived')
    case TokenTransactionTypeV2.NftSent:
      return t('transactionHeaderNftSent')
    case TokenTransactionTypeV2.CrossChainSwapTransaction:
    case TokenTransactionTypeV2.SwapTransaction:
      return t('swapScreen.title')
    case TokenTransactionTypeV2.Approval:
      return t('transactionFeed.approvalTransactionTitle')
    case TokenTransactionTypeV2.Deposit:
      return t('transactionFeed.depositTitle', {
        context: moneyContext(transaction.outAmount.tokenId),
      })
    case TokenTransactionTypeV2.Withdraw:
      return t('transactionFeed.withdrawTitle', {
        context: moneyContext(transaction.inAmount.tokenId),
      })
    case TokenTransactionTypeV2.ClaimReward:
      return t('transactionFeed.claimRewardTitle')
    case TokenTransactionTypeV2.EarnWithdraw:
      return t('earnFlow.transactionFeed.earnWithdrawTitle')
    case TokenTransactionTypeV2.EarnClaimReward:
      return t('earnFlow.transactionFeed.earnClaimTitle')
    case TokenTransactionTypeV2.EarnSwapDeposit:
    case TokenTransactionTypeV2.EarnDeposit:
      return t('earnFlow.transactionFeed.earnDepositTitle')
  }
}

function TransactionDetailsScreen({ route, navigation }: Props) {
  const { transaction } = route.params
  const { t } = useTranslation()

  const addressToDisplayName = useSelector(addressToDisplayNameSelector)
  const rewardsSenders = useSelector(rewardsSendersSelector)
  const title = useHeaderTitle(transaction)
  useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: title })
  }, [navigation, title])
  const subtitle =
    transaction.type === TokenTransactionTypeV2.CrossChainSwapTransaction
      ? t('transactionFeed.crossChainSwapTransactionLabel')
      : undefined

  let content
  let retryHandler

  switch (transaction.type) {
    case TokenTransactionTypeV2.Sent:
      const sentTransfer = transaction
      retryHandler = () => navigate(Screens.SendSelectRecipient)
      content = <TransferSentContent transfer={sentTransfer} />
      break
    case TokenTransactionTypeV2.Received:
      const receivedTransfer = transaction
      const isRewardSender =
        rewardsSenders.includes(receivedTransfer.address) ||
        addressToDisplayName[receivedTransfer.address]?.isCeloRewardSender
      if (isRewardSender) {
        content = <RewardReceivedContent transfer={receivedTransfer} />
      } else {
        content = <TransferReceivedContent transfer={receivedTransfer} />
      }
      break
    case TokenTransactionTypeV2.CrossChainSwapTransaction:
    case TokenTransactionTypeV2.SwapTransaction:
      content = <SwapContent transaction={transaction} />
      if (canRetrySwap(transaction)) {
        retryHandler = () => navigate(Screens.SwapEnterAmount, swapRetryParams(transaction))
      }
      break
    case TokenTransactionTypeV2.Deposit:
    case TokenTransactionTypeV2.Withdraw:
      content = <DepositOrWithdrawContent transaction={transaction} />
      break
    case TokenTransactionTypeV2.ClaimReward:
      content = <ClaimRewardContent transaction={transaction} />
      break
    case TokenTransactionTypeV2.EarnClaimReward:
      content = <EarnClaimContent transaction={transaction} />
      break
    case TokenTransactionTypeV2.EarnWithdraw:
      content = <EarnWithdrawContent transaction={transaction} />
      break
    case TokenTransactionTypeV2.EarnDeposit:
      content = <EarnDepositContent transaction={transaction} />
      break
    case TokenTransactionTypeV2.EarnSwapDeposit:
      content = <EarnDepositContent transaction={transaction} />
      break
    case TokenTransactionTypeV2.Approval:
      content = <TokenApprovalDetails transaction={transaction} />
      break
  }

  return (
    <TransactionDetails transaction={transaction} retryHandler={retryHandler} subtitle={subtitle}>
      {content}
    </TransactionDetails>
  )
}

export default TransactionDetailsScreen

// A failed swap retries with the same pair and amount; an atomic batch that
// spent several dollars retries as one Dólares amount.
function canRetrySwap({ inAmount, outAmount }: TokenExchange) {
  if (outAmount.tokenId === networkConfig.xaut0TokenId) {
    return true // selling gold is never turned off
  }
  return getFeatureGate(
    inAmount.tokenId === networkConfig.xaut0TokenId
      ? StatsigFeatureGates.SHOW_GOLD
      : StatsigFeatureGates.SHOW_SWAP
  )
}

function swapRetryParams(transaction: TokenExchange) {
  const legs = transaction.fromTokenAmounts ?? []
  const isBatch = legs.length > 1
  const amount = isBatch
    ? legs.reduce((sum, leg) => sum.plus(new BigNumber(leg.value).abs()), new BigNumber(0))
    : new BigNumber(transaction.outAmount.value).abs()
  return {
    fromTokenId: isBatch ? DOLARES_VIRTUAL_TOKEN_ID : transaction.outAmount.tokenId,
    toTokenId: transaction.inAmount.tokenId,
    amount: amount.toString(),
    origin: 'activity' as const,
    totalSteps: 2 as const,
  }
}
