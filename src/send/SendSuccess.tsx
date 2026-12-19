import BigNumber from 'bignumber.js'
import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { navigate, navigateClearingStack, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useSelector } from 'src/redux/hooks'
import SaveRecipientNameSheet from 'src/send/SaveRecipientNameSheet'
import { formatSendAmount } from 'src/send/SendTokenChoices'
import { savedRecipientsSelector } from 'src/send/selectors'
import Colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import { useTokenInfo } from 'src/tokens/hooks'
import { transactionsSelector } from 'src/transactions/selectors'
import useBackHandler from 'src/utils/useBackHandler'

interface Props {
  tokenId: string
  amount: string
  transactionHash: string
  recipientAddress?: string
  recipientName?: string
}

// "Enviaste" (s2-16), with "Guardar con un nombre" for an unnamed address
// (s2-31, s2-05).
export default function SendSuccess({
  tokenId,
  amount,
  transactionHash,
  recipientAddress,
  recipientName,
}: Props) {
  const { t } = useTranslation()
  const tokenInfo = useTokenInfo(tokenId)
  const saved = useSelector(savedRecipientsSelector)
  const transactions = useSelector(transactionsSelector)
  const saveSheetRef = useRef<BottomSheetModalRefType>(null)
  const [savedName, setSavedName] = useState<string | null>(null)

  const address = recipientAddress?.toLowerCase()
  const savedEntry = address ? saved.find((entry) => entry.address === address) : undefined
  const name = recipientName || savedName || savedEntry?.name || null
  const canSave = !!address && !name

  useBackHandler(() => {
    navigateHome()
    return true
  }, [])

  const amountLabel = tokenInfo ? formatSendAmount(tokenInfo, new BigNumber(amount)) : ''

  const onViewTx = () => {
    const hash = transactionHash.toLowerCase()
    const tx = transactions.find((item) => item.transactionHash.toLowerCase() === hash)
    if (tx) {
      navigate(Screens.TransactionDetailsScreen, { transaction: tx })
    } else {
      navigateClearingStack(Screens.TabNavigator, { initialScreen: Screens.TabActivity })
    }
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <StateCard
          variant="success"
          title={t('sendFlow.success.title', { amount: amountLabel })}
          subtitle={name ? t('sendFlow.success.body', { name }) : t('sendFlow.success.bodyNoName')}
          testID="SendSuccess"
        />
      </ScrollView>
      <StickyCtaBottom>
        {canSave && (
          <Button
            text={t('sendFlow.success.saveName')}
            onPress={() => saveSheetRef.current?.snapToIndex(0)}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            style={styles.gap}
            testID="SendSuccess/SaveName"
          />
        )}
        <Button
          text={t('done')}
          onPress={() => navigateHome()}
          size={BtnSizes.FULL}
          testID="SendSuccess/Done"
        />
        <Button
          text={t('sendFlow.success.viewTx')}
          onPress={onViewTx}
          type={BtnTypes.TERTIARY}
          size={BtnSizes.FULL}
          style={styles.gapTop}
          testID="SendSuccess/ViewTx"
        />
      </StickyCtaBottom>
      {!!address && (
        <SaveRecipientNameSheet
          forwardedRef={saveSheetRef}
          address={address}
          onSaved={setSavedName}
        />
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: Spacing.Regular16,
  },
  gap: {
    marginBottom: Spacing.Smallest8,
  },
  gapTop: {
    marginTop: Spacing.Smallest8,
  },
})
