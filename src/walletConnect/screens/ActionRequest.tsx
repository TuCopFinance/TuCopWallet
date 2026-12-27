import { WalletKitTypes } from '@reown/walletkit'
import { getSdkError } from '@walletconnect/utils'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import { APPROX_SYMBOL } from 'src/components/TokenEnterAmount'
import Touchable from 'src/components/Touchable'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { NETWORK_NAMES } from 'src/shared/conts'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { nativeFeeCurrencySelector, tokensByIdSelector } from 'src/tokens/selectors'
import { getFeeCurrenciesDisplayNames } from 'src/tokens/utils'
import Logger from 'src/utils/Logger'
import { SerializableTransactionRequest } from 'src/viem/preparedTransactionSerialization'
import { acceptRequest, denyRequest } from 'src/walletConnect/actions'
import {
  SupportedActions,
  chainAgnosticActions,
  getDisplayTextFromAction,
} from 'src/walletConnect/constants'
import {
  DecodedAllowance,
  decodeApproval,
  decodeCallValue,
  decodePayment,
  decodeTypedDataAllowance,
  describeAllowance,
  formatFeeAmount,
  formatPaymentAmount,
  tokenName,
} from 'src/walletConnect/decodePayment'
import ActionRequestPayload from 'src/walletConnect/screens/ActionRequestPayload'
import DappsDisclaimer from 'src/walletConnect/screens/DappsDisclaimer'
import { getNetworkFee } from 'src/walletConnect/screens/EstimatedNetworkFee'
import RequestContent, {
  RequestDetail,
  useDappMetadata,
} from 'src/walletConnect/screens/RequestContent'
import SheetStatus from 'src/walletConnect/screens/SheetStatus'
import { useIsDappListed } from 'src/walletConnect/screens/useIsDappListed'
import { sessionsSelector } from 'src/walletConnect/selectors'
import { walletConnectChainIdToNetworkId } from 'src/web3/networkConfig'

export interface ActionRequestProps {
  version: 2
  pendingAction: WalletKitTypes.EventArguments['session_request']
  supportedChains: string[]
  hasInsufficientGasFunds: boolean
  feeCurrenciesSymbols: string[]
  preparedTransaction?: SerializableTransactionRequest
  prepareTransactionErrorMessage?: string
}

const TX_METHODS: string[] = [
  SupportedActions.eth_signTransaction,
  SupportedActions.eth_sendTransaction,
]

const TYPED_DATA_METHODS: string[] = [
  SupportedActions.eth_signTypedData,
  SupportedActions.eth_signTypedData_v4,
]

function AllowanceWarning({ text, testID }: { text: string; testID: string }) {
  return (
    <InLineNotification
      variant={NotificationVariant.Warning}
      description={text}
      style={styles.warning}
      testID={testID}
    />
  )
}

function allowanceText(
  t: ReturnType<typeof useTranslation>['t'],
  allowance: DecodedAllowance,
  what: string
) {
  return allowance.spender
    ? t('dappRequest.allowance.warning', { spender: allowance.spender, what })
    : t('dappRequest.allowance.warningNoSpender', { what })
}

function TechDetails({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <View style={styles.techDetails}>
      <Touchable onPress={() => setOpen(!open)} testID="WalletConnectRequest/TechDetailsToggle">
        <Text style={styles.techDetailsToggle}>{t('dappRequest.techDetails')}</Text>
      </Touchable>
      {open && <View style={styles.techDetailsBody}>{children}</View>}
    </View>
  )
}

