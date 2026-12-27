import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FlatList, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import SearchInput from 'src/components/SearchInput'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import KeyboardAwareScrollView from 'src/components/KeyboardAwareScrollView'
import KeyboardSpacer from 'src/components/KeyboardSpacer'
import Touchable from 'src/components/Touchable'
import RampStepBadge from 'src/fiatExchanges/RampStepBadge'
import { popToScreen, pushToStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { fetchBanks } from 'src/tucopramp/saga'
import { banksSelector, userProfileSelector } from 'src/tucopramp/selectors'
import {
  MAX_ACCOUNT_NUMBER_LENGTH,
  isValidBankAccountNumber,
  sanitizeDigits,
} from 'src/tucopramp/validation'

type Props = NativeStackScreenProps<StackParamList, Screens.WithdrawBankAccount>

export type WithdrawAccountType = 'savings' | 'checking'
const ACCOUNT_TYPES: WithdrawAccountType[] = ['savings', 'checking']
// The bank list has no failed state of its own: after this long without it, offer a retry.
const BANKS_WAIT_MS = 10_000

// Retirar v5, step 2 of 4: the user's own bank account for TuCOP Ramp P2P, one question per
// screen (s3-29 bank, s3-29b type, s3-29c number). The account is kept in the draft and saved
// on this phone when the P2P order is created, as today.
export default function WithdrawBankAccount({ route }: Props) {
  const { step } = route.params
  if (step === 'type') return <AccountTypeStep {...route.params} />
  if (step === 'number') return <AccountNumberStep {...route.params} />
  return <BankStep {...route.params} />
}

type StepProps = StackParamList[Screens.WithdrawBankAccount]

function BankStep({ draft }: StepProps) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const banks = useSelector(banksSelector)
  const [query, setQuery] = useState('')
  const [waitedTooLong, setWaitedTooLong] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    dispatch(fetchBanks())
    setWaitedTooLong(false)
    const timer = setTimeout(() => setWaitedTooLong(true), BANKS_WAIT_MS)
    return () => clearTimeout(timer)
  }, [attempt])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const list = banks ?? []
    return needle ? list.filter((bank) => bank.display_name.toLowerCase().includes(needle)) : list
  }, [banks, query])

  return (
    <Screen edges={['bottom']} padding={0}>
      <View style={styles.header}>
        <RampStepBadge action="withdraw" step={{ step: 2, total: 4 }} />
        <Text style={styles.title}>{t('rampWithdraw.bank.title')}</Text>
        <SearchInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('rampWithdraw.bank.placeholder') ?? undefined}
          testID="WithdrawBankAccount/Search"
        />
      </View>
      {banks === null ? (
        waitedTooLong ? (
          <View style={styles.header}>
            <InLineNotification
              variant={NotificationVariant.Error}
              description={t('rampWithdraw.bank.loadError')}
              ctaLabel={t('common.retry')}
              onPressCta={() => setAttempt((value) => value + 1)}
              testID="WithdrawBankAccount/LoadError"
            />
          </View>
        ) : (
          <View style={styles.header} testID="WithdrawBankAccount/Loading">
            <SkeletonPlaceholder>
              <View>
                <View style={styles.skeletonRow} />
                <View style={styles.skeletonRow} />
                <View style={styles.skeletonRow} />
              </View>
            </SkeletonPlaceholder>
          </View>
        )
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(bank) => bank.code}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <Text style={styles.empty} testID="WithdrawBankAccount/NoResults">
              {t('tucopramp.bankPickerNoResults')}
            </Text>
          }
          renderItem={({ item }) => (
            <Touchable
              onPress={() =>
                pushToStack(Screens.WithdrawBankAccount, {
                  draft,
                  step: 'type',
                  bankCode: item.code,
                  bankName: item.display_name,
                })
              }
              accessibilityRole="button"
              accessibilityLabel={item.display_name}
              style={styles.bankRow}
              testID={`WithdrawBankAccount/Bank/${item.code}`}
            >
              <Text style={styles.bankName}>{item.display_name}</Text>
            </Touchable>
          )}
        />
      )}
    </Screen>
  )
}

function AccountTypeStep({ draft, bankCode, bankName }: StepProps) {
  const { t } = useTranslation()
  const banks = useSelector(banksSelector)
  const supported = banks?.find((bank) => bank.code === bankCode)?.supported_account_types
  const types = ACCOUNT_TYPES.filter((type) => !supported?.length || supported.includes(type))
  const [selected, setSelected] = useState<WithdrawAccountType | null>(null)

  return (
    <Screen edges={['bottom']} padding={0}>
      <ScrollView contentContainerStyle={styles.content}>
        <RampStepBadge action="withdraw" step={{ step: 2, total: 4 }} />
        <Text style={styles.title}>{t('rampWithdraw.accountType.title')}</Text>
        <Text style={styles.subtitle}>{bankName}</Text>
        <View accessibilityRole="radiogroup" style={styles.radioList}>
          {types.map((type) => {
            const checked = selected === type
            return (
              <Touchable
                key={type}
                onPress={() => setSelected(type)}
                accessibilityRole="radio"
                accessibilityState={{ checked }}
                style={[styles.radioRow, checked && styles.radioRowSelected]}
                testID={`WithdrawBankAccount/Type/${type}`}
              >
                <>
                  <View style={[styles.radio, checked && styles.radioSelected]} />
                  <Text style={styles.bankName}>{t(`tucopramp.accountType_${type}`)}</Text>
                </>
              </Touchable>
            )
          })}
        </View>
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('continue')}
          onPress={() =>
            selected &&
            pushToStack(Screens.WithdrawBankAccount, {
              draft,
              step: 'number',
              bankCode,
              bankName,
              accountType: selected,
            })
          }
          disabled={!selected}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="WithdrawBankAccount/TypeContinue"
        />
      </StickyCtaBottom>
      <KeyboardSpacer />
    </Screen>
  )
}

