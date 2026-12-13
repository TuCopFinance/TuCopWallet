import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SendEvents } from 'src/analytics/Events'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import FullAddress from 'src/components/FullAddress'
import Touchable from 'src/components/Touchable'
import { useDispatch } from 'src/redux/hooks'
import { recipientRemoved } from 'src/send/actions'
import { SavedRecipient } from 'src/send/reducers'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  forwardedRef: React.RefObject<BottomSheetModalRefType>
  saved: SavedRecipient | null
  onRename: (saved: SavedRecipient) => void
}

export default function SavedRecipientOptionsSheet({ forwardedRef, saved, onRename }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()

  const onPressRename = () => {
    if (!saved) {
      return
    }
    forwardedRef.current?.dismiss()
    onRename(saved)
  }

  const onPressRemove = () => {
    if (!saved) {
      return
    }
    // Only a local label goes away, so no second confirmation.
    dispatch(recipientRemoved(saved.address))
    AppAnalytics.track(SendEvents.send_recipient_removed)
    forwardedRef.current?.dismiss()
  }

  return (
    <BottomSheet
      forwardedRef={forwardedRef}
      title={saved?.name}
      testId="SavedRecipientOptionsSheet"
    >
      {!!saved && <FullAddress address={saved.address} />}
      <View style={styles.rows}>
        <Touchable onPress={onPressRename} testID="SavedRecipientOptionsSheet/Rename">
          <Text style={styles.row}>{t('sendFlow.saved.rename')}</Text>
        </Touchable>
        <Touchable onPress={onPressRemove} testID="SavedRecipientOptionsSheet/Remove">
          <Text style={[styles.row, styles.remove]}>{t('sendFlow.saved.remove')}</Text>
        </Touchable>
      </View>
      <Button
        text={t('cancel')}
        onPress={() => forwardedRef.current?.dismiss()}
        type={BtnTypes.SECONDARY}
        size={BtnSizes.FULL}
        testID="SavedRecipientOptionsSheet/Cancel"
      />
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  rows: {
    marginVertical: Spacing.Regular16,
  },
  row: {
    ...typeScale.labelMedium,
    color: Colors.black,
    paddingVertical: Spacing.Regular16,
    minHeight: 48,
  },
  remove: {
    color: Colors.errorDark,
  },
})
