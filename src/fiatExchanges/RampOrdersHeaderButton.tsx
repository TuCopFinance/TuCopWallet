import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet } from 'react-native'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { TopBarTextButton } from 'src/navigator/TopBarButton'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

// "Mis órdenes" in the header of Recargar and Retirar, so the steps keep only their question.
export default function RampOrdersHeaderButton() {
  const { t } = useTranslation()
  return (
    <TopBarTextButton
      title={t('rampOrders.headerLink')}
      onPress={() => navigate(Screens.TuCOPRampOrdersScreen)}
      titleStyle={styles.title}
      // The screen title gets the room first: "Recargar" is cut at 320 when this grows.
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
