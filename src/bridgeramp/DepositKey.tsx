import Clipboard from '@react-native-clipboard/clipboard'
import { useIsFocused } from '@react-navigation/native'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import Toast from 'react-native-simple-toast'
import { Row } from 'src/bridgeramp/BridgeRampWithdraw'
import DepositPausedNotice, { useDepositPause } from 'src/bridgeramp/DepositPausedNotice'
import { ClientLimitsContext } from 'src/bridgeramp/limits'
import { checkBridgeRampDeposit, startBridgeRampDeposit } from 'src/bridgeramp/saga'
import { bridgeRampDepositSelector } from 'src/bridgeramp/selectors'
import { depositReceiveChosen } from 'src/bridgeramp/slice'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import DataFieldWithCopy from 'src/components/DataFieldWithCopy'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StatusTimeline from 'src/components/StatusTimeline'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import { refreshAllBalances } from 'src/home/actions'
import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { vibrateInformative } from 'src/styles/hapticFeedback'
import { Spacing } from 'src/styles/styles'
import { clientLimitCopyForCode, useClientLimits } from 'src/tucopramp/clientLimits'
import { serviceErrorCopy } from 'src/tucopramp/serviceErrors'
import { navigateToURI } from 'src/utils/linking'
import { walletAddressSelector } from 'src/web3/selectors'

const DEPOSIT_LOCKED_BY_ADMIN = 'deposit_locked_by_admin'
const SUPPORT_MAIL = 'mailto:support@tucop.org'

// How often the screen refreshes balances while waiting for the ramp's payout.
// It settles a Bre-B deposit in a few minutes; 15 s keeps the wait short
// without hammering the balance endpoint.
export const ARRIVAL_POLL_MS = 15_000

type Props = NativeStackScreenProps<StackParamList, Screens.DepositKey>

// Recargar con TuCOP Ramp, step 2 of 2 (redesign v5 s3-15, s3-15b, s3-16): the user's own
// Bre-B key to pay, then the wait. With Pesos the arrival is watched here (and on Inicio /
// Movimientos focus) and opens DepositArrived; nothing converts without the user's tap.
export default function DepositKey({ route, navigation }: Props) {
  const { receive } = route.params
  const dispatch = useDispatch()
  const focused = useIsFocused()
  const deposit = useSelector(bridgeRampDepositSelector)
  const walletAddress = useSelector(walletAddressSelector)
  const clientLimits = useClientLimits('direct')
  const [waiting, setWaiting] = useState(false)

  // The account is created once per wallet; ask for it (withPin) when it is not on hand.
  // The choice is stored with the deposit: dollars that arrive for a Dolares choice are
  // recorded as done, with nothing to convert.
  useEffect(() => {
    dispatch(depositReceiveChosen({ receive }))
    if (deposit.status === 'idle' || deposit.status === 'failed') {
      dispatch(startBridgeRampDeposit())
    }
  }, [])

  // While this screen is on top, keep balances fresh and look for the payout.
  useEffect(() => {
    if (!focused || deposit.status !== 'ready') return
    dispatch(checkBridgeRampDeposit())
    const timer = setInterval(() => {
      dispatch(refreshAllBalances())
      dispatch(checkBridgeRampDeposit())
    }, ARRIVAL_POLL_MS)
    return () => clearInterval(timer)
  }, [focused, deposit.status])

  useEffect(() => {
    if (focused && (deposit.pending || deposit.done)) {
      navigation.replace(Screens.DepositArrived)
    }
  }, [focused, !!deposit.pending, !!deposit.done])

  return (
    <ClientLimitsContext.Provider value={clientLimits}>
      <DepositKeyBody
        receive={receive}
        waiting={waiting}
        setWaiting={setWaiting}
        walletAddress={walletAddress}
        onCancel={() => navigation.navigate(Screens.SelectRampProvider, { direction: 'onramp' })}
      />
    </ClientLimitsContext.Provider>
  )
}

