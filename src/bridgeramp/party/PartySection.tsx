import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, AppState, AppStateStatus, StyleSheet, View } from 'react-native'
import { PartyBlocker, partyBlocker } from 'src/bridgeramp/display'
import PartyOnboardingSteps, { OnboardingStep } from 'src/bridgeramp/party/PartyOnboardingSteps'
import { fetchBridgeRampParty, openBridgeRampPartyLink } from 'src/bridgeramp/saga'
import { bridgeRampPartySelector } from 'src/bridgeramp/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import TextButton from 'src/components/TextButton'
import { navigateHome } from 'src/navigator/NavigationService'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { navigateToURI } from 'src/utils/linking'

const SUPPORT_MAIL = 'mailto:support@tucop.org'

// Blockers only support can lift.
const BLOCKER_IS_FINAL: Record<PartyBlocker, boolean> = {
  restricted: true,
  rejected: true,
  suspended: true,
  under_review: false,
  kyc_incomplete: false,
  tos_pending: false,
  endorsement_pending: false,
}

// Waiting on TuCOPRamp: nothing for the user to do but come back later.
const BLOCKER_IS_WAIT: ReadonlySet<PartyBlocker> = new Set(['under_review', 'endorsement_pending'])

// The hosted page that moves the party forward, when there is one.
function blockerLink(
  blocker: PartyBlocker,
  links: { kyc?: string; tos?: string } | undefined
): { field: 'kyc' | 'tos'; label: string } | null {
  if (blocker === 'kyc_incomplete' && links?.kyc) {
    return { field: 'kyc', label: 'bridgeramp.party.openKyc' }
  }
  if (blocker === 'tos_pending') {
    if (links?.tos) return { field: 'tos', label: 'bridgeramp.party.openTos' }
    // Bridge's KYC page also collects the terms when there is no separate link.
    if (links?.kyc) return { field: 'kyc', label: 'bridgeramp.party.openTos' }
  }
  return null
}

interface Props {
  // Passed to the onboarding steps; see PartyOnboardingSteps.
  stepLabel?: (step: OnboardingStep) => string
}

// Party state shared by the deposit, withdraw and pay screens: loading, the
// onboarding steps, or what is still missing before the party can transact.
// Renders nothing once the party can transact.
export default function PartySection({ stepLabel }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  const blocker = party.status === 'loaded' && party.value ? partyBlocker(party.value) : null
  const refresh = () => dispatch(fetchBridgeRampParty())

  // Verification and the terms happen in the browser; when the user comes
  // back to the app with something pending, ask TuCOPRamp again instead of
  // making them tap retry.
  useEffect(() => {
    if (!blocker) return
    const sub = AppState.addEventListener('change', (status: AppStateStatus) => {
      if (status === 'active') dispatch(fetchBridgeRampParty())
    })
    return () => sub.remove()
  }, [blocker])

  if (party.status === 'idle' || party.status === 'loading') {
    return <ActivityIndicator style={styles.spinner} testID="bridgeramp-party-loading" />
  }
  if (party.status === 'error') {
    return (
      <View style={styles.state} testID="bridgeramp-party-error">
        <StateCard
          variant="error"
          title={t('bridgeramp.party.loadErrorTitle')}
          subtitle={t('rampCommon.moneyNotMoved')}
        />
        <Button
          text={t('bridgeramp.retry')}
          onPress={refresh}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          style={styles.cta}
          testID="bridgeramp-party-error/bridgeramp.retry"
        />
      </View>
    )
  }
  if (party.needsOnboarding || !party.value) {
    return <PartyOnboardingSteps stepLabel={stepLabel} />
  }
  if (!blocker) return null

  const link = blockerLink(blocker, party.value.links)
  const final = BLOCKER_IS_FINAL[blocker]
  const wait = BLOCKER_IS_WAIT.has(blocker)
  const testID = 'bridgeramp-party-pending'

  return (
    <View style={styles.state} testID={testID}>
      <StateCard
        compact
        variant={final ? 'error' : wait ? 'info' : 'warning'}
        title={t(`bridgeramp.party.state.${blocker}.title`)}
        subtitle={t(`bridgeramp.party.state.${blocker}.body`)}
      />
      {final ? (
        <>
          <Button
            text={t('contactSupport')}
            onPress={() => navigateToURI(SUPPORT_MAIL)}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            style={styles.cta}
            testID={`${testID}/support`}
          />
          <Button
            text={t('rampCommon.backHome')}
            onPress={() => navigateHome()}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.secondary}
            testID={`${testID}/home`}
          />
        </>
      ) : wait ? (
        <>
          <Button
            text={t('done')}
            onPress={() => navigateHome()}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            style={styles.cta}
            testID={`${testID}/done`}
          />
          <TextButton
            onPress={refresh}
            style={styles.link}
            containerStyle={styles.linkContainer}
            testID={`${testID}/bridgeramp.party.refresh`}
          >
            {t('bridgeramp.party.refresh')}
          </TextButton>
        </>
      ) : (
        <>
          {/* Never ask for a step without a way to take it: no link yet means check again. */}
          {link ? (
            <Button
              text={t(link.label)}
              onPress={() => dispatch(openBridgeRampPartyLink({ link: link.field }))}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              style={styles.cta}
              testID={`${testID}/${link.label}`}
            />
          ) : (
            <Button
              text={t('bridgeramp.party.refresh')}
              onPress={refresh}
              type={BtnTypes.PRIMARY}
              size={BtnSizes.FULL}
              style={styles.cta}
              testID={`${testID}/bridgeramp.party.refresh`}
            />
          )}
          <Button
            text={t('bridgeramp.party.notNow')}
            onPress={() => navigateHome()}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.secondary}
            testID={`${testID}/notNow`}
          />
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  spinner: { marginVertical: Spacing.Regular16 },
  state: { marginBottom: Spacing.Regular16 },
  cta: { marginTop: Spacing.Thick24 },
  secondary: { marginTop: Spacing.Small12 },
  link: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  linkContainer: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
})
