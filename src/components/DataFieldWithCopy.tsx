import Clipboard from '@react-native-clipboard/clipboard'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native'
import Toast from 'react-native-simple-toast'
import Touchable from 'src/components/Touchable'
import CopyIcon from 'src/icons/actions/CopyIcon'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { vibrateInformative } from 'src/styles/hapticFeedback'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'

interface Props {
  label: string
  value: string
  copySuccessMessage: string
  testID: string
  onCopy?: () => void
  style?: StyleProp<ViewStyle>
  // Show the whole value on one line, shrinking the font instead of cutting it (addresses).
  fullAddress?: boolean
  onPress?: () => void
}

function DataFieldWithCopy({
  label,
  value,
  copySuccessMessage,
  testID,
  onCopy,
  style,
  fullAddress,
  onPress,
}: Props) {
  const { t } = useTranslation()
  const handleCopy = () => {
    onCopy?.()

    Clipboard.setString(value)
    vibrateInformative()

    Toast.showWithGravity(copySuccessMessage, Toast.SHORT, Toast.BOTTOM)
  }

  return (
    <View style={[styles.container, style]} testID={testID}>
      <Text style={styles.transactionDataLabel}>{label}</Text>
      <View style={styles.transactionDataContainer}>
        <Touchable
          style={styles.valueTouchable}
          onPress={onPress}
          disabled={!onPress}
          testID={`${testID}/Field`}
        >
          {fullAddress ? (
            <Text
              testID={`${testID}/Value`}
              style={styles.transactionData}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
            >
              {value}
            </Text>
          ) : (
            <Text
              testID={`${testID}/Value`}
              style={styles.transactionData}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {value}
            </Text>
          )}
        </Touchable>
        <Touchable
          hitSlop={variables.iconHitslop}
          onPress={handleCopy}
          testID={`${testID}/Copy`}
          accessibilityLabel={t('copy') ?? undefined}
        >
          <CopyIcon color={Colors.gray4} />
        </Touchable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    padding: Spacing.Regular16,
    backgroundColor: Colors.gray1,
    marginTop: Spacing.Smallest8,
    marginBottom: Spacing.Large32,
  },
  transactionDataContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.Large32,
  },
  transactionDataLabel: {
    ...typeScale.labelXSmall,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  valueTouchable: {
    flex: 1,
  },
  transactionData: {
    ...typeScale.bodyMedium,
    color: Colors.black,
  },
})

export default DataFieldWithCopy
