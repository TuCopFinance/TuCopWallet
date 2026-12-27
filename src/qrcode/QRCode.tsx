import Clipboard from '@react-native-clipboard/clipboard'
import { PostHogMaskView } from 'posthog-react-native'
import React from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { nameSelector } from 'src/account/selectors'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { QrScreenEvents } from 'src/analytics/Events'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import FullAddress from 'src/components/FullAddress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Touchable from 'src/components/Touchable'
import { showToast } from 'src/components/showToast'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import StyledQRCode from 'src/qrcode/StyledQRCode'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { SVG, shareQRCode } from 'src/send/actions'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { vibrateInformative } from 'src/styles/hapticFeedback'
import { Spacing } from 'src/styles/styles'
import { walletAddressSelector } from 'src/web3/selectors'

// Below this window height the name under the QR is hidden and the two
// buttons sit side by side.
const SHORT_SCREEN_HEIGHT = 700

interface Props {
  qrSvgRef: React.MutableRefObject<SVG>
  onPressCopy?: () => void
}

export function showAddressCopied(t: (key: string) => string) {
  showToast({ title: t('receiveFlow.copiedTitle'), message: t('receiveFlow.copiedBody') })
  vibrateInformative()
}

// "Recibir" (s2-20): the wallet's QR and full address to share.
export default function QRCodeDisplay({ qrSvgRef, onPressCopy }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const address = useSelector(walletAddressSelector) ?? ''
  const displayName = useSelector(nameSelector)
  const { height } = useWindowDimensions()
  const shortScreen = height < SHORT_SCREEN_HEIGHT

  const onCopy = () => {
    onPressCopy?.()
    Clipboard.setString(address)
    showAddressCopied(t)
  }

  const onShare = () => {
    AppAnalytics.track(QrScreenEvents.qr_screen_share_address)
    dispatch(shareQRCode(qrSvgRef.current, t('receiveFlow.shareMessage', { address })))
  }

  const shareButton = (
    <Button
      text={shortScreen ? t('receiveFlow.shareShort') : t('receiveFlow.share')}
      onPress={onShare}
      size={BtnSizes.FULL}
      testID="QRCode/Share"
    />
  )
  const copyButton = (
    <Button
      text={shortScreen ? t('receiveFlow.copyShort') : t('fiatExchangeFlow.exchange.copyAddress')}
      onPress={onCopy}
      type={BtnTypes.SECONDARY}
      size={BtnSizes.FULL}
      testID="copyButton"
    />
  )

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        {/* The QR and the address mask together so session replay never
            captures this user's on-chain identity. */}
        <PostHogMaskView>
          <View style={styles.maskInner}>
            <View testID="QRCode" style={styles.qrContainer}>
              <StyledQRCode qrSvgRef={qrSvgRef} />
            </View>
            {!!displayName && !shortScreen && (
              <Text style={styles.name} numberOfLines={1} testID="displayName">
                {displayName}
              </Text>
            )}
            <Text style={styles.label}>{t('receiveFlow.addressLabel')}</Text>
            <FullAddress address={address} emphasizeEnds testID="address" />
          </View>
        </PostHogMaskView>

        <Text style={styles.line}>{t('receiveFlow.whoCanSend')}</Text>
        <Text style={styles.line} testID="QRCode/NotFromBank">
          <Trans i18nKey="receiveFlow.notFromBank">
            <Text style={styles.inlineLink} onPress={navigateToDeposit} testID="QRCode/Recargar" />
          </Trans>
        </Text>
        <Touchable
          onPress={() => navigate(Screens.ReceiveFromExchange)}
          style={styles.linkButton}
          testID="QRCode/FromExchange"
          accessibilityRole="link"
        >
          <Text style={styles.link}>{t('receiveFlow.fromExchangeLink')}</Text>
        </Touchable>
      </ScrollView>
      <StickyCtaBottom>
        {shortScreen ? (
          <View style={styles.row}>
            {/* Button's outer shadow wrapper ignores its style prop, so flex
                must sit on a parent or the first button takes the whole row. */}
            <View style={styles.half} testID="QRCode/ShareSlot">
              {shareButton}
            </View>
            <View style={styles.half} testID="QRCode/CopySlot">
              {copyButton}
            </View>
          </View>
        ) : (
          <View style={styles.column}>
            {shareButton}
            {copyButton}
          </View>
        )}
      </StickyCtaBottom>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.white,
  },
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingBottom: Spacing.Regular16,
    gap: Spacing.Small12,
  },
  maskInner: {
    width: '100%',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  qrContainer: {
    alignSelf: 'center',
    padding: Spacing.Regular16,
  },
  name: {
    ...typeScale.labelSemiBoldLarge,
    color: colors.black,
    textAlign: 'center',
  },
  label: {
    ...typeScale.bodySmall,
    color: colors.gray4,
    textAlign: 'center',
  },
  line: {
    ...typeScale.bodySmall,
    color: colors.gray4,
    textAlign: 'center',
  },
  inlineLink: {
    ...typeScale.labelSemiBoldSmall,
    color: colors.primary,
    textDecorationLine: 'underline',
  },
  linkButton: {
    minHeight: 44,
    alignSelf: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
  link: {
    ...typeScale.labelSemiBoldMedium,
    color: colors.primary,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.Smallest8,
  },
  column: {
    gap: Spacing.Smallest8,
  },
  half: {
    flex: 1,
  },
})
