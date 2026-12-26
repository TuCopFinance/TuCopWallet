import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CustomHeader from 'src/components/header/CustomHeader'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { customTabHeader, noHeader } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import BalancesLoading from 'src/send/BalancesLoading'
import { SendOtherTokens, SendTokenGroups, trackSendTokenSelected } from 'src/send/SendTokenChoices'
import { getSendTokenOptions } from 'src/send/sendTokenOptions'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { COPmFirstTokensListSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { getSupportedNetworkIdsForTokenBalances } from 'src/tokens/utils'

type Props = NativeStackScreenProps<StackParamList, Screens.SendSelectToken>

// "Que quieres enviar?" (s2-26) with the other currencies sheet (s2-56).
export default function SendSelectToken({ route, navigation }: Props) {
  const { t } = useTranslation()
  const params = route.params
  const supportedNetworkIds = getSupportedNetworkIdsForTokenBalances()
  const tokens = useSelector((state) => COPmFirstTokensListSelector(state, supportedNetworkIds))
  const options = useMemo(() => getSendTokenOptions(tokens), [tokens])
  const sheetRef = useRef<BottomSheetModalRefType>(null)
  const [dollarsOnly, setDollarsOnly] = useState(false)
  // No balances stored yet means the first load is still running.
  const balancesLoaded = useSelector((state) => Object.keys(state.tokens.tokenBalances).length > 0)
  // Decided once, on the first render with balances: a later refresh must not
  // pull the user out of a list they are already looking at.
  const [decision, setDecision] = useState<'skip' | 'show' | null>(null)
  const current =
    decision ?? (balancesLoaded ? (options.withBalance.length === 1 ? 'skip' : 'show') : null)

  const goToAmount = (token: TokenBalance, replace = false) => {
    const next = { ...params, defaultTokenIdOverride: token.tokenId }
    if (replace) {
      navigation.replace(Screens.SendEnterAmount, next)
    } else {
      navigate(Screens.SendEnterAmount, { ...next, tokenStepShown: true })
    }
  }

  useEffect(() => {
    if (decision !== null || current === null) {
      return
    }
    setDecision(current)
    // Nothing to choose with one sendable token: go straight to the amount.
    if (current === 'skip') {
      goToAmount(options.withBalance[0], true)
    }
  }, [current])

  if (current === 'skip') {
    return null
  }

  const header = (withStep: boolean) => (
    <>
      <CustomHeader
        style={{ paddingHorizontal: variables.contentPadding }}
        left={customTabHeader.headerLeft()}
        title={t('sendSelectRecipient.header')}
      />
      {withStep && (
        <View style={styles.stepProgress}>
          <StepProgress step={2} totalSteps={4} />
        </View>
      )}
    </>
  )

  if (current === null) {
    return (
      <SafeAreaView style={styles.body} edges={['top', 'bottom']}>
        {header(true)}
        <BalancesLoading testID="SendSelectToken/Loading" />
      </SafeAreaView>
    )
  }

  if (options.withBalance.length === 0) {
    return (
      <SafeAreaView style={styles.body} edges={['top', 'bottom']}>
        {header(false)}
        <ScrollView contentContainerStyle={styles.content}>
          <StateCard
            variant="info"
            title={t('sendFlow.empty.title')}
            subtitle={t('sendFlow.empty.body')}
            testID="SendSelectToken/Empty"
          />
        </ScrollView>
        <StickyCtaBottom>
          <View style={styles.emptyButtons}>
            <Button
              text={t('tabHome.addCOPm')}
              onPress={navigateToDeposit}
              size={BtnSizes.FULL}
              testID="SendSelectToken/Deposit"
            />
            <Button
              text={t('homeActions.receive')}
              onPress={() => navigate(Screens.QRNavigator, { screen: Screens.QRCode })}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID="SendSelectToken/Receive"
            />
          </View>
        </StickyCtaBottom>
      </SafeAreaView>
    )
  }

  const onSelect = (token: TokenBalance, index: number) => {
    trackSendTokenSelected(token, index)
    sheetRef.current?.close()
    goToAmount(token)
  }

  const onPressDollars = () => {
    if (options.dollars.length === 1) {
      onSelect(options.dollars[0], 1)
    } else {
      setDollarsOnly(true)
      sheetRef.current?.snapToIndex(0)
    }
  }

  const name = params.recipient.name || t('sendFlow.recipient.unnamed')

  return (
    <SafeAreaView style={styles.body} edges={['top', 'bottom']}>
      {header(true)}
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{t('sendFlow.token.title')}</Text>
        <Text style={styles.subtitle}>{t('sendFlow.token.for', { name })}</Text>
        <SendTokenGroups
          options={options}
          onSelect={onSelect}
          onPressDollars={onPressDollars}
          onPressMore={() => {
            setDollarsOnly(false)
            sheetRef.current?.snapToIndex(0)
          }}
        />
      </ScrollView>
      <BottomSheet
        forwardedRef={sheetRef}
        title={t('sendFlow.token.sheetTitle')}
        testId="SendSelectToken/OtherSheet"
      >
        <SendOtherTokens
          options={options}
          onSelect={onSelect}
          onNavigateAway={() => sheetRef.current?.close()}
          dollarsOnly={dollarsOnly}
        />
      </BottomSheet>
    </SafeAreaView>
  )
}

SendSelectToken.navigationOptions = noHeader

const styles = StyleSheet.create({
  stepProgress: {
    paddingHorizontal: Spacing.Regular16,
  },
  body: {
    flex: 1,
  },
  content: {
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  emptyButtons: {
    gap: Spacing.Smallest8,
  },
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    marginBottom: Spacing.Regular16,
  },
})
