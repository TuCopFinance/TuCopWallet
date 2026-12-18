import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import ContactCircle from 'src/components/ContactCircle'
import FullAddress from 'src/components/FullAddress'
import Touchable from 'src/components/Touchable'
import { RecipientType } from 'src/recipients/recipient'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  title: string
  address: string
  detail?: string | null
  onPress: () => void
  onLongPress?: () => void
  testID: string
}

export default function RecipientRow({
  title,
  address,
  detail,
  onPress,
  onLongPress,
  testID,
}: Props) {
  const { t } = useTranslation()
  return (
    <Touchable
      testID={testID}
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={t('sendFlow.recipient.rowA11y', { name: title, address }) ?? undefined}
      accessibilityActions={
        onLongPress ? [{ name: 'longpress', label: t('sendFlow.recipient.options') }] : undefined
      }
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'longpress') {
          onLongPress?.()
        }
      }}
    >
      <View style={styles.row}>
        <ContactCircle
          size={40}
          recipient={{ name: title, address, recipientType: RecipientType.Address }}
        />
        <View style={styles.text}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <FullAddress address={address} testID={`${testID}/Address`} />
          {!!detail && (
            <Text style={styles.detail} numberOfLines={1} testID={`${testID}/Detail`}>
              {detail}
            </Text>
          )}
        </View>
      </View>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    paddingVertical: Spacing.Small12,
    paddingHorizontal: Spacing.Regular16,
    minHeight: 64,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  detail: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
})
