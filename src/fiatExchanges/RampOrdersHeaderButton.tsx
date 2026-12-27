import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet } from 'react-native'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { TopBarTextButton } from 'src/navigator/TopBarButton'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { isCompactScreen } from 'src/styles/screenSize'
import { Spacing } from 'src/styles/styles'

// "Mis órdenes" in the header of Recargar and Retirar, so the steps keep only their question.
export default function RampOrdersHeaderButton() {
  const { t } = useTranslation()
  return (
    <TopBarTextButton
      // The centred title reserves this width on both sides, so small phones get the short word.
      title={isCompactScreen ? t('rampOrders.headerLinkShort') : t('rampOrders.headerLink')}
      onPress={() => navigate(Screens.TuCOPRampOrdersScreen)}
      titleStyle={styles.title}
      maxFontSizeMultiplier={1}
      style={styles.button}
      testID="ramp-orders"
    />
  )
}

const styles = StyleSheet.create({
  title: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  button: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Smallest8,
    marginRight: Spacing.Smallest8,
  },
})