function AccountNumberStep({ draft, bankCode, bankName, accountType }: StepProps) {
  const { t } = useTranslation()
  const profile = useSelector(userProfileSelector)
  const [number, setNumber] = useState('')
  const [touched, setTouched] = useState(false)
  const valid = isValidBankAccountNumber(number)
  const showError = touched && !!number && !valid

  const onSave = () => {
    setTouched(true)
    if (!valid || !bankCode) return
    popToScreen(Screens.WithdrawDestination, {
      draft,
      // The params merge into the list screen, so "+ agregar" is turned off to show the list.
      addNew: false,
      added: {
        kind: 'p2p_account',
        bankCode,
        bankName: bankName ?? null,
        accountType: accountType ?? null,
        accountNumber: number.trim(),
      },
    })
  }

  return (
    <Screen edges={['bottom']} padding={0}>
      <KeyboardAwareScrollView contentContainerStyle={styles.content}>
        <RampStepBadge action="withdraw" step={{ step: 2, total: 4 }} />
        <Text style={styles.title}>{t('rampWithdraw.accountNumber.title')}</Text>
        <Text style={styles.subtitle}>
          {`${bankName ?? ''} · ${t(`tucopramp.accountType_${accountType ?? 'savings'}`)}`}
        </Text>
        <Text style={styles.label}>{t('tucopramp.accountNumberLabel')}</Text>
        <TextInput
          value={number}
          onChangeText={(text) => setNumber(sanitizeDigits(text, MAX_ACCOUNT_NUMBER_LENGTH))}
          onBlur={() => setTouched(true)}
          keyboardType="number-pad"
          style={[styles.input, showError && styles.inputError]}
          accessibilityLabel={t('tucopramp.accountNumberLabel')}
          testID="WithdrawBankAccount/Number"
        />
        {showError ? (
          <Text
            style={styles.error}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            testID="WithdrawBankAccount/NumberError"
          >
            {t('tucopramp.accountNumberInvalid')}
          </Text>
        ) : (
          <Text style={styles.helper}>{t('rampWithdraw.accountNumber.helper')}</Text>
        )}
        {profile?.full_name ? (
          <View style={styles.holderRow} testID="WithdrawBankAccount/Holder">
            <Text style={styles.helper}>{t('bridgeramp.deposit.holder')}</Text>
            <Text style={styles.bankName}>{profile.full_name}</Text>
          </View>
        ) : null}
      </KeyboardAwareScrollView>
      <StickyCtaBottom>
        <Button
          text={t('rampWithdraw.accountNumber.save')}
          onPress={onSave}
          disabled={!valid}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="WithdrawBankAccount/Save"
        />
      </StickyCtaBottom>
      <KeyboardSpacer />
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    gap: Spacing.Small12,
  },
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
  list: { paddingHorizontal: Spacing.Regular16, paddingBottom: Spacing.Thick24 },
  bankRow: {
    minHeight: 48,
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray2,
  },
  bankName: { ...typeScale.labelMedium, color: Colors.black },
  empty: { ...typeScale.bodyMedium, color: Colors.gray4, marginTop: Spacing.Regular16 },
  skeletonRow: { height: 48, borderRadius: 8, marginBottom: Spacing.Smallest8 },
  radioList: { gap: Spacing.Smallest8 },
  radioRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 56,
    paddingHorizontal: Spacing.Regular16,
    borderRadius: Spacing.Small12,
    borderWidth: 1,
    borderColor: Colors.gray2,
  },
  radioRowSelected: { borderColor: Colors.primary },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: Colors.gray4 },
  radioSelected: { borderColor: Colors.primary, borderWidth: 6 },
  label: { ...typeScale.labelSemiBoldSmall, color: Colors.black, marginBottom: Spacing.Tiny4 },
  input: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    minHeight: 48,
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: Spacing.Small12,
    paddingHorizontal: Spacing.Regular16,
  },
  inputError: { borderColor: Colors.error },
  helper: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  error: { ...typeScale.bodySmall, color: Colors.errorDark, marginTop: Spacing.Smallest8 },
  holderRow: {
    marginTop: Spacing.Thick24,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
})
