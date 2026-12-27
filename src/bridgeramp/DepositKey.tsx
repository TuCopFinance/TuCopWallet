import Clipboard from '@react-native-clipboard/clipboard'
import { useIsFocused } from '@react-navigation/native'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native'
import Toast from 'react-native-simple-toast'
import { Row } from 'src/bridgeramp/BridgeRampWithdraw'
import { DepositPause, useDepositPause } from 'src/bridgeramp/DepositPausedNotice'
import { ClientLimitsContext } from 'src/bridgeramp/limits'
import {
  DEPOSIT_PIN_CANCELLED,
  DEPOSIT_UNAVAILABLE_CODES,
  checkBridgeRampDeposit,
  startBridgeRampDeposit,
} from 'src/bridgeramp/saga'
import { bridgeRampDepositSelector } from 'src/bridgeramp/selectors'
import { depositReceiveChosen } from 'src/bridgeramp/slice'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import DataFieldWithCopy from 'src/components/DataFieldWithCopy'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StatusTimeline from 'src/components/StatusTimeline'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import { refreshAllBalances } from 'src/home/actions'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { vibrateInformative } from 'src/styles/hapticFeedback'
import { Spacing } from 'src/styles/styles'
import { clientLimitCopyForCode, useClientLimits } from 'src/tucopramp/clientLimits'
import { isIdentityRateLimited, useIdentityLimitLock } from 'src/tucopramp/identityLimit'
import { serviceErrorCopy } from 'src/tucopramp/serviceErrors'
import { navigateToURI } from 'src/utils/linking'
import { walletAddressSelector } from 'src/web3/selectors'
import type { TFunction } from 'i18next'
import { BRIDGE_BUY_STEPS, RampStep } from 'src/fiatExchanges/rampSteps'

const DEPOSIT_LOCKED_BY_ADMIN = 'deposit_locked_by_admin'
const SUPPORT_MAIL = 'mailto:support@tucop.org'

// How often the screen refreshes balances while waiting for the ramp's payout.
// It settles a Bre-B deposit in a few minutes; 15 s keeps the wait short
// without hammering the balance endpoint.
export const ARRIVAL_POLL_MS = 15_000

type Props = NativeStackScreenProps<StackParamList, Screens.DepositKey>

// Recargar con Rampa Externa, steps 2 and 3 of 3 (1 and 2 of 2 when the receive choice was
// skipped): the user's own Bre-B key to pay, then the wait. With Pesos the arrival is watched here (and on Inicio /
// Movimientos focus) and opens DepositArrived; nothing converts without the user's tap.
export default function DepositKey({ route, navigation }: Props) {
  const { receive, skippedChoice } = route.params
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
        skippedChoice={!!skippedChoice}
        onBack={() => navigation.goBack()}
      />
    </ClientLimitsContext.Provider>
  )
}

