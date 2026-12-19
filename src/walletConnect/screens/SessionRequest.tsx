import { WalletKitTypes } from '@reown/walletkit'
import { SessionTypes } from '@walletconnect/types'
import { getSdkError } from '@walletconnect/utils'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'src/redux/hooks'
import { acceptSession, denySession } from 'src/walletConnect/actions'
import RequestContent, { useDappMetadata } from 'src/walletConnect/screens/RequestContent'
import { dappHost } from 'src/walletConnect/screens/DappTile'
import SheetStatus from 'src/walletConnect/screens/SheetStatus'

export type SessionRequestProps = {
  version: 2
  pendingSession: WalletKitTypes.EventArguments['session_proposal']
  namespacesToApprove: SessionTypes.Namespaces | null
  supportedChains: string[]
}

// do not destructure props or else the type inference is lost
function SessionRequest({ pendingSession, namespacesToApprove }: SessionRequestProps) {
  const { metadata } = pendingSession.params.proposer

  const { t } = useTranslation()
  const dispatch = useDispatch()

  const { url, dappName, dappImageUrl } = useDappMetadata(metadata)

  if (!namespacesToApprove) {
    // We couldn't build a namespace to approve (not an EVM chain), so the session is rejected.
    return (
      <RequestContent
        type="dismiss"
        onDismiss={() => {
          dispatch(denySession(pendingSession, getSdkError('UNSUPPORTED_NAMESPACE_KEY')))
        }}
        buttonText={t('close')}
        dappName={dappName}
        dappImageUrl={dappImageUrl}
        hideLogos
        title=""
        description={null}
        testId="WalletConnectSessionRequest"
      >
        <SheetStatus
          title={t('connectedApps.unsupported.title')}
          body={t('connectedApps.unsupported.body', { dappName })}
          testID="WalletConnectSessionRequest/Unsupported"
        />
      </RequestContent>
    )
  }

  return (
    <RequestContent
      type="confirm"
      buttonText={t('connectedApps.request.connect')}
      rejectText={t('connectedApps.request.reject')}
      onAccept={() => {
        dispatch(acceptSession(pendingSession, namespacesToApprove))
      }}
      onDeny={() => {
        dispatch(denySession(pendingSession, getSdkError('USER_REJECTED')))
      }}
      dappName={dappName}
      dappImageUrl={dappImageUrl}
      title={t('connectedApps.request.title', { dappName })}
      subtitle={dappHost(url)}
      description={t('connectedApps.request.body')}
      testId="WalletConnectSessionRequest"
    />
  )
}

export default SessionRequest
