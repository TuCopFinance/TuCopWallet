import Clipboard from '@react-native-clipboard/clipboard'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import BackButton from 'src/components/BackButton'
import CustomHeader from 'src/components/header/CustomHeader'
import FullAddress from 'src/components/FullAddress'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import Touchable from 'src/components/Touchable'
import { showToast } from 'src/components/showToast'
import { noHeader } from 'src/navigator/Headers'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { vibrateInformative } from 'src/styles/hapticFeedback'
import { Spacing } from 'src/styles/styles'
import { tokensByIdSelector } from 'src/tokens/selectors'
import { getSupportedNetworkIdsForTokenBalances } from 'src/tokens/utils'
import { getAddress, isAddress } from 'viem'
import networkConfig from 'src/web3/networkConfig'

type Props = NativeStackScreenProps<StackParamList, Screens.ReceiveTokens>

type Kind = 'pesos' | 'dollars' | 'gold'

// App order. Addresses come from the token ids, never typed here.
function receivableTokens(): { tokenId: string; kind: Kind }[] {
  return [
    { tokenId: networkConfig.copmTokenId, kind: 'pesos' },
    { tokenId: networkConfig.usdcTokenId, kind: 'dollars' },
    { tokenId: networkConfig.usdtTokenId, kind: 'dollars' },
    { tokenId: networkConfig.usdmTokenId, kind: 'dollars' },
    { tokenId: networkConfig.xaut0TokenId, kind: 'gold' },
  ]
}

export function contractFromTokenId(tokenId: string): string | null {
  const raw = tokenId.split(':').at(-1) ?? ''
  return isAddress(raw, { strict: false }) ? getAddress(raw) : null
}

// "Que monedas puedes recibir" (s2-55).
export default function ReceiveTokens(_props: Props) {
  const { t } = useTranslation()
  const tokensById = useSelector((state) =>
    tokensByIdSelector(state, getSupportedNetworkIdsForTokenBalances())
  )

  const onCopy = (contract: string) => {
    Clipboard.setString(contract)
    showToast({ message: t('receiveFlow.tokens.copied') })
    vibrateInformative()
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <CustomHeader
        style={styles.header}
        left={<BackButton testID="ReceiveTokens/Back" />}
        title={t('homeActions.receive')}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{t('receiveFlow.tokens.title')}</Text>
        <Text style={styles.body}>{t('receiveFlow.tokens.body')}</Text>
        {receivableTokens().map(({ tokenId, kind }) => {
          const token = tokensById[tokenId]
          const contract = contractFromTokenId(tokenId)
          if (!contract) {
            return null
          }
          const symbol = token?.symbol ?? ''
          return (
            <Touchable
              key={tokenId}
              onPress={() => onCopy(contract)}
              style={styles.row}
              accessibilityRole="button"
              accessibilityLabel={t('receiveFlow.tokens.copyContract', { symbol })}
              testID={`ReceiveTokens/Row/${symbol}`}
            >
              <View style={styles.rowInner}>
                {token && <TokenIcon token={token} size={IconSize.MEDIUM} />}
                <View style={styles.rowText}>
                  <Text style={styles.name}>{`${t(`sendFlow.token.${kind}`)} ${symbol}`}</Text>
                  <FullAddress address={contract} style={styles.contract} />
                </View>
              </View>
            </Touchable>
          )
        })}
        <InLineNotification
          variant={NotificationVariant.Warning}
          description={t('receiveFlow.tokens.warning')}
          testID="ReceiveTokens/Warning"
        />
      </ScrollView>
    </SafeAreaView>
  )
}

ReceiveTokens.navigationOptions = noHeader

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.white,
  },
  header: {
    paddingHorizontal: Spacing.Regular16,
  },
  content: {
    padding: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleMedium,
    color: colors.black,
  },
  body: {
    ...typeScale.bodyMedium,
    color: colors.gray4,
  },
  row: {
    minHeight: 44,
    justifyContent: 'center',
  },
  rowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
  },
  rowText: {
    flex: 1,
    gap: Spacing.Tiny4,
  },
  name: {
    ...typeScale.labelSemiBoldMedium,
    color: colors.black,
  },
  contract: {
    ...typeScale.bodySmall,
    color: colors.gray4,
  },
})
