import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import ClockIcon from 'src/icons/ui/ClockIcon'
import type { InFlightDescriptor } from 'src/lib/useTransactionInFlight/types'
import { noHeader } from 'src/navigator/Headers'
import { navigateClearingStack, navigateHome, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import type { RootState } from 'src/redux/reducers'
import { formatSendAmount } from 'src/send/SendTokenChoices'
import { isSendingSelector } from 'src/send/selectors'
import { getDynamicConfigParams } from 'src/statsig'
import { DynamicConfigs } from 'src/statsig/constants'
import { StatsigDynamicConfigs } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import useBackHandler from 'src/utils/useBackHandler'

type Props = NativeStackScreenProps<StackParamList, Screens.SendStatus>

type StatusView = 'sending' | 'failed' | 'stuck'

// The newest send flow started by this screen's send. The flow is removed on
// a PIN cancel, so its absence after having seen it means "aborted".
function sendFlowSince(state: RootState, since: number): InFlightDescriptor | undefined {
  let latest: InFlightDescriptor | undefined
  for (const flow of Object.values(state.transactionInFlight.byFlow)) {
    if (flow.flowKind !== 'send' || flow.startedAt < since) {
      continue
    }
    if (!latest || flow.startedAt > latest.startedAt) {
      latest = flow
    }
  }
  return latest
}

function failedBodyKey(flow: InFlightDescriptor | undefined) {
  switch (flow?.lastErrorClass?.kind) {
    case 'connectivity':
    case 'rpc-timeout':
      return 'sendFlow.failed.bodyOffline'
    case 'revert':
      return 'sendFlow.failed.bodyReverted'
    default:
      return 'sendFlow.failed.body'
  }
}

// "Enviando" (s2-15), "No pudimos enviar" (s2-17) and "Tu envio sigue en
// curso" (s2-18). Success is navigated to by the saga.
function SendStatus({ route, navigation }: Props) {
  const { t } = useTranslation()
  const { tokenId, amount, recipientName, startedAt } = route.params
  const tokenInfo = useTokenInfo(tokenId)
  const flow = useSelector((state) => sendFlowSince(state, startedAt))
  const isSending = useSelector(isSendingSelector)

  const seenFlow = useRef(false)
  if (flow) {
    seenFlow.current = true
  }

  const timeoutMs =
    getDynamicConfigParams(DynamicConfigs[StatsigDynamicConfigs.WALLET_NETWORK_TIMEOUT_SECONDS])
      .default * 1000
  const [now, setNow] = useState(Date.now())
  const pending = flow?.status === 'pending-confirmation'
  const flowStartedAt = flow?.startedAt
  useEffect(() => {
    if (!pending || flowStartedAt === undefined) {
      return
    }
    const remaining = flowStartedAt + timeoutMs - Date.now()
    if (remaining <= 0) {
      setNow(Date.now())
      return
    }
    const timer = setTimeout(() => setNow(Date.now()), remaining)
    return () => clearTimeout(timer)
  }, [pending, flowStartedAt, timeoutMs])

  const lateSuccess =
    flow?.status === 'succeeded'
      ? (flow.pollContext?.successParams as
          | StackParamList[Screens.TransactionSuccessScreen]
          | undefined)
      : undefined
  useEffect(() => {
    if (lateSuccess) {
      replace(Screens.TransactionSuccessScreen, lateSuccess)
    }
  }, [lateSuccess])

  const aborted = !flow && seenFlow.current
  // A broadcast send can only fail by revert; any other end state with a hash
  // is unknown, so it must never offer Reintentar.
  const broadcast = !!flow?.pollContext?.hash
  let view: StatusView = 'sending'
  if (flow?.status === 'failed' && (!broadcast || flow.lastErrorClass?.kind === 'revert')) {
    view = 'failed'
  } else if (!flow && !seenFlow.current && !isSending) {
    view = 'failed'
  } else if (flow?.status === 'failed' || flow?.pollContext?.receiptWaitFailed) {
    view = 'stuck'
  } else if (pending && flowStartedAt !== undefined && now - flowStartedAt >= timeoutMs) {
    view = 'stuck'
  }

  // PIN cancelled: back to the review with everything filled.
  useEffect(() => {
    if (aborted) {
      navigation.goBack()
    }
  }, [aborted])

  // While sending nothing may leave; once stuck, back goes home and never to
  // the review, so the same payment is not sent twice.
  useLayoutEffect(() => {
    navigation.setOptions({ gestureEnabled: view === 'failed' })
  }, [navigation, view])
  useBackHandler(() => {
    if (view === 'stuck') {
      navigateHome()
      return true
    }
    return view === 'sending'
  }, [view])

  const amountLabel = tokenInfo ? formatSendAmount(tokenInfo, new BigNumber(amount)) : ''
  const name = recipientName || null

  if (view === 'failed') {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={styles.content}>
          <StateCard
            variant="error"
            title={t('sendFlow.failed.title')}
            subtitle={t(failedBodyKey(flow))}
            testID="SendStatus/Failed"
          />
        </ScrollView>
        <StickyCtaBottom>
          <Button
            text={t('sendFlow.retry')}
            onPress={() => navigation.goBack()}
            size={BtnSizes.FULL}
            testID="SendStatus/Retry"
          />
          <Button
            text={t('cancel')}
            onPress={() => navigateHome()}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.secondary}
            testID="SendStatus/Cancel"
          />
        </StickyCtaBottom>
      </SafeAreaView>
    )
  }

  if (view === 'stuck') {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={styles.content}>
          <StateCard
            variant="info"
            icon={<ClockIcon color={Colors.primary} />}
            title={t('sendFlow.pending.title')}
            subtitle={t('sendFlow.pending.body', {
              amount: amountLabel,
              name: name ?? t('sendFlow.recipient.unnamed'),
            })}
            testID="SendStatus/Stuck"
          >
            <Text style={styles.warning}>{t('sendFlow.pending.dontResend')}</Text>
          </StateCard>
        </ScrollView>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={() => navigateHome()}
            size={BtnSizes.FULL}
            testID="SendStatus/Done"
          />
          <Button
            text={t('sendFlow.success.viewTx')}
            onPress={() =>
              navigateClearingStack(Screens.TabNavigator, { initialScreen: Screens.TabActivity })
            }
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.secondary}
            testID="SendStatus/ViewTx"
          />
        </StickyCtaBottom>
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <StateCard
          variant="loading"
          title={
            name
              ? t('sendFlow.status.sending', { amount: amountLabel, name })
              : t('sendFlow.status.sendingNoName', { amount: amountLabel })
          }
          subtitle={t('sendFlow.status.dontClose')}
          testID="SendStatus/Sending"
        />
      </ScrollView>
    </SafeAreaView>
  )
}

SendStatus.navigationOptions = noHeader

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: Spacing.Regular16,
  },
  warning: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    textAlign: 'center',
    marginTop: Spacing.Smallest8,
  },
  secondary: {
    marginTop: Spacing.Smallest8,
  },
})

export default SendStatus
