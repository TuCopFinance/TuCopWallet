import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, StyleSheet, Text, View } from 'react-native'
import TextInput from 'src/components/TextInput'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { isPhoneVerificationEnabled } from 'src/verify/phoneVerificationEnabled'

interface SendSelectRecipientSearchInputProps {
  input: string
  onChangeText: (value: string) => void
}

export function SendSelectRecipientSearchInput({
  input,
  onChangeText,
}: SendSelectRecipientSearchInputProps) {
  const { t } = useTranslation()
  // Font scaling is causing issues on Android
  const allowFontScaling = Platform.OS === 'ios'
  return (
    <View style={styles.textInputContainer}>
      <Text
        style={styles.label}
        // To match the font size of the input
        allowFontScaling={allowFontScaling}
      >
        {t('sendSelectRecipient.searchInputLabel')}
      </Text>
      <TextInput
        placeholder={
          t(
            isPhoneVerificationEnabled()
              ? 'sendSelectRecipient.searchInputPlaceholder'
              : 'sendSelectRecipient.searchInputPlaceholderAddressOnly'
          ) ?? undefined
        }
        value={input}
        onChangeText={onChangeText}
        inputStyle={styles.input}
        placeholderTextColor={colors.gray3}
        allowFontScaling={allowFontScaling}
        testID="SendSelectRecipientSearchInput"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  textInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: Spacing.Smallest8,
    paddingVertical: Spacing.Smallest8,
    paddingHorizontal: Spacing.Regular16,
    backgroundColor: 'rgba(245, 248, 255, 1)',
    borderRadius: 15,
  },
  input: {
    ...typeScale.bodySmall,
    // Unset lineHeight to avoid font scaling issues
    lineHeight: undefined,
    paddingVertical: 0,
    height: 24,
  },
  label: {
    ...typeScale.labelSemiBoldSmall,
    color: colors.gray3,
  },
})
