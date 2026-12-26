import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import OptionRow from 'src/components/OptionRow'
import Screen from 'src/components/Screen'
import Bank from 'src/icons/Bank'
import User from 'src/icons/user/User'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

// Retirar entry: the money goes to the user's own bank (Retirar steps) or to another person's
// Bre-B key (Pagar). Nothing is signed here; each flow unlocks the wallet on its own.
export default function WithdrawRecipient() {
  const { t } = useTranslation()
  const toMe = () => {
    navigate(Screens.SelectRampProvider, { direction: 'offramp' })
  }
  const toSomeoneElse = () => {
    navigate(Screens.BridgeRampPay)
  }

  return (
    <Screen edges={['bottom']} padding="Regular16" scroll contentContainerStyle={styles.content}>
      <Text style={styles.title}>{t('rampWithdraw.recipient.title')}</Text>
      <View>
        <OptionRow
          testID="WithdrawRecipient/Me"
          icon={<Bank />}
          title={t('rampWithdraw.recipient.me.title')}
          subtitle={t('rampWithdraw.recipient.me.line')}
          onPress={toMe}
        />
        <OptionRow
          testID="WithdrawRecipient/Other"
          icon={<User color={Colors.primary} size={22} />}
          title={t('rampWithdraw.recipient.other.title')}
          subtitle={t('rampWithdraw.recipient.other.line')}
          onPress={toSomeoneElse}
        />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: {
    paddingVertical: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
  },
})
