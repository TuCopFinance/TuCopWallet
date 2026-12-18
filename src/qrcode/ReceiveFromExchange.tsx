import Clipboard from '@react-native-clipboard/clipboard'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { QrScreenEvents } from 'src/analytics/Events'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes } from 'src/components/Button'
import CustomHeader from 'src/components/header/CustomHeader'
import FullAddress from 'src/components/FullAddress'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import NumberedSteps from 'src/components/NumberedSteps'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Touchable from 'src/components/Touchable'
import CopyIcon from 'src/icons/actions/CopyIcon'
import { noHeader } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { showAddressCopied } from 'src/qrcode/QRCode'
import { useSelector } from 'src/redux/hooks'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { walletAddressSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.ReceiveFromExchange>

// "Recibir desde un exchange" (s2-22).
export default function ReceiveFromExchange(_props: Props) {
  const { t } = useTranslation()
  const address = useSelector(walletAddressSelector) ?? ''

  const onCopy = () => {
    AppAnalytics.track(QrScreenEvents.qr_screen_copy_address)
    Clipboard.setString(address)
    showAddressCopied(t)
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <CustomHeader
        style={styles.header}
        left={<BackButton testID="ReceiveFromExchange/Back" />}
        title={t('homeActions.receive')}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{t('receiveFlow.exchange.title')}</Text>
        <Text style={styles.body}>{t('receiveFlow.exchange.body')}</Text>
        <NumberedSteps
          steps={[
            t('receiveFlow.exchange.step1'),
            t('receiveFlow.exchange.step2'),
            t('receiveFlow.exchange.step3'),
          ]}
          testID="ReceiveFromExchange/Steps"
        />
        <View style={styles.addressBox}>
          <View style={styles.addressText}>
            <Text style={styles.label}>{t('receiveFlow.addressLabel')}</Text>
            <FullAddress address={address} emphasizeEnds testID="ReceiveFromExchange/Address" />
          </View>
          <Touchable
            onPress={onCopy}
            style={styles.copyIcon}
            accessibilityLabel={t('fiatExchangeFlow.exchange.copyAddress')}
            accessibilityRole="button"
            testID="ReceiveFromExchange/CopyIcon"
          >
            <CopyIcon color={colors.primary} />
          </Touchable>
        </View>
        <InLineNotification
          variant={NotificationVariant.Warning}
          description={t('receiveFlow.exchange.wrongNetwork')}
          testID="ReceiveFromExchange/Warning"
        />
        <Text style={styles.body}>{t('receiveFlow.exchange.whereToSee')}</Text>
        <Touchable
          onPress={() => navigate(Screens.ReceiveTokens)}
          style={styles.linkButton}
          accessibilityRole="link"
          testID="ReceiveFromExchange/SeeCoins"
        >
          <Text style={styles.link}>{t('receiveFlow.exchange.seeCoins')}</Text>
        </Touchable>
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('fiatExchangeFlow.exchange.copyAddress')}
          onPress={onCopy}
          size={BtnSizes.FULL}
          testID="ReceiveFromExchange/Copy"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

ReceiveFromExchange.navigationOptions = noHeader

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
  addressBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.gray1,
    borderRadius: 12,
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  addressText: {
    flex: 1,
    gap: Spacing.Tiny4,
  },
  label: {
    ...typeScale.bodySmall,
    color: colors.gray4,
  },
  copyIcon: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkButton: {
    minHeight: 44,
    justifyContent: 'center',
  },
  link: {
    ...typeScale.labelSemiBoldMedium,
    color: colors.primary,
    textDecorationLine: 'underline',
  },
})
