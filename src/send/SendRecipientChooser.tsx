import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SendEvents } from 'src/analytics/Events'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import SelectRecipientButton from 'src/components/SelectRecipientButton'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { formatValueToDisplay } from 'src/components/TokenDisplay'
import CustomHeader from 'src/components/header/CustomHeader'
import { navigateToDeposit, navigateToWithdraw } from 'src/fiatExchanges/rampEntry'
import i18n from 'src/i18n'
import Paste from 'src/icons/actions/Paste'
import QRCode from 'src/icons/features/QRCode'
import Withdraw from 'src/icons/quick-actions/Withdraw'
import { getLocalCurrencySymbol } from 'src/localCurrency/selectors'
import { customTabHeader } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { RecipientType } from 'src/recipients/recipient'
import { useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import RecipientRow from 'src/send/RecipientRow'
import SaveRecipientNameSheet from 'src/send/SaveRecipientNameSheet'
import SavedRecipientOptionsSheet from 'src/send/SavedRecipientOptionsSheet'
import { useSendRecipients } from 'src/send/hooks'
import { LastSentInfo, SavedRecipient } from 'src/send/reducers'
import { lastSentByAddressSelector, savedRecipientsSelector } from 'src/send/selectors'
import { navigateToSendAmountStep } from 'src/send/sendFlowNavigation'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { useTokenToLocalAmount } from 'src/tokens/hooks'
import { tokensWithTokenBalanceSelector } from 'src/tokens/selectors'
import { getSupportedNetworkIdsForSend } from 'src/tokens/utils'
import { formatShortDayMonth } from 'src/utils/time'

type Props = NativeStackScreenProps<StackParamList, Screens.SendSelectRecipient>

const SEND_STEPS = 4

function useLastSentLine(info: LastSentInfo | undefined) {
  const { t } = useTranslation()
  const symbol = useSelector(getLocalCurrencySymbol)
  const local = useTokenToLocalAmount(new BigNumber(info?.amount ?? 0), info?.tokenId)
  if (!info || !local || !symbol) {
    return null
  }
  return t('sendFlow.recipient.lastSent', {
    amount: `${symbol}${formatValueToDisplay(local)}`,
    date: formatShortDayMonth(info.timestamp, i18n),
  })
}

function KnownRecipientRow({
  title,
  address,
  lastSent,
  onPress,
  onLongPress,
  testID,
}: {
  title: string
  address: string
  lastSent: LastSentInfo | undefined
  onPress: () => void
  onLongPress?: () => void
  testID: string
}) {
  const detail = useLastSentLine(lastSent)
  return (
    <RecipientRow
      title={title}
      address={address}
      detail={detail}
      onPress={onPress}
      onLongPress={onLongPress}
      testID={testID}
    />
  )
}

// "Enviar 1 de 4: a quien" (redesign v5 s2-01, s2-02, s2-23, s2-32). Address
// sends only: no phone, contacts or name search.
export default function SendRecipientChooser({ route }: Props) {
  const { t } = useTranslation()
  const forceTokenId = route.params?.forceTokenId
  const defaultTokenIdOverride = route.params?.defaultTokenIdOverride

  const saved = useSelector(savedRecipientsSelector)
  const lastSentByAddress = useSelector(lastSentByAddressSelector)
  const { recentRecipients } = useSendRecipients()
  const networkIds = getSupportedNetworkIdsForSend()
  const tokensWithBalance = useSelector((state) =>
    tokensWithTokenBalanceSelector(state, networkIds)
  )
  // No balances stored yet means the first load is still running: show the
  // list meanwhile instead of the empty state.
  const balancesLoaded = useSelector((state) => Object.keys(state.tokens.tokenBalances).length > 0)
  const payEnabled = getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)

  const optionsSheetRef = useRef<BottomSheetModalRefType>(null)
  const renameSheetRef = useRef<BottomSheetModalRefType>(null)
  const [optionsFor, setOptionsFor] = useState<SavedRecipient | null>(null)
  const [renaming, setRenaming] = useState<SavedRecipient | null>(null)

  const sortedSaved = useMemo(
    () => [...saved].sort((a, b) => a.name.localeCompare(b.name)),
    [saved]
  )
  const recents = useMemo(() => {
    const savedAddresses = new Set(saved.map((item) => item.address))
    // Older recents can hold the same address in another letter case.
    const seen = new Set<string>()
    return recentRecipients.filter((recent) => {
      if (recent.recipientType !== RecipientType.Address || !recent.address) {
        return false
      }
      const address = recent.address.toLowerCase()
      if (savedAddresses.has(address) || seen.has(address)) {
        return false
      }
      seen.add(address)
      return true
    })
  }, [recentRecipients, saved])

  const goNext = (address: string, name?: string) =>
    navigateToSendAmountStep({
      address,
      name,
      isFromScan: false,
      forceTokenId,
      defaultTokenIdOverride,
    })

  const header = (withStep: boolean) => (
    <>
      <CustomHeader
        style={{ paddingHorizontal: variables.contentPadding }}
        left={customTabHeader.headerLeft()}
        title={t('sendSelectRecipient.header')}
      />
      {withStep && (
        <View style={styles.stepProgress}>
          <StepProgress step={1} totalSteps={SEND_STEPS} />
        </View>
      )}
    </>
  )

  if (balancesLoaded && tokensWithBalance.length === 0) {
    return (
      <SafeAreaView style={styles.body} edges={['top', 'bottom']}>
        {header(false)}
        <ScrollView contentContainerStyle={styles.emptyContent}>
          <StateCard
            variant="info"
            title={t('sendFlow.empty.title')}
            subtitle={t('sendFlow.empty.body')}
            testID="SendRecipientChooser/Empty"
          />
        </ScrollView>
        <StickyCtaBottom>
          <View style={styles.emptyButtons}>
            <Button
              text={t('tabHome.addCOPm')}
              onPress={navigateToDeposit}
              size={BtnSizes.FULL}
              testID="SendRecipientChooser/Deposit"
            />
            <Button
              text={t('homeActions.receive')}
              onPress={() => navigate(Screens.QRNavigator, { screen: Screens.QRCode })}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID="SendRecipientChooser/Receive"
            />
          </View>
        </StickyCtaBottom>
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.body} edges={['top', 'bottom']}>
      {header(true)}
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{t('sendFlow.recipient.title')}</Text>
        <SelectRecipientButton
          testID="SendRecipientChooser/Paste"
          title={t('sendFlow.recipient.paste.title')}
          subtitle={t('sendFlow.recipient.paste.subtitle')}
          icon={<Paste color={Colors.primary} />}
          onPress={() => {
            AppAnalytics.track(SendEvents.send_select_recipient_paste_press)
            navigate(Screens.SendEnterAddress, { forceTokenId, defaultTokenIdOverride })
          }}
        />
        <SelectRecipientButton
          testID="SendRecipientChooser/Scan"
          title={t('scanQRCode')}
          subtitle={t('sendFlow.recipient.scan.subtitle')}
          icon={<QRCode color={Colors.primary} />}
          onPress={() => {
            AppAnalytics.track(SendEvents.send_select_recipient_scan_qr)
            navigate(Screens.QRNavigator, {
              screen: Screens.QRScanner,
              params: { defaultTokenIdOverride },
            })
          }}
        />
        {payEnabled && (
          <SelectRecipientButton
            testID="SendRecipientChooser/Pay"
            title={t('sendFlow.recipient.pay.title')}
            subtitle={t('sendFlow.recipient.pay.subtitle')}
            icon={<Withdraw color={Colors.primary} />}
            onPress={() => {
              AppAnalytics.track(SendEvents.send_select_recipient_pay_press)
              navigate(Screens.BridgeRampPay)
            }}
          />
        )}
        <Text style={styles.bankHint} testID="SendRecipientChooser/BankHint">
          {t('sendFlow.recipient.bankHint')}{' '}
          <Text
            style={styles.bankHintLink}
            onPress={() => navigateToWithdraw()}
            accessibilityRole="link"
            testID="SendRecipientChooser/BankHint/Withdraw"
          >
            {t('sendFlow.recipient.bankHintLink')}
          </Text>
        </Text>
        {sortedSaved.length > 0 && (
          <>
            <Text style={styles.section}>{t('sendFlow.recipient.saved')}</Text>
            {sortedSaved.map((item) => (
              <KnownRecipientRow
                key={item.address}
                title={item.name}
                address={item.address}
                lastSent={lastSentByAddress[item.address]}
                testID={`SendRecipientChooser/Saved/${item.address}`}
                onPress={() => {
                  AppAnalytics.track(SendEvents.send_select_recipient_saved_press)
                  goNext(item.address, item.name)
                }}
                onLongPress={() => {
                  setOptionsFor(item)
                  optionsSheetRef.current?.snapToIndex(0)
                }}
              />
            ))}
          </>
        )}
        {recents.length > 0 && (
          <>
            <Text style={styles.section}>{t('sendSelectRecipient.recents')}</Text>
            {recents.map((recent) => {
              const address = recent.address!.toLowerCase()
              return (
                <KnownRecipientRow
                  key={address}
                  title={t('sendFlow.recipient.unnamed')}
                  address={address}
                  lastSent={lastSentByAddress[address]}
                  testID={`SendRecipientChooser/Recent/${address}`}
                  onPress={() => {
                    AppAnalytics.track(SendEvents.send_select_recipient_recent_press, {
                      recipientType: recent.recipientType,
                    })
                    goNext(address)
                  }}
                />
              )
            })}
          </>
        )}
      </ScrollView>
      <SavedRecipientOptionsSheet
        forwardedRef={optionsSheetRef}
        saved={optionsFor}
        onRename={(item) => {
          setRenaming(item)
          renameSheetRef.current?.snapToIndex(0)
        }}
      />
      <SaveRecipientNameSheet
        forwardedRef={renameSheetRef}
        address={renaming?.address ?? ''}
        initialName={renaming?.name}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  stepProgress: {
    paddingHorizontal: Spacing.Regular16,
  },
  body: {
    flex: 1,
  },
  content: {
    paddingBottom: Spacing.Thick24,
  },
  emptyContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: Spacing.Regular16,
  },
  bankHint: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Smallest8,
  },
  bankHintLink: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  emptyButtons: {
    gap: Spacing.Smallest8,
  },
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Smallest8,
  },
  section: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.gray4,
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Thick24,
    paddingBottom: Spacing.Smallest8,
  },
})
