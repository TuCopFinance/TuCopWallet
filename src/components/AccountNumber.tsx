import Clipboard from '@react-native-clipboard/clipboard'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, TouchableOpacity } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { HomeEvents } from 'src/analytics/Events'
import { Screens } from 'src/navigator/Screens'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { vibrateInformative } from 'src/styles/hapticFeedback'
import FullAddress from 'src/components/FullAddress'
import { showToast } from 'src/components/showToast'
import { getAddressChunks } from 'src/utils/address'

interface Props {
  address: string
  touchDisabled?: boolean
  location?: Screens
  // The whole address on one line, the way the send screens show it.
  oneLine?: boolean
}

export default function AccountNumber({ address, touchDisabled, location, oneLine }: Props) {
  const { t } = useTranslation()
  const onPressAddress = () => {
    if (!address.length) {
      return
    }
    Clipboard.setString(address)
    showToast({ message: t('addressCopied') })
    vibrateInformative()

    if (location === Screens.TransactionDetailsScreen) {
      AppAnalytics.track(HomeEvents.transaction_feed_address_copy)
    }

    if (location === Screens.SettingsMenu) {
      AppAnalytics.track(HomeEvents.profile_address_copy)
    }
  }
  const addressChunks = getAddressChunks(address)
  const addressString = '0x ' + addressChunks.join(' ')
  const addressText = oneLine ? (
    <FullAddress address={address} emphasizeEnds selectable={false} testID="AccountNumber" />
  ) : (
    <Text testID="AccountNumber" style={styles.text}>
      {addressString}
    </Text>
  )

  return touchDisabled ? (
    addressText
  ) : (
    <TouchableOpacity
      onLongPress={onPressAddress}
      onPress={onPressAddress}
      testID="CopyAddressToClipboard"
    >
      {addressText}
      <Text style={styles.link}>{t('tapToCopy')}</Text>
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  line: {
    justifyContent: 'flex-start',
    flexDirection: 'row',
  },
  text: {
    ...typeScale.bodySmall,
    color: colors.gray4,
    marginBottom: 8,
  },
  link: {
    ...typeScale.bodySmall,
    textDecorationLine: 'underline',
    color: colors.gray4,
  },
})
