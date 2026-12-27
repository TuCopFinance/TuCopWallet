import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { TFunction } from 'i18next'
import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { partyCanTransact } from 'src/bridgeramp/api'
import { bridgeRampDestinationsSelector, bridgeRampPartySelector } from 'src/bridgeramp/selectors'
import { fetchBridgeRampDestinations } from 'src/bridgeramp/saga'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import Touchable from 'src/components/Touchable'
import RampPinCancelled from 'src/fiatExchanges/RampPinCancelled'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import {
  WithdrawDestinationChoice,
  destinationChoiceKey,
  maskBreBKey,
  savedWithdrawDestinations,
} from 'src/fiatExchanges/withdrawDraft'
import Phone from 'src/icons/auth/Phone'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import Wallet from 'src/icons/navigator/Wallet'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { fetchBanks } from 'src/tucopramp/saga'
import { banksSelector, offrampSavedPayoutProfilesSelector } from 'src/tucopramp/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.WithdrawDestination>

// Retirar v5, step 2 of 4 (s3-27 / s3-27b). Saved destinations come from TuCOP Ramp (verified
// keys of the user's own party) and from earlier TuCOP Ramp P2P withdrawals on this phone.
export default function WithdrawDestination({ route }: Props) {
  const { draft, added, addNew } = route.params
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  const destinations = useSelector(bridgeRampDestinationsSelector)
  const profiles = useSelector(offrampSavedPayoutProfilesSelector)
  const banks = useSelector(banksSelector)
  const bridgeShown = getFeatureGate(StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP)
  const p2pShown = getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
  const verified = !!party.value && partyCanTransact(party.value)
  const dollars = draft.currency === 'dollars'
  // The saved keys are a session-signed read and the user may have stayed on the amount
  // step past the 600 s unlock.
  const { status: unlockStatus, retry: retryUnlock } = useRampUnlock(
    'rampProviders.pinReason.withdraw'
  )
  const unlocked = unlockStatus === 'unlocked'

  useEffect(() => {
    if (p2pShown) dispatch(fetchBanks())
  }, [])

  useEffect(() => {
    if (unlocked && bridgeShown && verified) dispatch(fetchBridgeRampDestinations())
  }, [unlocked])

  const saved = useMemo(() => {
    const list = savedWithdrawDestinations({
      directItems: bridgeShown && verified ? destinations.items : [],
      p2pProfiles: p2pShown ? profiles : [],
      banks: banks ?? [],
    })
    const withAdded = added
      ? [added, ...list.filter((c) => destinationChoiceKey(c) !== destinationChoiceKey(added))]
      : list
    // Dollars are paid only by TuCOP Ramp, which pays only to Bre-B keys.
    return dollars ? withAdded.filter((choice) => choice.kind !== 'p2p_account') : withAdded
  }, [destinations.items, profiles, banks, added, dollars, verified])

  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  useEffect(() => {
    if (added) setSelectedKey(destinationChoiceKey(added))
  }, [added])
  const selected =
    saved.find((choice) => destinationChoiceKey(choice) === selectedKey) ?? saved[0] ?? null

  const loading =
    !unlocked || (bridgeShown && verified && destinations.status === 'loading' && !saved.length)

  const onContinue = () => {
    if (!selected) return
    navigate(Screens.WithdrawMethod, { draft: { ...draft, destination: selected } })
  }

  const addKey = () => navigate(Screens.WithdrawAddBreBKey, { draft })
  const addAccount = () => navigate(Screens.WithdrawBankAccount, { draft, step: 'bank' })
  // One link for both kinds: it opens the same choice as the first time. From Dollars only a
  // key can be added, so it goes straight there.
  const accountAllowed = !dollars && p2pShown
  const addNewDestination = () =>
    accountAllowed ? navigate(Screens.WithdrawDestination, { draft, addNew: true }) : addKey()

  if (unlockStatus === 'cancelled') {
    return (
      <RampPinCancelled
        title={t('rampWithdraw.pinCancelled.title')}
        body={t('rampWithdraw.pinCancelled.body')}
        onRetry={retryUnlock}
        testID="WithdrawDestination/PinCancelled"
      />
    )
  }

  if (addNew || (!loading && saved.length === 0)) {
    return (
      <Screen edges={['bottom']} padding={0}>
        <ScrollView contentContainerStyle={styles.content}>
          <RampStepBadge action="withdraw" step={{ step: 2, total: 4 }} />
          <Text style={styles.title}>{t('rampWithdraw.dest.title')}</Text>
          <Text style={styles.subtitle}>{t('rampWithdraw.dest.subtitleFirst')}</Text>
          <OptionRow
            icon={<Phone color={Colors.primary} size={20} />}
            title={t('rampWithdraw.dest.myKey')}
            body={t('rampWithdraw.dest.myKeyBody')}
            onPress={addKey}
            testID="WithdrawDestination/MyKey"
          />
          <OptionRow
            icon={<Wallet color={Colors.primary} size={20} />}
            title={t('rampWithdraw.dest.myAccount')}
            body={
              dollars
                ? t('rampWithdraw.dest.dollarsKeyOnly')
                : bridgeShown
                  ? t('rampWithdraw.dest.myAccountOnlyP2P')
                  : t('rampWithdraw.dest.myAccountBody')
            }
            onPress={addAccount}
            disabled={dollars || !p2pShown}
            testID="WithdrawDestination/MyAccount"
          />
        </ScrollView>
      </Screen>
    )
  }

  return (
    <Screen edges={['bottom']} padding={0}>
      <ScrollView contentContainerStyle={styles.content}>
        <RampStepBadge action="withdraw" step={{ step: 2, total: 4 }} />
        <Text style={styles.title}>{t('rampWithdraw.dest.title')}</Text>
        {dollars ? (
          <Text style={styles.subtitle}>{t('rampWithdraw.dest.dollarsKeyOnly')}</Text>
        ) : (
          <View style={styles.titleGap} />
        )}
        <View accessibilityRole="radiogroup" style={styles.list}>
          {saved.map((choice) => {
            const key = destinationChoiceKey(choice)
            const isSelected = !!selected && destinationChoiceKey(selected) === key
            return (
              <Touchable
                key={key}
                onPress={() => setSelectedKey(key)}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected }}
                style={[styles.savedRow, isSelected && styles.savedRowSelected]}
                testID={`WithdrawDestination/Saved/${key}`}
              >
                <>
                  <View style={[styles.radio, isSelected && styles.radioSelected]} />
                  <View style={styles.rowText}>
                    <Text style={styles.rowTitle} numberOfLines={2}>
                      {choiceTitle(t, choice)}
                    </Text>
                    <Text style={styles.rowBody} numberOfLines={2}>
                      {choiceSub(t, choice, bridgeShown)}
                    </Text>
                  </View>
                </>
              </Touchable>
            )
          })}
        </View>
        <TextButton
          onPress={addNewDestination}
          style={styles.addAnother}
          containerStyle={styles.addAnotherContainer}
          testID="WithdrawDestination/AddNew"
        >
          {`+ ${t(accountAllowed ? 'rampWithdraw.dest.addNew' : 'rampWithdraw.dest.addAnother')}`}
        </TextButton>
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('continue')}
          onPress={onContinue}
          disabled={!selected}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="WithdrawDestination/Continue"
        />
      </StickyCtaBottom>
    </Screen>
  )
}

