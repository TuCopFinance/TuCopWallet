import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import ChooserRow from 'src/fiatExchanges/ChooserRow'
import DownArrowIcon from 'src/icons/navigation/DownArrowIcon'
import Clipboard from 'src/icons/ui/Clipboard'
import User from 'src/icons/user/User'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import {
  getDocumentAutoCapitalize,
  getDocumentKeyboardType,
  isValidDocument,
  MAX_DOCUMENT_LENGTH,
  sanitizeDocument,
} from 'src/tucopramp/limits'
import { toTitleCase } from 'src/tucopramp/nameFormat'
import { PickerModal } from 'src/tucopramp/PickerModal'
import { HolderDocumentType, P2POrderSideRequest } from 'src/tucopramp/types'
import {
  isValidFullName,
  MAX_FULL_NAME_LENGTH,
  normalizeFullName,
  sanitizeFullName,
} from 'src/tucopramp/validation'

export type AccountOwner = 'own' | 'third_party'
// Buy: the bank account that pays. Sell: the account or key that receives.
export type AccountOwnerDirection = 'buy' | 'sell'
// One question per screen: who owns the account, then why they pay or receive through it.
export type HolderPart = 'who' | 'why'

export interface HolderForm {
  fullName: string
  documentType: HolderDocumentType
  documentNumber: string
  reason: string
}

export const EMPTY_HOLDER: HolderForm = {
  fullName: '',
  documentType: 'CC',
  documentNumber: '',
  reason: '',
}

export const HOLDER_REASON_MIN = 3
export const HOLDER_REASON_MAX = 200
const HOLDER_DOCUMENT_TYPES: HolderDocumentType[] = ['CC', 'CE']

export function holderReasonValid(reason: string): boolean {
  const length = reason.trim().length
  return length >= HOLDER_REASON_MIN && length <= HOLDER_REASON_MAX
}

// The client's own document as the holder is refused upstream (holder_is_client).
export function holderIsClient(
  holder: HolderForm,
  client: { documentType: string; documentNumber: string }
): boolean {
  return (
    !!client.documentNumber.trim() &&
    holder.documentType === client.documentType &&
    holder.documentNumber.trim() === client.documentNumber.trim()
  )
}

export function holderWhoValid(holder: HolderForm): boolean {
  return (
    isValidFullName(holder.fullName) && isValidDocument(holder.documentType, holder.documentNumber)
  )
}

export function holderFormValid(holder: HolderForm): boolean {
  return holderWhoValid(holder) && holderReasonValid(holder.reason)
}

export function holderPartCanContinue(
  part: HolderPart,
  holder: HolderForm,
  client: { documentType: string; documentNumber: string }
): boolean {
  if (part === 'why') return holderReasonValid(holder.reason)
  return holderWhoValid(holder) && !holderIsClient(holder, client)
}

export function orderSide(owner: AccountOwner, holder: HolderForm): P2POrderSideRequest {
  if (owner === 'own') return { ownership: 'own' }
  return {
    ownership: 'third_party',
    holder: {
      full_name: normalizeFullName(holder.fullName),
      document_type: holder.documentType,
      document_number: holder.documentNumber.trim(),
      reason: holder.reason.trim(),
    },
  }
}

export function OwnerChoiceStep({
  direction,
  onChoose,
  testID,
}: {
  direction: AccountOwnerDirection
  onChoose: (owner: AccountOwner) => void
  testID: string
}) {
  const { t } = useTranslation()
  return (
    <View testID={testID} style={styles.choices}>
      <Text style={styles.stepTitle}>{t(`tucopramp.accountOwner.${direction}.title`)}</Text>
      <ChooserRow
        testID={`${testID}/own`}
        icon={<User color={Colors.primary} size={20} />}
        headline={t('tucopramp.accountOwner.own')}
        body={t(`tucopramp.accountOwner.${direction}.ownLine`)}
        onPress={() => onChoose('own')}
      />
      <ChooserRow
        testID={`${testID}/third_party`}
        icon={<Clipboard color={Colors.primary} size={20} />}
        headline={t('tucopramp.accountOwner.thirdParty')}
        body={t(`tucopramp.accountOwner.${direction}.thirdPartyLine`)}
        onPress={() => onChoose('third_party')}
      />
    </View>
  )
}

