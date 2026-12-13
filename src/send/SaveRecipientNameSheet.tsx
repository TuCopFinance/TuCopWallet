import { BottomSheetTextInput } from '@gorhom/bottom-sheet'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SendEvents } from 'src/analytics/Events'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import FullAddress from 'src/components/FullAddress'
import { useDispatch } from 'src/redux/hooks'
import { recipientSaved } from 'src/send/actions'
import { MAX_SAVED_RECIPIENT_NAME_LENGTH } from 'src/send/reducers'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  forwardedRef: React.RefObject<BottomSheetModalRefType>
  address: string
  initialName?: string
  onSaved?: (name: string) => void
}

export default function SaveRecipientNameSheet({
  forwardedRef,
  address,
  initialName,
  onSaved,
}: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const [name, setName] = useState(initialName ?? '')

  useEffect(() => {
    setName(initialName ?? '')
  }, [initialName, address])

  const trimmed = name.trim()

  const onSave = () => {
    if (!trimmed) {
      return
    }
    dispatch(recipientSaved(address, trimmed))
    AppAnalytics.track(SendEvents.send_recipient_saved, { isRename: !!initialName })
    forwardedRef.current?.dismiss()
    onSaved?.(trimmed)
  }

  return (
    <BottomSheet
      forwardedRef={forwardedRef}
      title={t('sendFlow.success.saveName')}
      testId="SaveRecipientNameSheet"
    >
      <View style={styles.content}>
        <Text style={styles.label}>{t('sendFlow.saveName.label')}</Text>
        <BottomSheetTextInput
          value={name}
          onChangeText={setName}
          autoCapitalize="words"
          autoCorrect={false}
          maxLength={MAX_SAVED_RECIPIENT_NAME_LENGTH}
          style={styles.input}
          accessibilityLabel={t('sendFlow.saveName.label') ?? undefined}
          testID="SaveRecipientNameSheet/Input"
        />
        <Text style={styles.helper}>{t('sendFlow.saveName.helper')}</Text>
        <Text style={styles.label}>{t('sendFlow.saveName.address')}</Text>
        <FullAddress address={address} />
        <View style={styles.buttons}>
          <Button
            text={t('save')}
            onPress={onSave}
            disabled={!trimmed}
            size={BtnSizes.FULL}
            testID="SaveRecipientNameSheet/Save"
          />
          <Button
            text={t('cancel')}
            onPress={() => forwardedRef.current?.dismiss()}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="SaveRecipientNameSheet/Cancel"
          />
        </View>
      </View>
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  content: {
    gap: Spacing.Smallest8,
  },
  label: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.gray4,
    marginTop: Spacing.Smallest8,
  },
  input: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: 8,
    paddingHorizontal: Spacing.Regular16,
    minHeight: 48,
  },
  helper: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  buttons: {
    gap: Spacing.Smallest8,
    marginTop: Spacing.Regular16,
  },
})
