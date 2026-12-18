import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import BackButton from 'src/components/BackButton'
import CustomHeader from 'src/components/header/CustomHeader'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import { noHeader } from 'src/navigator/Headers'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { tokensByIdSelector } from 'src/tokens/selectors'
import { getSupportedNetworkIdsForTokenBalances } from 'src/tokens/utils'
import { getAddress, isAddress } from 'viem'
import networkConfig from 'src/web3/networkConfig'

type Props = NativeStackScreenProps<StackParamList, Screens.ReceiveTokens>

type Kind = 'pesos' | 'dollars' | 'gold'

// App order. Addresses come from the token ids, never typed here.
// The symbol is fixed here so a row never shows blank before the token list loads.
function receivableTokens(): { tokenId: string; kind: Kind; symbol: string }[] {
  return [
    { tokenId: networkConfig.copmTokenId, kind: 'pesos', symbol: 'COPm' },
    { tokenId: networkConfig.usdcTokenId, kind: 'dollars', symbol: 'USDC' },
    { tokenId: networkConfig.usdtTokenId, kind: 'dollars', symbol: 'USDT' },
    { tokenId: networkConfig.usdmTokenId, kind: 'dollars', symbol: 'USDm' },
    { tokenId: networkConfig.xaut0TokenId, kind: 'gold', symbol: 'XAUt0' },
  ]
}

export function contractFromTokenId(tokenId: string): string | null {
  const raw = tokenId.split(':').at(-1) ?? ''
  return isAddress(raw, { strict: false }) ? getAddress(raw) : null
}

// "Que monedas puedes recibir" (s2-55). Contracts are shown only to compare
// with the exchange: they are not copyable, so nobody pastes one as the
// address to send to.
export default function ReceiveTokens(_props: Props) {
  const { t } = useTranslation()
  const tokensById = useSelector((state) =>
    tokensByIdSelector(state, getSupportedNetworkIdsForTokenBalances())
  )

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
        {receivableTokens().map(({ tokenId, kind, symbol }) => {
          const token = tokensById[tokenId]
          const contract = contractFromTokenId(tokenId)
          if (!contract) {
            return null
          }
          return (
            <View key={tokenId} style={styles.row} testID={`ReceiveTokens/Row/${symbol}`}>
              {token && <TokenIcon token={token} size={IconSize.MEDIUM} />}
              <View style={styles.rowText}>
                <Text style={styles.name}>{`${t(`sendFlow.token.${kind}`)} ${symbol}`}</Text>
                <Text style={styles.contract} selectable={false}>
                  {t('receiveFlow.tokens.contractLabel', { contract })}
                </Text>
              </View>
            </View>
          )
        })}
        <Text style={styles.notYours} testID="ReceiveTokens/NotYours">
          {t('receiveFlow.tokens.notYourAddress')}
        </Text>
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
    ...typeScale.bodyXSmall,
    color: colors.gray4,
  },
  notYours: {
    ...typeScale.labelSemiBoldSmall,
    color: colors.errorDark,
  },
})
