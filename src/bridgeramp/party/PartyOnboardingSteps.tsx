import React, { useEffect, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Linking, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import { v4 as uuidv4 } from 'uuid'
import {
  confirmEmailCode,
  EmailCodeProblem,
  emailCodeProblem,
  isEmailVerified,
  normalizeEmail,
  sendEmailCode,
} from 'src/bridgeramp/party/emailCheck'
import { createBridgeRampParty } from 'src/bridgeramp/saga'
import { bridgeRampPartySelector } from 'src/bridgeramp/selectors'
import { withSupportCode } from 'src/bridgeramp/supportCode'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import CodeInput, { CodeInputStatus } from 'src/components/CodeInput'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import StepProgress from 'src/components/StepProgress'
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
import { isIdentityRateLimited, useIdentityLimitLock } from 'src/tucopramp/identityLimit'
import IdentityLimitNotice from 'src/tucopramp/IdentityLimitNotice'
import { serviceErrorCopy } from 'src/tucopramp/serviceErrors'
import { formatHourMinute } from 'src/utils/time'
import ResendButtonWithDelay from 'src/verify/ResendButtonWithDelay'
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
  // The document belongs to an account this wallet is not attached to.
  'party_identity_not_proven',
])

// Letters (with Spanish accents), spaces, apostrophes, hyphens and dots, as on
// an ID. Unicode property escapes are avoided on purpose for older Hermes.
const NAME_PATTERN = /^[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F' .-]+$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const ONBOARDING_STEPS = 4
type OnboardingStep = 1 | 2 | 3 | 4
const EMAIL_CODE_LENGTH = 6
const RESEND_DELAY_MS = 60 * 1000

// A failed check that is not about the code itself (network, server).
type CodeProblem = EmailCodeProblem | { kind: 'notChecked' }

// The code step takes no code while a wait the server set lasts, or for the
// rest of the day once today's codes are used up.
function codeLocked(problem: CodeProblem | null, now = Date.now()): boolean {
  if (!problem) return false
  if (problem.kind === 'dailyLimit') return true
  return problem.kind === 'tooMany' && now < problem.until
}

const nameOk = (value: string) => NAME_PATTERN.test(value.trim())
const cleanName = (value: string) => value.trim().replace(/\s+/g, ' ')

// Creates the party on TuCOPRamp for this wallet, one question per screen:
// names, identity document, email and consent, then a code sent to that
// email. Only a proven email creates the party (createBridgeRampParty, PIN
// first), with the wallet session; PartySection follows the result.
export default function PartyOnboardingSteps() {
  const { t, i18n } = useTranslation()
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
  // The email the code went to; the party is created with this one.
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [sendProblem, setSendProblem] = useState<EmailCodeProblem | null>(null)
  const [refusedEmail, setRefusedEmail] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [checking, setChecking] = useState(false)
  const [codeProblem, setCodeProblem] = useState<CodeProblem | null>(null)
  // The code was right: the account can be created (or retried) without a new code.
  const [codeOk, setCodeOk] = useState(false)
  const sentToRef = useRef<string | null>(null)
  sentToRef.current = sentTo
  const [, setTick] = useState(0)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )

  const submitting = party.onboarding.status === 'submitting'
  const firstNamesBad = firstNames.trim().length > 0 && !nameOk(firstNames)
  const lastNamesBad = lastNames.trim().length > 0 && !nameOk(lastNames)
  const namesValid = nameOk(firstNames) && nameOk(lastNames)
  const documentValid = isValidDocument(documentType, documentNumber)
  const emailValid = EMAIL_PATTERN.test(email.trim())
  const emailRefused = !!refusedEmail && refusedEmail === normalizeEmail(email)
  const canSendCode =
    namesValid && documentValid && emailValid && consent && !emailRefused && !sending && !submitting

  // A retry of the same identity and email keeps the consent time, so the
  // body is the same and platformFetch sends a lost create with its first
  // key. Each tap still gets a new key: the ramp stores final refusals per key.
  const lastCreate = useRef<{ identity: string; acceptedAt: string } | null>(null)

  const submitParty = (verifiedEmail: string) => {
    const identity = {
      type: 'individual' as const,
      country: 'COL' as const,
      first_names: cleanName(firstNames),
      last_names: cleanName(lastNames),
      ...(COLOMBIAN_ONLY_DOCUMENTS.has(documentType) ? { nationality: 'COL' } : {}),
      document_type: documentType,
      document_number: documentNumber,
      email: verifiedEmail,
    }
    const signature = JSON.stringify(identity)
    if (lastCreate.current?.identity !== signature) {
      lastCreate.current = { identity: signature, acceptedAt: new Date().toISOString() }
    }
    dispatch(
      createBridgeRampParty({
        request: {
          ...identity,
          consent: {
            version: BRIDGE_RAMP_CONSENT_VERSION,
            accepted_at: lastCreate.current.acceptedAt,
          },
          redirect_url: BRIDGE_RAMP_KYC_REDIRECT_URL,
        },
        idempotencyKey: uuidv4(),
      })
    )
  }

  const onSendCode = async () => {
    if (!canSendCode) return
    const target = email.trim()
    // Already proven on this device (e.g. back from fixing the document):
    // no new code, which would spend one of the day's codes for nothing.
    if (isEmailVerified(target)) {
      submitParty(target)
      return
    }
    setSending(true)
    setSendProblem(null)
    try {
      await sendEmailCode(target)
      if (!mounted.current) return
      setSentTo(target)
      setCode('')
      setCodeProblem(null)
      setCodeOk(false)
      setStep(4)
    } catch (err) {
      if (!mounted.current) return
      const problem = emailCodeProblem(err)
      if (problem.kind === 'notAllowed') setRefusedEmail(normalizeEmail(target))
      else setSendProblem(problem)
    } finally {
      if (mounted.current) setSending(false)
    }
  }

  const onResend = () => {
    if (!sentTo) return
    setCode('')
    setCodeProblem(null)
    sendEmailCode(sentTo).catch((err) => {
      if (!mounted.current) return
      const problem = emailCodeProblem(err)
      if (problem.kind === 'notAllowed') {
        setRefusedEmail(normalizeEmail(sentTo))
        setStep(3)
      } else {
        setCodeProblem(problem)
      }
    })
  }

  const onChangeEmail = () => {
    setCode('')
    setCodeProblem(null)
    setCodeOk(false)
    setSentTo(null)
    setStep(3)
  }

  // Six digits check the code at once; a good one creates the account.
  useEffect(() => {
    if (step !== 4 || !sentTo || checking || codeOk || code.length !== EMAIL_CODE_LENGTH) return
    if (codeLocked(codeProblem)) return
    const target = sentTo
    setChecking(true)
    setCodeProblem(null)
    confirmEmailCode(target, code).then(
      () => {
        if (!mounted.current) return
        setChecking(false)
        // The person changed the email while this code was checked.
        if (sentToRef.current !== target) return
        setCodeOk(true)
        submitParty(target)
      },
      (err) => {
        if (!mounted.current) return
        setChecking(false)
        if (sentToRef.current !== target) return
        setCode('')
        const problem = emailCodeProblem(err)
        if (problem.kind === 'notAllowed') {
          setRefusedEmail(normalizeEmail(target))
          setStep(3)
        } else if (problem.kind === 'other' || problem.kind === 'notSent') {
          setCodeProblem({ kind: 'notChecked' })
        } else {
          setCodeProblem(problem)
        }
      }
    )
  }, [code])

  // Shows the code step again when a server wait ends.
  useEffect(() => {
    if (codeProblem?.kind !== 'tooMany') return
    const wait = codeProblem.until - Date.now()
    if (wait <= 0) return
    const timer = setTimeout(() => setTick((n) => n + 1), wait + 50)
    return () => clearTimeout(timer)
  }, [codeProblem])

  const problemText = (problem: CodeProblem): string => {
    switch (problem.kind) {
      case 'notChecked':
        return t('bridgeramp.onboarding.codeError.notChecked')
      case 'wrong':
        return t('bridgeramp.onboarding.codeError.wrong')
      case 'tooMany':
        return t('bridgeramp.onboarding.codeError.tooMany', { minutes: problem.minutes })
      case 'dailyLimit':
        return problem.retryAt
          ? t('bridgeramp.onboarding.codeError.dailyLimit', {
              time: formatHourMinute(problem.retryAt, i18n),
            })
          : t('bridgeramp.onboarding.codeError.dailyLimitNoTime')
      case 'notSent':
        return t('bridgeramp.onboarding.codeError.notSent')
      case 'notAllowed':
        return t('bridgeramp.onboarding.emailNotAllowed')
      default:
        return t('bridgeramp.onboarding.codeError.other', { code: problem.code })
    }
  }
  const locked = codeLocked(codeProblem)
  // Only a problem with the code itself marks the boxes; a send or network
  // problem is the red line alone.
  const codeStatus = checking
    ? CodeInputStatus.Processing
    : codeProblem?.kind === 'wrong' || codeProblem?.kind === 'tooMany'
      ? CodeInputStatus.Error
      : CodeInputStatus.Inputting

  const errorCode = party.onboarding.status === 'error' ? party.onboarding.errorCode : null
  const submitLocked = useIdentityLimitLock('party')

  const accountNotice = (
    <>
      {!!errorCode && (
        <InLineNotification
          variant={
            isIdentityRateLimited(errorCode)
              ? NotificationVariant.Warning
              : NotificationVariant.Error
          }
          description={withSupportCode(
            t,
            serviceErrorCopy(t, errorCode) ??
              t(`bridgeramp.onboarding.error.${errorCode}`, {
                defaultValue: t('bridgeramp.onboarding.error.generic', { code: errorCode }),
              }),
            party.onboarding.errorRequestId
          )}
          ctaLabel={
            DOCUMENT_ERROR_CODES.has(errorCode) ? t('bridgeramp.onboarding.fixDocument') : undefined
          }
          onPressCta={DOCUMENT_ERROR_CODES.has(errorCode) ? () => setStep(2) : undefined}
          style={styles.notice}
          testID="bridgeramp-onboarding-error"
        />
      )}
      <IdentityLimitNotice
        group="party"
        hidden={isIdentityRateLimited(errorCode)}
        style={styles.notice}
      />
    </>
  )

  return (
    <View style={styles.container} testID="bridgeramp-party-onboarding">
      <View>
        <StepProgress
          step={step}
          totalSteps={ONBOARDING_STEPS}
          testID="bridgeramp-onboarding-step"
        />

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
              style={[styles.input, emailRefused && styles.inputError]}
              value={email}
              onChangeText={(value) => {
                setEmail(value)
                setSendProblem(null)
              }}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="emailAddress"
              editable={!submitting && !sending}
              testID="bridgeramp-onboarding-email"
            />
            {emailRefused ? (
              <Text style={styles.helperError} testID="bridgeramp-onboarding-email-refused">
                {t('bridgeramp.onboarding.emailNotAllowed')}
              </Text>
            ) : (
              <Text style={styles.helper}>{t('bridgeramp.onboarding.emailHelper')}</Text>
            )}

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

            {!!sendProblem && sendProblem.kind !== 'notAllowed' && (
              <InLineNotification
                variant={NotificationVariant.Error}
                description={problemText(sendProblem)}
                style={styles.notice}
                testID="bridgeramp-onboarding-send-error"
              />
            )}
            {accountNotice}
          </View>
        )}

        {step === 4 && !!sentTo && (
          <View testID="bridgeramp-onboarding-step-code">
            <Text style={styles.title}>{t('bridgeramp.onboarding.codeTitle')}</Text>
            <Text style={styles.body} testID="bridgeramp-onboarding-code-body">
              <Trans
                i18nKey="bridgeramp.onboarding.codeBody"
                values={{ email: sentTo }}
                components={[<Text key="email" style={styles.bold} />]}
              />
            </Text>
            <CodeInput
              autoFocus
              status={codeStatus}
              inputValue={code}
              inputPlaceholder={t('bridgeramp.onboarding.codePlaceholder')}
              onInputChange={(value) =>
                setCode(value.replace(/\D/g, '').slice(0, EMAIL_CODE_LENGTH))
              }
              editable={!locked && !checking && !submitting && !codeOk}
              testID="bridgeramp-onboarding-code"
            />
            {!!codeProblem && (
              <Text style={styles.helperError} testID="bridgeramp-onboarding-code-error">
                {problemText(codeProblem)}
              </Text>
            )}
            {codeOk && !submitting && (
              <Text style={styles.confirmed} testID="bridgeramp-onboarding-email-confirmed">
                {t('bridgeramp.onboarding.emailConfirmed')}
              </Text>
            )}
            {submitting && (
              <Text style={styles.helper} testID="bridgeramp-onboarding-creating">
                {t('bridgeramp.onboarding.creatingAccount')}
              </Text>
            )}
            {!submitting && !checking && (
              <TextButton
                onPress={onChangeEmail}
                style={styles.back}
                containerStyle={styles.linkContainer}
                testID="bridgeramp-onboarding-change-email"
              >
                {t('bridgeramp.onboarding.changeEmail')}
              </TextButton>
            )}
            {!codeOk && (
              <View style={styles.resend}>
                <ResendButtonWithDelay
                  onPress={onResend}
                  // After a code that could not be sent, resend is open at once.
                  delayMs={codeProblem?.kind === 'notSent' ? 0 : RESEND_DELAY_MS}
                  label={t('bridgeramp.onboarding.resendCode')}
                  waitingLabel={(secondsRemaining) =>
                    t('bridgeramp.onboarding.resendIn', { secondsRemaining })
                  }
                  disabled={locked || checking || submitting}
                  testID="bridgeramp-onboarding-resend"
                />
              </View>
            )}
            {!codeOk && (
              <Text style={styles.spam} testID="bridgeramp-onboarding-code-spam">
                {t('bridgeramp.onboarding.codeSpam')}
              </Text>
            )}
            {accountNotice}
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
        ) : step === 3 ? (
          <Button
            text={t('bridgeramp.onboarding.sendCode')}
            onPress={() => {
              onSendCode().catch(() => undefined)
            }}
            disabled={!canSendCode || submitLocked}
            showLoading={sending || submitting}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="bridgeramp-onboarding-submit"
          />
        ) : codeOk ? (
          // Shown when the PIN was cancelled or the account could not be
          // created: the code is spent, so this retries without a new one.
          <Button
            text={t('bridgeramp.onboarding.createAccount')}
            onPress={() => sentTo && submitParty(sentTo)}
            disabled={submitLocked}
            showLoading={submitting}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="bridgeramp-onboarding-create"
          />
        ) : null}
        {step > 1 && step < 4 && !submitting && (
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
  confirmed: { ...typeScale.bodySmall, color: Colors.successDark, marginTop: Spacing.Smallest8 },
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
  bold: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  linkContainer: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  resend: { alignItems: 'flex-start', marginTop: Spacing.Smallest8 },
  spam: { ...typeScale.bodyXSmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
  footer: { marginTop: Spacing.Thick24 },
  back: { ...typeScale.labelSemiBoldMedium, color: Colors.primary },
  backContainer: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
})
