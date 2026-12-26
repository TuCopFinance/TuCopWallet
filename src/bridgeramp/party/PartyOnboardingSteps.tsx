import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Linking, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import { v4 as uuidv4 } from 'uuid'
import { createBridgeRampParty } from 'src/bridgeramp/saga'
import { bridgeRampPartySelector } from 'src/bridgeramp/selectors'
import { withSupportCode } from 'src/bridgeramp/supportCode'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import TextButton from 'src/components/TextButton'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { PickerModal } from 'src/tucopramp/PickerModal'
import {
  DOCUMENT_TYPES,
  DocumentType,
  isValidDocument,
  sanitizeDocument,
} from 'src/tucopramp/limits'
import { userProfileSelector } from 'src/tucopramp/selectors'
import { serviceErrorCopy } from 'src/tucopramp/serviceErrors'
import { BRIDGE_RAMP_KYC_REDIRECT_URL } from 'src/web3/networkConfig'

// Version of the consent text the user accepts in the onboarding form. Bump
// when `bridgeramp.onboarding.consent` changes; TuCOPRamp records it per app.
const BRIDGE_RAMP_CONSENT_VERSION = '2026-10-10'
const TUCOP_TERMS_URL = 'https://tucop.xyz/terminos-y-condiciones/'

// TuCOPRamp parties take CC, CE, NUIP and PAS for a person: NIT is a business
// document and PPT is accepted on P2P only.
type IndividualDocumentType = Exclude<DocumentType, 'NIT' | 'PPT'>
const INDIVIDUAL_DOCUMENT_TYPES = DOCUMENT_TYPES.filter(
  (d): d is IndividualDocumentType => d !== 'NIT' && d !== 'PPT'
)

// CC and NUIP are issued only to Colombians, so they also settle the
// nationality; for CE and passports it is left for the verification to read.
const COLOMBIAN_ONLY_DOCUMENTS: ReadonlySet<IndividualDocumentType> = new Set(['CC', 'NUIP'])

// Server refusals that point at the document: the notice offers to go back to
// that step instead of leaving the user to guess which field was wrong.
const DOCUMENT_ERROR_CODES: ReadonlySet<string> = new Set([
  'invalid_document',
  'invalid_country',
  'invalid_nationality',
])

