import type { TFunction } from 'i18next'
import React, { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { openUrl } from 'src/app/actions'
import TextButton from 'src/components/TextButton'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { transactionsSelector } from 'src/transactions/selectors'
import { NetworkId } from 'src/transactions/types'
import { blockExplorerUrls } from 'src/web3/networkConfig'

// "Ver movimiento" on a ramp result: the feed item for the transaction when the feed already has
// it, otherwise the Movimientos tab.
export function useOpenActivity() {
  const transactions = useSelector(transactionsSelector)
  return useCallback(
    (txHash: string | null | undefined) => {
      const hash = txHash?.toLowerCase()
      const tx = hash
        ? transactions.find((item) => item.transactionHash.toLowerCase() === hash)
        : undefined
      if (tx) {
        navigate(Screens.TransactionDetailsScreen, { transaction: tx })
      } else {
        navigate(Screens.TabActivity)
      }
    },
    [transactions]
  )
}

// "Ayuda" on a ramp result: the support form with the order id already written.
export function openRampHelp(t: TFunction, orderId: string | null | undefined) {
  navigate(
    Screens.SupportContact,
    orderId ? { prefilledText: t('rampCommon.helpPrefill', { id: orderId }) } : undefined
  )
}

// "Ver detalle tecnico": the on-chain transaction, folded away from the status screen. The hash
// is shown whole when opened.
export function TechDetail({ txHash, testID }: { txHash: string; testID: string }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const [open, setOpen] = useState(false)
  return (
    <View style={styles.container}>
      <TextButton
        onPress={() => setOpen((value) => !value)}
        style={styles.toggle}
        testID={`${testID}-toggle`}
      >
        {t('rampCommon.techDetail')}
      </TextButton>
      {open && (
        <View style={styles.block} testID={testID}>
          <Text style={styles.label}>{t('tucopramp.depositTxLabel')}</Text>
          <Text style={styles.hash} selectable testID={`${testID}-hash`}>
            {txHash}
          </Text>
          <TextButton
            onPress={() =>
              dispatch(
                openUrl(`${blockExplorerUrls[NetworkId['celo-mainnet']].baseTxUrl}${txHash}`, true)
              )
            }
            style={styles.link}
            testID={`${testID}-explorer`}
          >
            {t('tucopramp.viewOnCeloscan')}
          </TextButton>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { marginTop: Spacing.Regular16, alignItems: 'center' },
  toggle: { color: Colors.primary, paddingVertical: Spacing.Small12 },
  block: { alignSelf: 'stretch', marginTop: Spacing.Smallest8 },
  label: { ...typeScale.labelSmall, color: Colors.gray4, marginBottom: Spacing.Tiny4 },
  hash: { ...typeScale.bodySmall, color: Colors.black },
  link: { color: Colors.primary, paddingVertical: Spacing.Small12 },
})
