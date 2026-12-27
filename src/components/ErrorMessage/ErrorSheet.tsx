import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import TechDetailsAccordion from 'src/components/ErrorMessage/TechDetailsAccordion'
import { ClassifiedError } from 'src/components/ErrorMessage/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  classified: ClassifiedError
  /** Set by the bottom-sheet host: shows the headline and a visible close button. */
  onClose?: () => void
}

export default function ErrorSheet({ classified, onClose }: Props) {
  const { t } = useTranslation()
  const publicMessage = t(classified.publicMessageKey, classified.publicMessageFallback)

  return (
    <View style={styles.root}>
      {!!onClose && (
        <Text style={styles.headline} testID="ErrorSheet/Headline">
          {t('errors.sheet.headline')}
        </Text>
      )}
      <Text style={[styles.message, styleForSeverity(classified.severity)]}>{publicMessage}</Text>
      <TechDetailsAccordion context={classified.technical} />
      {!!onClose && (
        <Button
          text={t('close')}
          onPress={onClose}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          style={styles.closeButton}
          testID="ErrorSheet/Close"
        />
      )}
    </View>
  )
}

const styleForSeverity = (severity: ClassifiedError['severity']) => {
  switch (severity) {
    case 'error':
      return { color: Colors.errorDark }
    case 'warning':
      return { color: Colors.warningDark }
    default:
      return { color: Colors.gray6 }
  }
}

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
  headline: {
    ...typeScale.titleSmall,
    color: Colors.black,
    marginBottom: Spacing.Smallest8,
  },
  closeButton: {
    marginTop: Spacing.Regular16,
  },
  message: {
    ...typeScale.titleSmall,
    fontWeight: '600',
  },
})