function DepositKeyBody({
  receive,
  waiting,
  setWaiting,
  walletAddress,
  skippedChoice,
  onBack,
}: {
  receive: 'pesos' | 'dollars'
  waiting: boolean
  setWaiting: (waiting: boolean) => void
  walletAddress: string | null
  skippedChoice: boolean
  onBack: () => void
}) {
  const { t, i18n } = useTranslation()
  const dispatch = useDispatch()
  const deposit = useSelector(bridgeRampDepositSelector)
  const pause = useDepositPause(deposit.account)
  const retryLocked = useIdentityLimitLock(deposit.status === 'failed' ? deposit.errorCode : null)
  const pesos = receive === 'pesos'
  const total = skippedChoice ? BRIDGE_BUY_STEPS - 1 : BRIDGE_BUY_STEPS
  const keyStep: RampStep = { step: total - 1, total }
  const waitStep: RampStep = { step: total, total }
  const serviceName = t('rampProviders.bridgeramp.name')

  if (deposit.status === 'failed' && deposit.errorCode === DEPOSIT_PIN_CANCELLED) {
    return (
      <StatusScreen
        variant="warning"
        title={t('bridgeramp.v5.key.pinTitle')}
        subtitle={t('bridgeramp.v5.key.pinBody')}
        testID="deposit-key-pin-cancelled"
        primary={{
          text: t('common.retry'),
          onPress: () => dispatch(startBridgeRampDeposit()),
          testID: 'deposit-key-pin-cancelled/Retry',
        }}
        secondary={{ text: t('goBack'), onPress: onBack, testID: 'deposit-key-pin-cancelled/Back' }}
      />
    )
  }

  if (deposit.status === 'failed') {
    // TuCOP turned the account off: only support turns it back on, so a retry
    // would get the same answer.
    const lockedByTucop = deposit.errorCode === DEPOSIT_LOCKED_BY_ADMIN
    const unavailable = !!deposit.errorCode && DEPOSIT_UNAVAILABLE_CODES.includes(deposit.errorCode)
    const limitCopy = lockedByTucop
      ? t('bridgeramp.v5.key.lockedByTucop')
      : unavailable
        ? t('bridgeramp.v5.key.unavailableBody')
        : (clientLimitCopyForCode(t, deposit.errorCode, 'deposit') ??
          serviceErrorCopy(t, deposit.errorCode))
    return (
      <Screen edges={['bottom']} padding={0}>
        <View style={styles.stateContent}>
          <StateCard
            variant={isIdentityRateLimited(deposit.errorCode) ? 'warning' : 'error'}
            title={
              unavailable
                ? t('bridgeramp.v5.key.unavailableTitle')
                : t('bridgeramp.v5.key.errorTitle')
            }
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
          {unavailable ? (
            <Button
              text={t('goBack')}
              onPress={onBack}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="deposit-key-error/Back"
            />
          ) : lockedByTucop ? (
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
              disabled={retryLocked}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              testID="deposit-key-error/Retry"
            />
          )}
          {!unavailable && (
            <Button
              text={t('cancel')}
              onPress={onBack}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              style={styles.secondary}
              testID="deposit-key-error/Cancel"
            />
          )}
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
  if (wrongWallet) {
    return (
      <StatusScreen
        variant="error"
        title={t('bridgeramp.v5.key.wrongWalletTitle')}
        subtitle={t('bridgeramp.deposit.wrongWallet')}
        testID="deposit-key-wrong-wallet"
        primary={{
          text: t('contactSupport'),
          onPress: () => navigateToURI(SUPPORT_MAIL),
          testID: 'deposit-key-wrong-wallet/Support',
        }}
        secondary={{
          text: t('rampCommon.backHome'),
          onPress: () => navigateHome(),
          testID: 'deposit-key-wrong-wallet/Home',
        }}
      />
    )
  }
  if (pause.paused) {
    return (
      <StatusScreen
        variant="warning"
        title={t('bridgeramp.v5.key.pausedTitle')}
        subtitle={pausedCopy(t, pause)}
        testID="deposit-key-paused"
        primary={{
          text: t('rampCommon.limits.viewLevel'),
          onPress: () => navigate(Screens.RampLevelScreen),
          testID: 'deposit-key-paused/Level',
        }}
        secondary={{
          text: t('rampCommon.backHome'),
          onPress: () => navigateHome(),
          testID: 'deposit-key-paused/Home',
        }}
      />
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
      <Screen edges={['bottom']} padding={0}>
        <ScrollView style={styles.scroll}>
          <View style={styles.content} testID="deposit-key-waiting">
            <RampStepBadge action="buy" label={serviceName} step={waitStep} />
            <Text style={styles.title}>{t('bridgeramp.v5.waiting.title')}</Text>
            <Text style={styles.leaveHint}>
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
            <Text style={styles.info}>{t('bridgeramp.v5.key.onlyYours')}</Text>
            <TextButton
              onPress={() => setWaiting(false)}
              style={styles.link}
              containerStyle={styles.linkContainer}
              testID="deposit-key-view-key"
            >
              {t('bridgeramp.v5.waiting.viewKey')}
            </TextButton>
          </View>
        </ScrollView>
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
    <Screen edges={['bottom']} padding={0}>
      <ScrollView style={styles.scroll}>
        <View style={styles.content} testID="deposit-key-instructions">
          <RampStepBadge action="buy" label={serviceName} step={keyStep} />
          <Text style={styles.title}>{t('bridgeramp.v5.key.title')}</Text>
          <Text style={styles.subtitle}>
            {pesos ? t('bridgeramp.v5.key.subtitlePesos') : t('bridgeramp.v5.key.subtitleDollars')}
          </Text>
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
            value={t('usdcRamp.percent', { value: percentLabel(feeBps, i18n.language) })}
          />
        </View>
      </ScrollView>
      <StickyCtaBottom>
        {/* A deadline: always in sight, right above the button. The service sends no expiry
            for the key, so the window is the fixed one it documents. */}
        <Text style={styles.deadline} testID="deposit-key-window">
          {t('bridgeramp.v5.key.window')}
        </Text>
        <Button
          text={t('rampCommon.iTransferred')}
          onPress={() => setWaiting(true)}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="deposit-key-transferred"
        />
      </StickyCtaBottom>
    </Screen>
  )
}

// Basis points as a percent with the locale's decimal mark: 150 -> "1,5" in Spanish.
function percentLabel(bps: BigNumber.Value, language: string | undefined): string {
  const value = new BigNumber(bps).div(100).toFixed()
  return language?.startsWith('es') ? value.replace('.', ',') : value
}

function pausedCopy(t: TFunction, pause: DepositPause): string {
  return pause.until
    ? t('bridgeramp.deposit.pausedUntil', { time: pause.until })
    : t('bridgeramp.deposit.paused')
}

interface StatusAction {
  text: string
  onPress: () => void
  testID: string
}

// A state the user cannot move past from here: what happened and where to go.
function StatusScreen({
  variant,
  title,
  subtitle,
  testID,
  primary,
  secondary,
}: {
  variant: 'error' | 'warning'
  title: string
  subtitle: string
  testID: string
  primary: StatusAction
  secondary: StatusAction
}) {
  return (
    <Screen edges={['bottom']} padding={0}>
      <View style={styles.stateContent}>
        <StateCard variant={variant} title={title} subtitle={subtitle} testID={testID} />
      </View>
      <StickyCtaBottom>
        <Button
          text={primary.text}
          onPress={primary.onPress}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID={primary.testID}
        />
        <Button
          text={secondary.text}
          onPress={secondary.onPress}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.secondary}
          testID={secondary.testID}
        />
      </StickyCtaBottom>
    </Screen>
  )
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { flexGrow: 1, padding: Spacing.Regular16, gap: Spacing.Small12 },
  stateContent: { flex: 1, justifyContent: 'center', padding: Spacing.Regular16 },
  title: { ...typeScale.titleMedium, color: Colors.black },
  subtitle: { ...typeScale.bodyMedium, color: Colors.gray4, marginBottom: Spacing.Smallest8 },
  leaveHint: { ...typeScale.bodyXSmall, color: Colors.gray4, marginBottom: Spacing.Small12 },
  deadline: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
    textAlign: 'center',
    marginBottom: Spacing.Smallest8,
  },
  info: { ...typeScale.bodyXSmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  secondary: { marginTop: Spacing.Small12 },
  link: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  linkContainer: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
})