function DepositKeyBody({
  receive,
  waiting,
  setWaiting,
  walletAddress,
  onCancel,
}: {
  receive: 'pesos' | 'dollars'
  waiting: boolean
  setWaiting: (waiting: boolean) => void
  walletAddress: string | null
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const deposit = useSelector(bridgeRampDepositSelector)
  const pause = useDepositPause(deposit.account)
  const pesos = receive === 'pesos'

  if (deposit.status === 'failed') {
    // TuCOP turned the account off: only support turns it back on, so a retry
    // would get the same answer.
    const lockedByTucop = deposit.errorCode === DEPOSIT_LOCKED_BY_ADMIN
    const limitCopy = lockedByTucop
      ? t('bridgeramp.v5.key.lockedByTucop')
      : (clientLimitCopyForCode(t, deposit.errorCode, 'deposit') ??
        serviceErrorCopy(t, deposit.errorCode))
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.stateContent}>
          <StateCard
            variant="error"
            title={t('bridgeramp.v5.key.errorTitle')}
            subtitle={limitCopy ?? t('rampCommon.moneyNotMoved')}
            testID="deposit-key-error"
          />
          {!!deposit.errorRequestId && (
            <DataFieldWithCopy
              label={t('bridgeramp.v5.supportCodeLabel')}
              value={deposit.errorRequestId}
              copySuccessMessage={t('bridgeramp.v5.supportCodeCopied')}
              testID="deposit-key-error-code"
            />
          )}
        </View>
        <StickyCtaBottom>
          {lockedByTucop ? (
            <Button
              text={t('contactSupport')}
              onPress={() => navigateToURI(SUPPORT_MAIL)}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="deposit-key-error/Support"
            />
          ) : (
            <Button
              text={t('common.retry')}
              onPress={() => dispatch(startBridgeRampDeposit())}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="deposit-key-error/Retry"
            />
          )}
          <Button
            text={t('cancel')}
            onPress={onCancel}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.secondary}
            testID="deposit-key-error/Cancel"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  if (deposit.status !== 'ready' || !deposit.account) {
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.stateContent}>
          <ActivityIndicator size="large" color={Colors.primary} testID="deposit-key-loading" />
        </View>
      </Screen>
    )
  }

  const { deposit_instructions: instructions, destination, fee_bps: feeBps } = deposit.account
  // The account pays a fixed wallet. Never show a key that would send the money
  // somewhere other than this wallet.
  const wrongWallet =
    !walletAddress || destination.address.toLowerCase() !== walletAddress.toLowerCase()
  if (wrongWallet || pause.paused) {
    return (
      <Screen edges={['bottom']} padding="Thick24">
        <View style={styles.content}>
          {wrongWallet ? (
            <InLineNotification
              variant={NotificationVariant.Error}
              description={t('bridgeramp.deposit.wrongWallet')}
              testID="deposit-key-wrong-wallet"
            />
          ) : (
            <DepositPausedNotice pause={pause} testID="deposit-key-paused" />
          )}
        </View>
      </Screen>
    )
  }

  const key = instructions.bre_b_key
  const copyKey = () => {
    Clipboard.setString(key)
    vibrateInformative()
    Toast.showWithGravity(t('bridgeramp.deposit.keyCopied'), Toast.SHORT, Toast.BOTTOM)
  }

  if (waiting) {
    return (
      <Screen edges={['bottom']} padding={0} scroll>
        <View style={styles.content} testID="deposit-key-waiting">
          <Text style={styles.header}>{t('bridgeramp.v5.waiting.header')}</Text>
          <Text style={styles.title}>{t('bridgeramp.v5.waiting.title')}</Text>
          <Text style={styles.subtitle}>
            {pesos ? t('bridgeramp.v5.waiting.body') : t('bridgeramp.v5.waiting.bodyDollars')}
          </Text>
          <StatusTimeline
            testID="deposit-key-timeline"
            steps={
              pesos
                ? [
                    {
                      title: t('bridgeramp.v5.waiting.title'),
                      subtitle: t('bridgeramp.v5.waiting.toKey', { key }),
                      state: 'current',
                    },
                    {
                      title: t('bridgeramp.v5.waiting.tapReceive'),
                      subtitle: t('bridgeramp.v5.waiting.atRate'),
                      state: 'pending',
                    },
                    { title: t('bridgeramp.v5.waiting.inWallet'), state: 'pending' },
                  ]
                : [
                    {
                      title: t('bridgeramp.v5.waiting.title'),
                      subtitle: t('bridgeramp.v5.waiting.toKey', { key }),
                      state: 'current',
                    },
                    { title: t('bridgeramp.v5.waiting.inDollars'), state: 'pending' },
                  ]
            }
          />
          <TextButton
            onPress={() => setWaiting(false)}
            style={styles.link}
            containerStyle={styles.linkContainer}
            testID="deposit-key-view-key"
          >
            {t('bridgeramp.v5.waiting.viewKey')}
          </TextButton>
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={() => navigateHome()}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="deposit-key-waiting/Done"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  return (
    <Screen edges={['bottom']} padding={0} scroll>
      <View style={styles.content} testID="deposit-key-instructions">
        <RampStepBadge action="buy" step={{ step: 2, total: 2 }} />
        <Text style={styles.title}>{t('bridgeramp.v5.key.title')}</Text>
        <Text style={styles.subtitle}>{t('bridgeramp.v5.key.subtitle')}</Text>
        <View
          accessible
          accessibilityLabel={`${t('bridgeramp.v5.key.a11yLabel')} ${key}`}
          accessibilityHint={t('usdcRamp.copy')}
          accessibilityActions={[{ name: 'activate' }]}
          onAccessibilityAction={copyKey}
        >
          <DataFieldWithCopy
            label={t('bridgeramp.v5.key.label')}
            value={key}
            copySuccessMessage={t('bridgeramp.deposit.keyCopied')}
            testID="deposit-key-key"
          />
        </View>
        {!!instructions.account_holder_name && (
          <Row label={t('bridgeramp.deposit.holder')} value={instructions.account_holder_name} />
        )}
        {!!instructions.bank_name && (
          <Row label={t('bridgeramp.deposit.bank')} value={instructions.bank_name} />
        )}
        <Row
          label={t('rampCommon.fee')}
          value={t('usdcRamp.percent', { value: new BigNumber(feeBps).div(100).toFixed() })}
        />
        <Row
          label={t('bridgeramp.v5.key.receiveIn')}
          value={pesos ? t('assets.pesos') : t('assets.dollars')}
        />
        <Text style={styles.info}>{t('bridgeramp.v5.key.onlyYours')}</Text>
      </View>
      <StickyCtaBottom>
        <Button
          text={t('usdcRamp.copy')}
          onPress={copyKey}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="deposit-key-copy"
        />
        <Button
          text={t('rampCommon.iTransferred')}
          onPress={() => setWaiting(true)}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.secondary}
          testID="deposit-key-transferred"
        />
      </StickyCtaBottom>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: Spacing.Thick24, gap: Spacing.Small12 },
  stateContent: { flex: 1, justifyContent: 'center', padding: Spacing.Thick24 },
  header: { ...typeScale.labelSemiBoldMedium, color: Colors.gray4 },
  title: { ...typeScale.titleMedium, color: Colors.black },
  subtitle: { ...typeScale.bodyMedium, color: Colors.gray4, marginBottom: Spacing.Smallest8 },
  info: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  secondary: { marginTop: Spacing.Small12 },
  link: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  linkContainer: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
})