function choiceTitle(t: TFunction, choice: WithdrawDestinationChoice) {
  switch (choice.kind) {
    case 'direct_key':
      return choice.keyMasked
    case 'p2p_key':
      return maskBreBKey(choice.key)
    case 'p2p_account':
      return t('rampWithdraw.dest.accountTitle', {
        type: t(
          choice.accountType === 'checking'
            ? 'rampWithdraw.dest.checkingShort'
            : 'rampWithdraw.dest.savingsShort'
        ),
        last4: choice.accountNumber.slice(-4),
      })
  }
}

function choiceSub(t: TFunction, choice: WithdrawDestinationChoice, directShown: boolean) {
  if (choice.kind === 'p2p_account') {
    // Rampa Externa pays only to Bre-B keys: say so here instead of on step 3.
    return directShown
      ? t('rampWithdraw.dest.accountSubOnlyP2P')
      : t('rampWithdraw.dest.accountSub', { bank: choice.bankName ?? '' })
  }
  return choice.bankName
    ? t('rampWithdraw.dest.keySub', { bank: choice.bankName })
    : t('rampWithdraw.dest.keySubNoBank')
}

function OptionRow({
  icon,
  title,
  body,
  onPress,
  disabled,
  testID,
}: {
  icon: React.ReactNode
  title: string
  body: string
  onPress: () => void
  disabled?: boolean
  testID: string
}) {
  return (
    <Touchable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={[styles.option, disabled && styles.optionDisabled]}
      testID={testID}
    >
      <>
        <View style={styles.optionIcon}>{icon}</View>
        <View style={styles.rowText}>
          <Text style={[styles.rowTitle, disabled && styles.disabledText]}>{title}</Text>
          <Text style={styles.rowBody}>{body}</Text>
        </View>
        {disabled ? null : <ForwardChevron color={Colors.gray4} />}
      </>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
  },
  title: { ...typeScale.titleMedium, color: Colors.black },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    marginTop: Spacing.Smallest8,
    marginBottom: Spacing.Regular16,
  },
  list: { gap: Spacing.Smallest8 },
  titleGap: { height: Spacing.Regular16 },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 64,
    paddingHorizontal: Spacing.Regular16,
    borderRadius: Spacing.Small12,
    borderWidth: 1,
    borderColor: Colors.gray2,
  },
  savedRowSelected: { borderColor: Colors.primary },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: Colors.gray4,
  },
  radioSelected: { borderColor: Colors.primary, borderWidth: 6 },
  rowText: { flex: 1 },
  rowTitle: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  rowBody: { ...typeScale.bodySmall, color: Colors.gray4 },
  addAnother: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  addAnotherContainer: { minHeight: 44, justifyContent: 'center', marginTop: Spacing.Smallest8 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 64,
    padding: Spacing.Regular16,
    borderRadius: Spacing.Small12,
    borderWidth: 1,
    borderColor: Colors.gray2,
    marginBottom: Spacing.Small12,
  },
  optionDisabled: { backgroundColor: Colors.gray1 },
  optionIcon: { width: 24, alignItems: 'center' },
  disabledText: { color: Colors.gray4 },
})
