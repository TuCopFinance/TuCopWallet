import * as React from 'react'
import { WithTranslation } from 'react-i18next'
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { connect } from 'react-redux'
import { acceptTerms } from 'src/account/actions'
import {
  choseToRestoreAccountSelector,
  recoveringFromStoreWipeSelector,
} from 'src/account/selectors'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import DevSkipButton from 'src/components/DevSkipButton'
import InfoPointRow from 'src/components/InfoPointRow'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Touchable from 'src/components/Touchable'
import i18n, { withTranslation } from 'src/i18n'
import OpenLinkIcon from 'src/icons/actions/OpenLinkIcon'
import Lock from 'src/icons/auth/Lock'
import InfoIcon from 'src/icons/status/InfoIcon'
import Warning from 'src/icons/status/Warning'
import { HeaderTitleWithSubtitle, nuxNavigationOptions } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { firstOnboardingScreen } from 'src/onboarding/steps'
import { RootState } from 'src/redux/reducers'
import { getDynamicConfigParams } from 'src/statsig'
import { DynamicConfigs } from 'src/statsig/constants'
import { StatsigDynamicConfigs } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { navigateToURI } from 'src/utils/linking'

interface DispatchProps {
  acceptTerms: typeof acceptTerms
}
interface StateProps {
  recoveringFromStoreWipe: boolean
  choseToRestoreAccount: boolean
}

const mapDispatchToProps: DispatchProps = {
  acceptTerms,
}

const mapStateToProps = (state: RootState) => ({
  recoveringFromStoreWipe: recoveringFromStoreWipeSelector(state),
  choseToRestoreAccount: !!choseToRestoreAccountSelector(state),
})

type Props = WithTranslation & DispatchProps & StateProps

function TermsLink({
  label,
  onPress,
  testID,
}: {
  label: string
  onPress: () => void
  testID: string
}) {
  return (
    <Touchable onPress={onPress} style={styles.link} testID={testID} accessibilityRole="link">
      <View style={styles.linkContent}>
        <Text style={styles.linkText}>{label}</Text>
        <OpenLinkIcon color={Colors.primary} size={12} />
      </View>
    </Touchable>
  )
}

export class RegulatoryTerms extends React.Component<Props> {
  static navigationOptions = {
    ...nuxNavigationOptions,
    // Takes its own space so the page title starts below it.
    headerTransparent: false,
    headerTitle: () => <HeaderTitleWithSubtitle title={i18n.t('terms.v5.header')} />,
    ...Platform.select({
      ios: { animation: 'slide_from_bottom' },
    }),
  }

  links = getDynamicConfigParams(DynamicConfigs[StatsigDynamicConfigs.APP_CONFIG]).links

  onPressAccept = () => {
    AppAnalytics.track(OnboardingEvents.terms_and_conditions_accepted)

    this.props.acceptTerms()
    this.startOnboarding()
  }

  startOnboarding = () => {
    navigate(
      firstOnboardingScreen({
        recoveringFromStoreWipe: this.props.recoveringFromStoreWipe,
        choseToRestoreAccount: this.props.choseToRestoreAccount,
      })
    )
  }

  onPressGoToTerms = () => {
    navigateToURI(this.links.tos)
  }

  onPressGoToPrivacyPolicy = () => {
    navigateToURI(this.links.privacy)
  }

  render() {
    const { t } = this.props

    return (
      <SafeAreaView
        style={styles.container}
        // don't apply safe area padding to top on iOS since it is opens like a
        // bottom sheet (modal animated screen)
        edges={Platform.select({ ios: ['bottom', 'left', 'right'] })}
      >
        <DevSkipButton nextScreen={Screens.PincodeSet} />
        <ScrollView contentContainerStyle={styles.content} testID="scrollView">
          <Text style={styles.title}>{t('terms.v5.title')}</Text>
          <InfoPointRow
            icon={<Lock color={Colors.primary} />}
            title={t('terms.v5.walletTitle')}
            body={t('terms.v5.walletBody')}
            testID="Terms/Wallet"
          />
          <InfoPointRow
            icon={<InfoIcon color={Colors.primary} size={20} />}
            title={t('terms.v5.dataTitle')}
            body={t('terms.v5.dataBody')}
            testID="Terms/Data"
          />
          <InfoPointRow
            icon={<Warning color={Colors.primary} size={20} />}
            title={t('terms.v5.riskTitle')}
            body={t('terms.v5.riskBody')}
            testID="Terms/Risk"
          />
          <View style={styles.links}>
            <TermsLink
              label={t('terms.v5.fullTerms')}
              onPress={this.onPressGoToTerms}
              testID="Terms/FullTerms"
            />
            <TermsLink
              label={t('privacyPolicy')}
              onPress={this.onPressGoToPrivacyPolicy}
              testID="Terms/Privacy"
            />
          </View>
        </ScrollView>
        <StickyCtaBottom showDivider={false}>
          <Button
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            text={t('accept')}
            onPress={this.onPressAccept}
            testID={'AcceptTermsButton'}
          />
        </StickyCtaBottom>
      </SafeAreaView>
    )
  }
}

export default connect<{}, DispatchProps, {}, RootState>(
  mapStateToProps,
  mapDispatchToProps
)(withTranslation<Props>()(RegulatoryTerms))

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  links: {
    marginTop: Spacing.Regular16,
  },
  link: {
    minHeight: 44,
    justifyContent: 'center',
  },
  linkContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
  },
  linkText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
})
