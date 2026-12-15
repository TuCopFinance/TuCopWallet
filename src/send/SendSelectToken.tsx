import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import StepLabel from 'src/components/StepLabel'
import CustomHeader from 'src/components/header/CustomHeader'
import { customTabHeader, noHeader } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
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
  // Nothing to choose with one sendable token (or none): go to the amount.
  const skip = options.withBalance.length <= 1

  const goToAmount = (token: TokenBalance | undefined, replace = false) => {
    const next = { ...params, defaultTokenIdOverride: token?.tokenId }
    if (replace) {
      navigation.replace(Screens.SendEnterAmount, next)
    } else {
      navigate(Screens.SendEnterAmount, next)
    }
  }

  useEffect(() => {
    if (skip) {
      goToAmount(options.withBalance[0], true)
    }
  }, [])

  if (skip) {
    return null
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
      sheetRef.current?.snapToIndex(0)
    }
  }

  const name = params.recipient.name || t('sendFlow.recipient.unnamed')

  return (
    <SafeAreaView style={styles.body} edges={['top', 'bottom']}>
      <CustomHeader
        style={{ paddingHorizontal: variables.contentPadding }}
        left={customTabHeader.headerLeft()}
        title={t('sendSelectRecipient.header')}
      />
      <StepLabel step={2} total={4} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{t('sendFlow.token.title')}</Text>
        <Text style={styles.subtitle}>{t('sendFlow.token.for', { name })}</Text>
        <SendTokenGroups
          options={options}
          onSelect={onSelect}
          onPressDollars={onPressDollars}
          onPressMore={() => sheetRef.current?.snapToIndex(0)}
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
        />
      </BottomSheet>
    </SafeAreaView>
  )
}

SendSelectToken.navigationOptions = noHeader

const styles = StyleSheet.create({
  body: {
    flex: 1,
  },
  content: {
    padding: Spacing.Regular16,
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