function ActionRequest({
  pendingAction,
  supportedChains,
  hasInsufficientGasFunds,
  feeCurrenciesSymbols,
  preparedTransaction,
  prepareTransactionErrorMessage,
}: ActionRequestProps) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const rechargeAfterClose = useRef(false)

  const sessions = useSelector(sessionsSelector)
  const activeSession = useMemo(() => {
    return sessions.find((s) => s.topic === pendingAction.topic)
  }, [sessions])
  const { url, dappName, dappImageUrl } = useDappMetadata(activeSession?.peer.metadata)
  const isDappListed = useIsDappListed(url)

  const chainId = pendingAction.params.chainId
  const networkId = walletConnectChainIdToNetworkId[chainId]
  const tokensById = useSelector((state) => tokensByIdSelector(state, [networkId]))
  const nativeFeeCurrency = useSelector((state) => nativeFeeCurrencySelector(state, networkId))

  useEffect(
    () => () => {
      if (rechargeAfterClose.current) {
        navigateToDeposit()
      }
    },
    []
  )

  if (!activeSession) {
    // should never happen
    Logger.error(
      'WalletConnectRequest/ActionRequestV2',
      'No active WallectConnect session could be found'
    )
    return null
  }

  const networkName = NETWORK_NAMES[networkId]
  const method = pendingAction.params.request.method
  const isTransaction = TX_METHODS.includes(method)

  const { title, action } = getDisplayTextFromAction(
    t,
    method as SupportedActions,
    dappName,
    networkName
  )

  const deny = () => dispatch(denyRequest(pendingAction, getSdkError('USER_REJECTED')))

  // Reject if the chain is not supported. Off-chain actions like personal_sign are still
  // allowed on unsupported chains (Cred Protocol does this), they do not depend on the chainId.
  if (!supportedChains.includes(chainId) && !chainAgnosticActions.includes(method)) {
    return (
      <RequestContent
        type="dismiss"
        onDismiss={() => dispatch(denyRequest(pendingAction, getSdkError('UNSUPPORTED_CHAINS')))}
        buttonText={t('close')}
        dappName={dappName}
        dappImageUrl={dappImageUrl}
        hideLogos
        title=""
        description={null}
        testId="WalletConnectActionRequest"
      >
        <SheetStatus
          title={t('connectedApps.unsupported.title')}
          body={t('connectedApps.unsupported.body', { dappName })}
          testID="WalletConnectActionRequest/Unsupported"
        />
      </RequestContent>
    )
  }

  if (isTransaction && hasInsufficientGasFunds) {
    const payment = decodePayment(pendingAction.params.request.params[0], networkId, tokensById)
    const details: RequestDetail[] = payment
      ? [
          {
            label: t('dappRequest.pay.amount'),
            value: formatPaymentAmount(t, payment.token, payment.amount),
          },
          { label: t('dappRequest.pay.to'), value: payment.to },
        ]
      : []
    return (
      <RequestContent
        type="confirm"
        onAccept={() => {
          rechargeAfterClose.current = true
          deny()
        }}
        onDeny={deny}
        buttonText={t('tabHome.addCOPm')}
        rejectText={t('dappRequest.reject')}
        dappName={dappName}
        dappImageUrl={dappImageUrl}
        title={
          payment
            ? t('dappRequest.pay.title', { dappName })
            : t('dappRequest.operation.title', { dappName })
        }
        description={null}
        requestDetails={details}
        testId="WalletConnectActionRequest"
      >
        <InLineNotification
          variant={NotificationVariant.Warning}
          description={t('dappRequest.noFee.body', {
            tokenName: getFeeCurrenciesDisplayNames(feeCurrenciesSymbols),
          })}
          style={styles.warning}
          testID="WalletConnectActionRequest/NoFee"
        />
      </RequestContent>
    )
  }

  if (isTransaction && !preparedTransaction) {
    return (
      <RequestContent
        type="dismiss"
        onDismiss={deny}
        buttonText={t('close')}
        dappName={dappName}
        dappImageUrl={dappImageUrl}
        hideLogos
        title=""
        description={null}
        testId="WalletConnectActionRequest"
      >
        <SheetStatus
          title={t('dappRequest.failed.title')}
          body={t('dappRequest.failed.body', { dappName })}
          testID="WalletConnectActionRequest/PrepareFailed"
        />
        <TechDetails>
          {!!prepareTransactionErrorMessage && (
            <Text style={styles.errorMessage}>{prepareTransactionErrorMessage}</Text>
          )}
          <ActionRequestPayload session={activeSession} request={pendingAction} />
        </TechDetails>
      </RequestContent>
    )
  }

  if (isTransaction && preparedTransaction) {
    const isSend = method === SupportedActions.eth_sendTransaction
    const payment = decodePayment(preparedTransaction, networkId, tokensById)
    const approval = payment ? null : decodeApproval(preparedTransaction)
    const callValue = payment ? null : decodeCallValue(preparedTransaction, networkId, tokensById)
    const fee = getNetworkFee([preparedTransaction], networkId, tokensById, nativeFeeCurrency)
    const amountLabel = payment ? formatPaymentAmount(t, payment.token, payment.amount) : undefined
    const details: RequestDetail[] = []
    if (payment) {
      details.push({ label: t('dappRequest.pay.amount'), value: amountLabel ?? null })
      details.push({ label: t('dappRequest.pay.to'), value: payment.to })
    }
    if (callValue) {
      details.push({
        label: t('dappRequest.pay.amount'),
        value: formatPaymentAmount(t, callValue.token, callValue.amount),
      })
    }
    if (fee) {
      details.push({
        label: t('dappRequest.pay.fee'),
        value: `${APPROX_SYMBOL} ${formatFeeAmount(t, fee.token, fee.amount)}`,
      })
    }
    if (payment && fee && fee.token.tokenId === payment.token.tokenId) {
      details.push({
        label: t('dappRequest.pay.total'),
        value: (
          <View>
            <Text style={styles.totalValue}>
              {formatPaymentAmount(t, payment.token, payment.amount.plus(fee.amount))}
            </Text>
            <Text style={styles.totalCaption}>
              {t('dappRequest.pay.from', { tokenName: tokenName(t, payment.token) })}
            </Text>
          </View>
        ),
      })
    }

    return (
      <RequestContent
        type="confirm"
        buttonText={
          !isSend
            ? t('allow')
            : amountLabel
              ? t('dappRequest.pay.send', { amount: amountLabel })
              : t('dappRequest.operation.confirm')
        }
        rejectText={t('dappRequest.reject')}
        onAccept={() => dispatch(acceptRequest(pendingAction, preparedTransaction, amountLabel))}
        onDeny={deny}
        dappName={dappName}
        dappImageUrl={dappImageUrl}
        title={
          !isSend
            ? title
            : payment
              ? t('dappRequest.pay.title', { dappName })
              : t('dappRequest.operation.title', { dappName })
        }
        description={null}
        requestDetails={details}
        testId="WalletConnectActionRequest"
      >
        {approval && (
          <AllowanceWarning
            text={allowanceText(t, approval, describeAllowance(t, approval, networkId, tokensById))}
            testID="WalletConnectActionRequest/Approval"
          />
        )}
        {!payment && !approval && !callValue && (
          <InLineNotification
            variant={NotificationVariant.Info}
            description={t('dappRequest.pay.amountUnknown')}
            style={styles.warning}
            testID="WalletConnectActionRequest/AmountUnknown"
          />
        )}
        <TechDetails>
          <ActionRequestPayload
            session={activeSession}
            request={pendingAction}
            preparedTransaction={preparedTransaction}
          />
        </TechDetails>
        <DappsDisclaimer isDappListed={isDappListed} />
      </RequestContent>
    )
  }

  if (TYPED_DATA_METHODS.includes(method)) {
    // A typed-data signature can grant spending (Permit, Permit2, orders) with no transaction.
    const allowance = decodeTypedDataAllowance(pendingAction.params.request.params)
    return (
      <RequestContent
        type="confirm"
        buttonText={action}
        rejectText={t('dappRequest.reject')}
        onAccept={() => dispatch(acceptRequest(pendingAction))}
        onDeny={deny}
        dappName={dappName}
        dappImageUrl={dappImageUrl}
        title={t('dappRequest.signTyped.title', { dappName })}
        description={t('dappRequest.signTyped.body', { dappName })}
        testId="WalletConnectActionRequest"
      >
        {allowance && (
          <AllowanceWarning
            text={allowanceText(
              t,
              allowance,
              describeAllowance(t, allowance, networkId, tokensById)
            )}
            testID="WalletConnectActionRequest/Permit"
          />
        )}
        <TechDetails>
          <ActionRequestPayload session={activeSession} request={pendingAction} />
        </TechDetails>
        <DappsDisclaimer isDappListed={isDappListed} />
      </RequestContent>
    )
  }

  // personal_sign / eth_sign: nothing moves, the dapp checks wallet ownership.
  return (
    <RequestContent
      type="confirm"
      buttonText={action}
      rejectText={t('dappRequest.reject')}
      onAccept={() => dispatch(acceptRequest(pendingAction))}
      onDeny={deny}
      dappName={dappName}
      dappImageUrl={dappImageUrl}
      title={t('dappRequest.sign.title')}
      description={t('dappRequest.sign.body', { dappName })}
      testId="WalletConnectActionRequest"
    >
      <TechDetails>
        <ActionRequestPayload session={activeSession} request={pendingAction} />
      </TechDetails>
      <DappsDisclaimer isDappListed={isDappListed} />
    </RequestContent>
  )
}

const styles = StyleSheet.create({
  warning: {
    marginBottom: Spacing.Thick24,
  },
  techDetails: {
    marginBottom: Spacing.Regular16,
  },
  techDetailsToggle: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
    paddingVertical: Spacing.Smallest8,
  },
  techDetailsBody: {
    marginTop: Spacing.Smallest8,
  },
  errorMessage: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginBottom: Spacing.Smallest8,
  },
  totalValue: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
  },
  totalCaption: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
})

export default ActionRequest