// Letters (with Spanish accents), spaces, apostrophes, hyphens and dots, as on
// an ID. Unicode property escapes are avoided on purpose for older Hermes.
const NAME_PATTERN = /^[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F' .-]+$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const ONBOARDING_STEPS = 3
export type OnboardingStep = 1 | 2 | 3

const nameOk = (value: string) => NAME_PATTERN.test(value.trim())
const cleanName = (value: string) => value.trim().replace(/\s+/g, ' ')

interface Props {
  // Badge text per step; defaults to "Rampa Externa · Paso n de 3".
  stepLabel?: (step: OnboardingStep) => string
}

// Creates the party on TuCOPRamp for this wallet, one question per screen:
// names, identity document, then email and consent. Submitting dispatches
// createBridgeRampParty (PIN first); PartySection follows the result.
export default function PartyOnboardingSteps({ stepLabel }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const party = useSelector(bridgeRampPartySelector)
  // Prefill from the P2P TuCOP profile when the user already has one; the
  // document number is never echoed by the server, so it is always typed.
  const tucopRampProfile = useSelector(userProfileSelector)

  const [step, setStep] = useState<OnboardingStep>(1)
  const [firstNames, setFirstNames] = useState('')
  const [lastNames, setLastNames] = useState('')
  const [documentType, setDocumentType] = useState<IndividualDocumentType>(
    INDIVIDUAL_DOCUMENT_TYPES.find((d) => d === tucopRampProfile?.document_type) ?? 'CC'
  )
  const [documentNumber, setDocumentNumber] = useState('')
  const [email, setEmail] = useState(tucopRampProfile?.primary_email ?? '')
  const [consent, setConsent] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)

  const submitting = party.onboarding.status === 'submitting'
  const firstNamesBad = firstNames.trim().length > 0 && !nameOk(firstNames)
  const lastNamesBad = lastNames.trim().length > 0 && !nameOk(lastNames)
  const namesValid = nameOk(firstNames) && nameOk(lastNames)
  const documentValid = isValidDocument(documentType, documentNumber)
  const emailValid = EMAIL_PATTERN.test(email.trim())
  const canSubmit = namesValid && documentValid && emailValid && consent && !submitting

  const onSubmit = () => {
    if (!canSubmit) return
    dispatch(
      createBridgeRampParty({
        request: {
          type: 'individual',
          country: 'COL',
          first_names: cleanName(firstNames),
          last_names: cleanName(lastNames),
          ...(COLOMBIAN_ONLY_DOCUMENTS.has(documentType) ? { nationality: 'COL' } : {}),
          document_type: documentType,
          document_number: documentNumber,
          email: email.trim(),
          consent: {
            version: BRIDGE_RAMP_CONSENT_VERSION,
            accepted_at: new Date().toISOString(),
          },
          redirect_url: BRIDGE_RAMP_KYC_REDIRECT_URL,
        },
        idempotencyKey: uuidv4(),
      })
    )
  }

  const errorCode = party.onboarding.status === 'error' ? party.onboarding.errorCode : null
  const badge = stepLabel
    ? stepLabel(step)
    : t('bridgeramp.onboarding.stepBadge', { step, total: ONBOARDING_STEPS })

  return (
    <View style={styles.container} testID="bridgeramp-party-onboarding">
      <View>
        <View style={styles.badge} testID="bridgeramp-onboarding-step">
          <Text style={styles.badgeText}>{badge}</Text>
        </View>

        {step === 1 && (
          <View testID="bridgeramp-onboarding-step-name">
            <Text style={styles.title}>{t('bridgeramp.onboarding.nameTitle')}</Text>
            <Text style={styles.body}>{t('bridgeramp.onboarding.nameBody')}</Text>
            <Text style={styles.label}>{t('bridgeramp.onboarding.firstNames')}</Text>
            <TextInput
              style={[styles.input, firstNamesBad && styles.inputError]}
              value={firstNames}
              onChangeText={setFirstNames}
              autoCapitalize="words"
              autoCorrect={false}
              autoFocus
              textContentType="givenName"
              testID="bridgeramp-onboarding-first-names"
            />
            {firstNamesBad && (
              <Text style={styles.helperError} testID="bridgeramp-onboarding-first-names-error">
                {t('bridgeramp.onboarding.nameInvalid')}
              </Text>
            )}
            <Text style={[styles.label, styles.fieldGap]}>
              {t('bridgeramp.onboarding.lastNames')}
            </Text>
            <TextInput
              style={[styles.input, lastNamesBad && styles.inputError]}
              value={lastNames}
              onChangeText={setLastNames}
              autoCapitalize="words"
              autoCorrect={false}
              textContentType="familyName"
              testID="bridgeramp-onboarding-last-names"
            />
            {lastNamesBad && (
              <Text style={styles.helperError} testID="bridgeramp-onboarding-last-names-error">
                {t('bridgeramp.onboarding.nameInvalid')}
              </Text>
            )}
          </View>
        )}

        {step === 2 && (
          <View testID="bridgeramp-onboarding-step-document">
            <Text style={styles.title}>{t('bridgeramp.onboarding.documentTitle')}</Text>
            <Text style={styles.label}>{t('tucopramp.documentTypeLabel')}</Text>
            <TouchableOpacity
              style={styles.input}
              onPress={() => setPickerOpen(true)}
              accessibilityRole="button"
              testID="bridgeramp-onboarding-doctype"
            >
              <Text style={styles.pickerValue}>{t(`tucopramp.documentType.${documentType}`)}</Text>
            </TouchableOpacity>
            <Text style={styles.helper}>{t('bridgeramp.onboarding.foreignerHint')}</Text>
            <PickerModal<IndividualDocumentType>
              visible={pickerOpen}
              title={t('tucopramp.documentType.pickerTitle')}
              options={INDIVIDUAL_DOCUMENT_TYPES.map((value) => ({
                value,
                label: t(`tucopramp.documentType.${value}`),
              }))}
              selectedValue={documentType}
              testIdPrefix="bridgeramp-onboarding-doctype-option"
              onClose={() => setPickerOpen(false)}
              onSelect={(value) => {
                setDocumentType(value)
                setDocumentNumber(sanitizeDocument(value, documentNumber))
                setPickerOpen(false)
              }}
            />
            <Text style={[styles.label, styles.fieldGap]}>{t('tucopramp.documentValueLabel')}</Text>
            <TextInput
              style={[
                styles.input,
                documentNumber.length > 0 && !documentValid && styles.inputError,
              ]}
              value={documentNumber}
              onChangeText={(raw) => setDocumentNumber(sanitizeDocument(documentType, raw))}
              autoCapitalize="characters"
              autoCorrect={false}
              keyboardType={documentType === 'PAS' ? 'default' : 'number-pad'}
              testID="bridgeramp-onboarding-document"
            />
            {/* The rule shows before typing and turns red once the number breaks it. */}
            <Text
              style={
                documentNumber.length > 0 && !documentValid ? styles.helperError : styles.helper
              }
              testID="bridgeramp-onboarding-document-rule"
            >
              {t(`tucopramp.documentInvalid.${documentType}`)}
            </Text>
          </View>
        )}

        {step === 3 && (
          <View testID="bridgeramp-onboarding-step-email">
            <Text style={styles.title}>{t('bridgeramp.onboarding.emailTitle')}</Text>
            <Text style={styles.label}>{t('bridgeramp.onboarding.email')}</Text>
            <TextInput
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="emailAddress"
              editable={!submitting}
              testID="bridgeramp-onboarding-email"
            />
            <Text style={styles.helper}>{t('bridgeramp.onboarding.emailHelper')}</Text>

            <TouchableOpacity
              style={styles.consentRow}
              onPress={() => setConsent((v) => !v)}
              disabled={submitting}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: consent, disabled: submitting }}
              testID="bridgeramp-onboarding-consent"
            >
              <View style={[styles.consentCheckbox, consent && styles.consentCheckboxChecked]}>
                {consent && <Text style={styles.consentCheckmark}>{'\u2713'}</Text>}
              </View>
              <View style={styles.consentTextBlock}>
                <Text style={styles.consentLabel}>{t('bridgeramp.onboarding.consent')}</Text>
                <Text
                  style={styles.consentLink}
                  onPress={() => {
                    Linking.openURL(TUCOP_TERMS_URL).catch(() => undefined)
                  }}
                  testID="bridgeramp-onboarding-terms"
                >
                  {t('tucopramp.consent.linkText')}
                </Text>
              </View>
            </TouchableOpacity>

            {!!errorCode && (
              <InLineNotification
                variant={NotificationVariant.Error}
                description={withSupportCode(
                  t,
                  serviceErrorCopy(t, errorCode) ??
                    t(`bridgeramp.onboarding.error.${errorCode}`, {
                      defaultValue: t('bridgeramp.onboarding.error.generic', { code: errorCode }),
                    }),
                  party.onboarding.errorRequestId
                )}
                ctaLabel={
                  DOCUMENT_ERROR_CODES.has(errorCode)
                    ? t('bridgeramp.onboarding.fixDocument')
                    : undefined
                }
                onPressCta={DOCUMENT_ERROR_CODES.has(errorCode) ? () => setStep(2) : undefined}
                style={styles.notice}
                testID="bridgeramp-onboarding-error"
              />
            )}
          </View>
        )}
      </View>

      <View style={styles.footer}>
        {step < 3 ? (
          <Button
            text={t('bridgeramp.onboarding.next')}
            onPress={() => setStep((step + 1) as OnboardingStep)}
            disabled={step === 1 ? !namesValid : !documentValid}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="bridgeramp-onboarding-next"
          />
        ) : (
          <Button
            text={t('bridgeramp.onboarding.submitCta')}
            onPress={onSubmit}
            disabled={!canSubmit}
            showLoading={submitting}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="bridgeramp-onboarding-submit"
          />
        )}
        {step > 1 && !submitting && (
          <TextButton
            onPress={() => setStep((step - 1) as OnboardingStep)}
            style={styles.back}
            containerStyle={styles.backContainer}
            testID="bridgeramp-onboarding-back"
          >
            {t('bridgeramp.onboarding.back')}
          </TextButton>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  // Grows to the screen when the parent lets it, so the button sits at the bottom.
  container: { flexGrow: 1, justifyContent: 'space-between', marginBottom: Spacing.Regular16 },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: Colors.gray1,
    borderRadius: Spacing.Small12,
    paddingHorizontal: Spacing.Small12,
    paddingVertical: Spacing.Tiny4,
    marginBottom: Spacing.Regular16,
  },
  badgeText: { ...typeScale.labelSemiBoldSmall, color: Colors.primary },
  title: { ...typeScale.titleSmall, color: Colors.black, marginBottom: Spacing.Smallest8 },
  body: { ...typeScale.bodyMedium, color: Colors.gray4, marginBottom: Spacing.Regular16 },
  label: { ...typeScale.labelSmall, color: Colors.gray4, marginBottom: Spacing.Smallest8 },
  input: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: Spacing.Smallest8,
    padding: Spacing.Small12,
  },
  inputError: { borderColor: Colors.error },
  fieldGap: { marginTop: Spacing.Regular16 },
  helper: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Smallest8 },
  helperError: { ...typeScale.bodySmall, color: Colors.error, marginTop: Spacing.Smallest8 },
  pickerValue: { ...typeScale.bodyMedium, color: Colors.black },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: Spacing.Regular16 },
  consentCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: Colors.gray3,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: Spacing.Small12,
  },
  consentCheckboxChecked: { backgroundColor: Colors.black, borderColor: Colors.black },
  consentCheckmark: { ...typeScale.labelSmall, color: Colors.white },
  consentTextBlock: { flex: 1 },
  consentLabel: { ...typeScale.bodySmall, color: Colors.black },
  consentLink: { ...typeScale.labelSmall, color: Colors.accent, marginTop: Spacing.Tiny4 },
  notice: { marginTop: Spacing.Regular16 },
  footer: { marginTop: Spacing.Thick24 },
  back: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  backContainer: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
})
