import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InfoPointRow from 'src/components/InfoPointRow'
import HiddenEyeIcon from 'src/icons/auth/HiddenEyeIcon'
import Lock from 'src/icons/auth/Lock'
import Phone from 'src/icons/auth/Phone'
import Clipboard24 from 'src/icons/ui/Clipboard'
import Colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'

interface Props {
  forwardedRef: React.RefObject<BottomSheetModalRefType>
  testID?: string
}

export default function BackupHowToSheet({ forwardedRef, testID = 'BackupHowToSheet' }: Props) {
  const { t } = useTranslation()
  return (
    <BottomSheet forwardedRef={forwardedRef} title={t('backupFlow.howToSave')} testId={testID}>
      <View style={styles.rows}>
        <InfoPointRow
          icon={<Clipboard24 color={Colors.primary} size={20} />}
          title={t('backupFlow.tips.paper.title')}
          body={t('backupFlow.tips.paper.body')}
        />
        <InfoPointRow
          icon={<Lock color={Colors.primary} />}
          title={t('backupFlow.tips.place.title')}
          body={t('backupFlow.tips.place.body')}
        />
        <InfoPointRow
          icon={<HiddenEyeIcon color={Colors.primary} size={20} />}
          title={t('backupFlow.tips.share.title')}
          body={t('backupFlow.tips.share.body')}
        />
        <InfoPointRow
          icon={<Phone color={Colors.primary} size={20} />}
          title={t('backupFlow.tips.recover.title')}
          body={t('backupFlow.tips.recover.body')}
        />
      </View>
      <Button
        onPress={() => forwardedRef.current?.close()}
        text={t('backupFlow.gotIt')}
        size={BtnSizes.FULL}
        type={BtnTypes.SECONDARY}
        testID={`${testID}/GotIt`}
      />
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  rows: {
    gap: Spacing.Regular16,
    marginVertical: Spacing.Thick24,
  },
})
