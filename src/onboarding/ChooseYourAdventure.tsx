import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { backupCompletedSelector } from 'src/account/selectors'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import DevSkipButton from 'src/components/DevSkipButton'
import OnboardingCard from 'src/components/OnboardingCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import PlusIcon from 'src/icons/actions/PlusIcon'
import EarnCoins from 'src/icons/features/EarnCoins'
import Celebration from 'src/icons/misc/Celebration'
import ProfilePlus from 'src/icons/user/ProfilePlus'
import { nuxNavigationOptionsNoBackButton } from 'src/navigator/Headers'
import { navigateHome, navigateHomeAndThenToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { AdventureCardName } from 'src/onboarding/types'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

// Fixed order (it used to be shuffled per address); still sent with the analytics events.
const CARD_ORDER: AdventureCardName[] = [
  AdventureCardName.Add,
  AdventureCardName.Earn,
  AdventureCardName.Profile,
]

function ChooseYourAdventure() {
  const { t } = useTranslation()
  const backupCompleted = useSelector(backupCompletedSelector)

  const cards = [
    {
      name: AdventureCardName.Add,
      title: t('chooseYourAdventure.v5.addTitle'),
      subtitle: t('chooseYourAdventure.v5.addBody'),
      icon: <PlusIcon />,
      goToNextScreen: () => {
        navigateHome()
        navigateToDeposit()
      },
    },
    {
      name: AdventureCardName.Earn,
      title: t('chooseYourAdventure.v5.earnTitle'),
      subtitle: t('chooseYourAdventure.v5.earnBody'),
      icon: <EarnCoins color={Colors.primary} />,
      goToNextScreen: () => {
        navigateHomeAndThenToScreen(Screens.EarnHome)
      },
    },
    {
      name: AdventureCardName.Profile,
      title: t('chooseYourAdventure.options.profile'),
      subtitle: t('chooseYourAdventure.v5.profileBody'),
      icon: <ProfilePlus />,
      goToNextScreen: () => {
        navigateHomeAndThenToScreen(Screens.Profile)
      },
    },
  ]

  const onNavigateHome = () => {
    AppAnalytics.track(OnboardingEvents.cya_later, { cardOrder: CARD_ORDER })
    navigateHome()
  }

  return (
    <SafeAreaView style={styles.container}>
      <DevSkipButton nextScreen={Screens.PincodeSet} />
      <ScrollView contentContainerStyle={styles.scrollContainer}>
        <View style={styles.celebration}>
          <Celebration size={48} color={Colors.primary} />
        </View>
        <Text style={styles.title}>{t('chooseYourAdventure.v5.title')}</Text>
        <Text style={styles.body} testID="ChooseYourAdventure/Body">
          {backupCompleted
            ? t('chooseYourAdventure.v5.bodySaved')
            : t('chooseYourAdventure.v5.bodyPending')}
        </Text>
        <View style={styles.cards}>
          {cards.map(({ name, title, subtitle, icon, goToNextScreen }, index) => (
            <OnboardingCard
              key={name}
              testId={`AdventureCard/${name}`}
              title={title}
              subtitle={subtitle}
              icon={icon}
              onPress={() => {
                AppAnalytics.track(OnboardingEvents.cya_button_press, {
                  position: index + 1,
                  cardName: name,
                  cardOrder: CARD_ORDER,
                })
                goToNextScreen()
              }}
            />
          ))}
        </View>
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('chooseYourAdventure.v5.goHome')}
          onPress={onNavigateHome}
          type={BtnTypes.TERTIARY}
          size={BtnSizes.FULL}
          testID="ChooseYourAdventure/Later"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

ChooseYourAdventure.navOptions = nuxNavigationOptionsNoBackButton

export default ChooseYourAdventure

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContainer: {
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
    paddingTop: Spacing.XLarge48,
  },
  celebration: {
    alignItems: 'center',
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
    textAlign: 'center',
    marginTop: Spacing.Regular16,
  },
  body: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    textAlign: 'center',
    marginTop: Spacing.Smallest8,
  },
  cards: {
    gap: Spacing.Small12,
    marginTop: Spacing.Thick24,
  },
})
