import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TabHomeEvents } from 'src/analytics/Events'
import { navigateToDeposit, navigateToWithdraw } from 'src/fiatExchanges/rampEntry'
import QuickActionsWithdraw from 'src/icons/quick-actions/Withdraw'
import Receive from 'src/icons/tab-home/Receive'
import Recharge from 'src/icons/tab-home/Recharge'
import Send from 'src/icons/tab-home/Send'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import Touchable from 'src/components/Touchable'
import { useCOPm } from 'src/tokens/hooks'

/**
 * Enviar / Recibir / Recargar / Retirar as one row of four equal columns under the balance
 * cards on Inicio and Billetera, and on top of Movimientos. Each whole column is the tap target.
 */
export default function HeaderQuickActions() {
  const { t } = useTranslation()
  const COPmToken = useCOPm()

  const onPressSendMoney = () => {
    if (!COPmToken) return
    AppAnalytics.track(TabHomeEvents.send_money)
    navigate(Screens.SendSelectRecipient, {
      defaultTokenIdOverride: COPmToken.tokenId,
    })
  }

  const onPressReceiveMoney = () => {
    AppAnalytics.track(TabHomeEvents.receive_money)
    navigate(Screens.QRNavigator, { screen: Screens.QRCode })
  }

  const onPressRecharge = () => {
    navigateToDeposit()
  }

  const onPressWithdraw = () => {
    navigateToWithdraw()
  }

  return (
    <View style={styles.row}>
      <Touchable style={styles.item} onPress={onPressSendMoney} testID="Header/SendMoney">
        <View style={styles.itemInner}>
          <View style={styles.iconWrap}>
            <Send size={24} />
          </View>
          <Text style={styles.label} numberOfLines={1}>
            {t('tabHome.sendMoney')}
          </Text>
        </View>
      </Touchable>
      <Touchable style={styles.item} onPress={onPressReceiveMoney} testID="Header/ReceiveMoney">
        <View style={styles.itemInner}>
          <View style={styles.iconWrap}>
            <Receive size={24} />
          </View>
          <Text style={styles.label} numberOfLines={1}>
            {t('tabHome.receiveMoney')}
          </Text>
        </View>
      </Touchable>
      <Touchable style={styles.item} onPress={onPressRecharge} testID="Header/AddCOPm">
        <View style={styles.itemInner}>
          <View style={styles.iconWrap}>
            <Recharge size={24} />
          </View>
          <Text style={styles.label} numberOfLines={1}>
            {t('tabHome.addCOPm')}
          </Text>
        </View>
      </Touchable>
      <Touchable style={styles.item} onPress={onPressWithdraw} testID="Header/SpendMoney">
        <View style={styles.itemInner}>
          <View style={styles.iconWrap}>
            <QuickActionsWithdraw color={Colors.primary} />
          </View>
          <Text style={styles.label} numberOfLines={1}>
            {t('tabHome.spendMoney')}
          </Text>
        </View>
      </Touchable>
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  item: {
    flex: 1,
    minHeight: 72,
  },
  itemInner: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: Colors.primary10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    ...typeScale.labelSmall,
    color: Colors.black,
    textAlign: 'center',
  },
})
