import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import MultiSwapProgressSheet from 'src/dollarsSpend/MultiSwapProgressSheet'
import PartialSuccessSheet from 'src/dollarsSpend/PartialSuccessSheet'
import { multiSwapPendingSelector } from 'src/dollarsSpend/selectors'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  onRetry: () => void
  onCancel: () => void
}

// Wraps the in-flight progress sheet and the partial-success sheet so the user
// never sees a blank frame between a step failure dispatching and the partial-
// success UI committing. While `transitioning` is true the shell renders a brief
// transitional message; otherwise it renders whichever sheet applies for the
// current slice state.
export default function TransactionFlowShell({ onRetry, onCancel }: Props) {
  const { t } = useTranslation()
  const inFlight = useSelector((s) => s.dollarsSpend.inFlight)
  const transitioning = useSelector((s) => s.dollarsSpend.transitioning)
  const pending = useSelector(multiSwapPendingSelector)

  if (!inFlight && !transitioning) {
    return null
  }

  if (transitioning) {
    return (
      <View style={styles.container} testID="TxFlowShell/Transitioning">
        <Text style={styles.text}>{t('dollarsSpend.transitioning')}</Text>
      </View>
    )
  }

  // A leg went out with an unknown outcome: no retry here, the only way out
  // is to acknowledge and check Actividad.
  if (pending) {
    return (
      <View style={styles.pendingContainer} testID="TxFlowShell/Pending">
        <Text style={styles.pendingTitle}>{t('dollarsSpend.pending.title')}</Text>
        <Text style={styles.pendingBody}>{t('dollarsSpend.pending.body')}</Text>
        <Button
          text={t('dollarsSpend.pending.ok')}
          onPress={onCancel}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="TxFlowShell/Pending/Ok"
        />
      </View>
    )
  }

  if (inFlight && inFlight.failedAtIndex !== null) {
    return <PartialSuccessSheet onRetry={onRetry} onCancel={onCancel} />
  }

  return <MultiSwapProgressSheet />
}

const styles = StyleSheet.create({
  container: {
    padding: Spacing.Thick24,
    backgroundColor: Colors.white,
    borderRadius: Spacing.Regular16,
  },
  text: {
    ...typeScale.labelMedium,
    color: Colors.black,
    textAlign: 'center',
  },
  pendingContainer: {
    padding: Spacing.Thick24,
    backgroundColor: Colors.white,
    borderRadius: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
  pendingTitle: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  pendingBody: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
})
