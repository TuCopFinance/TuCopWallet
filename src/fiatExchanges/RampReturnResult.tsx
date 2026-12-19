import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { navigateClearingStack, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import useBackHandler from 'src/utils/useBackHandler'

// Landing screen when a deposit provider sends the user back to the app after an order.
function RampReturnResult() {
  const { t } = useTranslation()

  useBackHandler(() => {
    navigateHome()
    return true
  }, [])

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.content}>
        <StateCard
          variant="success"
          title={t('systemNotices.rampReturn.title')}
          subtitle={t('systemNotices.rampReturn.body')}
          testID="RampReturnResult"
        />
      </View>
      <StickyCtaBottom>
        <Button
          text={t('done')}
          onPress={() => navigateHome()}
          size={BtnSizes.FULL}
          type={BtnTypes.PRIMARY}
          testID="RampReturnResult/Done"
        />
        <Button
          text={t('systemNotices.seeActivity')}
          onPress={() =>
            navigateClearingStack(Screens.TabNavigator, { initialScreen: Screens.TabActivity })
          }
          size={BtnSizes.FULL}
          type={BtnTypes.SECONDARY}
          style={styles.secondButton}
          testID="RampReturnResult/SeeActivity"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: variables.contentPadding,
  },
  secondButton: {
    marginTop: Spacing.Smallest8,
  },
})

export default RampReturnResult