export function HolderStep({
  direction,
  part,
  holder,
  onChange,
  client,
  testID,
}: {
  direction: AccountOwnerDirection
  part: HolderPart
  holder: HolderForm
  onChange: (holder: HolderForm) => void
  client: { documentType: string; documentNumber: string }
  testID: string
}) {
  const { t } = useTranslation()
  const [docTypePickerOpen, setDocTypePickerOpen] = useState(false)
  const nameValid = isValidFullName(holder.fullName)
  const documentValid = isValidDocument(holder.documentType, holder.documentNumber)
  const isClient = holderIsClient(holder, client)
  const reasonValid = holderReasonValid(holder.reason)
  const set = (patch: Partial<HolderForm>) => onChange({ ...holder, ...patch })

  if (part === 'why') {
    return (
      <View testID={testID}>
        <Text style={styles.stepTitle}>{t(`tucopramp.accountOwner.${direction}.reasonLabel`)}</Text>
        <TextInput
          style={[styles.input, styles.reasonInput]}
          multiline
          numberOfLines={2}
          value={holder.reason}
          onChangeText={(v) => set({ reason: v })}
          maxLength={HOLDER_REASON_MAX}
          accessibilityLabel={t(`tucopramp.accountOwner.${direction}.reasonLabel`) ?? undefined}
          testID={`${testID}/reason`}
        />
        {holder.reason.length > 0 && !reasonValid ? (
          <Text style={styles.helperError}>{t('tucopramp.accountOwner.errors.reasonLength')}</Text>
        ) : (
          <Text style={styles.helper}>{t('tucopramp.accountOwner.holder.reasonHelper')}</Text>
        )}
      </View>
    )
  }

  return (
    <View testID={testID}>
      <Text style={styles.stepTitle}>{t('tucopramp.accountOwner.holder.title')}</Text>
      <Text style={styles.helper}>{t('tucopramp.accountOwner.holder.subtitle')}</Text>

      <Text style={styles.label}>{t('tucopramp.accountOwner.holder.nameLabel')}</Text>
      <TextInput
        style={styles.input}
        autoCapitalize="words"
        autoCorrect={false}
        value={holder.fullName}
        onChangeText={(v) => set({ fullName: toTitleCase(sanitizeFullName(v)) })}
        maxLength={MAX_FULL_NAME_LENGTH}
        testID={`${testID}/name`}
      />
      {holder.fullName.trim().length > 0 && !nameValid ? (
        <Text style={styles.helperError} testID={`${testID}/name-error`}>
          {t('tucopramp.accountOwner.errors.fullNameIncomplete')}
        </Text>
      ) : (
        <Text style={styles.helper}>{t('tucopramp.accountOwner.holder.nameHelper')}</Text>
      )}

      <Text style={styles.label}>{t('tucopramp.accountOwner.holder.documentTypeLabel')}</Text>
      <TouchableOpacity
        style={styles.pickerTouchable}
        onPress={() => setDocTypePickerOpen(true)}
        accessibilityRole="button"
        testID={`${testID}/doc-type`}
      >
        <Text style={styles.pickerValue}>
          {t(`tucopramp.accountOwner.holder.documentType.${holder.documentType}`)}
        </Text>
        <DownArrowIcon color={Colors.accent} strokeWidth={2} />
      </TouchableOpacity>

      <Text style={styles.label}>{t('tucopramp.accountOwner.holder.documentNumberLabel')}</Text>
      <TextInput
        style={styles.input}
        keyboardType={getDocumentKeyboardType(holder.documentType)}
        autoCapitalize={getDocumentAutoCapitalize(holder.documentType)}
        autoCorrect={false}
        value={holder.documentNumber}
        onChangeText={(v) => set({ documentNumber: sanitizeDocument(holder.documentType, v) })}
        maxLength={MAX_DOCUMENT_LENGTH}
        testID={`${testID}/document`}
      />
      {isClient ? (
        <Text style={styles.helperError} testID={`${testID}/is-client`}>
          {t('tucopramp.accountOwner.errors.holderIsClient')}
        </Text>
      ) : holder.documentNumber.length > 0 && !documentValid ? (
        <Text style={styles.helperError}>
          {t(`tucopramp.documentInvalid.${holder.documentType}`)}
        </Text>
      ) : (
        <Text style={styles.helper}>{t('tucopramp.accountOwner.holder.documentNumberHelper')}</Text>
      )}

      <PickerModal<HolderDocumentType>
        visible={docTypePickerOpen}
        title={t('tucopramp.accountOwner.holder.documentTypeLabel')}
        options={HOLDER_DOCUMENT_TYPES.map((value) => ({
          value,
          label: t(`tucopramp.accountOwner.holder.documentType.${value}`),
        }))}
        selectedValue={holder.documentType}
        testIdPrefix={`${testID}/doc-type-option`}
        onClose={() => setDocTypePickerOpen(false)}
        onSelect={(value) => {
          setDocTypePickerOpen(false)
          set({
            documentType: value,
            documentNumber: sanitizeDocument(value, holder.documentNumber),
          })
        }}
      />
    </View>
  )
}

// Lives outside the step's ScrollView, so Continuar stays on screen at every phone size.
export function HolderFooter({
  part,
  holder,
  client,
  onContinue,
  testID,
}: {
  part: HolderPart
  holder: HolderForm
  client: { documentType: string; documentNumber: string }
  onContinue: () => void
  testID: string
}) {
  const { t } = useTranslation()
  const canContinue = holderPartCanContinue(part, holder, client)
  return (
    <StickyCtaBottom testID={`${testID}/footer`}>
      <Button
        text={t('continue')}
        onPress={() => canContinue && onContinue()}
        size={BtnSizes.FULL}
        type={BtnTypes.PRIMARY}
        disabled={!canContinue}
        testID={`${testID}/continue`}
      />
    </StickyCtaBottom>
  )
}

const styles = StyleSheet.create({
  choices: {
    gap: Spacing.Small12,
  },
  stepTitle: { ...typeScale.titleSmall, color: Colors.black, marginBottom: Spacing.Small12 },
  label: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.gray4,
    marginTop: Spacing.Regular16,
    marginBottom: Spacing.Smallest8,
  },
  input: {
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: 8,
    padding: Spacing.Small12,
    ...typeScale.bodyMedium,
    color: Colors.black,
    minHeight: 44,
  },
  reasonInput: {
    minHeight: 64,
    textAlignVertical: 'top',
  },
  helper: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: Spacing.Smallest8,
  },
  helperError: {
    ...typeScale.bodySmall,
    color: Colors.errorDark,
    marginTop: Spacing.Smallest8,
  },
  pickerTouchable: {
    padding: Spacing.Small12,
    borderColor: Colors.gray2,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  pickerValue: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    flexShrink: 1,
  },
})
