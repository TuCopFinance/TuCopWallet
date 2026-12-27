import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { formatFiatBalance, getNumberFormatSettings } from 'src/utils/numberFormat'
import { SafeAreaView } from 'react-native-safe-area-context'
import { showError } from 'src/alert/actions'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SettingsEvents } from 'src/analytics/Events'
import { ErrorMessages } from 'src/app/ErrorMessages'
import { hideWalletBalancesSelector, phoneNumberVerifiedSelector } from 'src/app/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { useHomeTotalLocalBalance } from 'src/home/useHomeTotalLocalBalance'
import { getLocalCurrencySymbol } from 'src/localCurrency/selectors'
import { ensurePincode, navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'
import { useRevokeCurrentPhoneNumber } from 'src/verify/hooks'

const TAG = 'account/WalletRemovalIntro'

type Props = NativeStackScreenProps<StackParamList, Screens.WalletRemovalIntro>

/** Step 1 of 4 of removing the wallet from this phone: make sure the user has the phrase. */
function WalletRemovalIntro({ route }: Props) {
  const { revokePhone } = route.params
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const total = useHomeTotalLocalBalance()
  const hideBalances = useSelector(hideWalletBalancesSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const numberVerified = useSelector(phoneNumberVerifiedSelector)
  const revokeNumberAsync = useRevokeCurrentPhoneNumber()
  const [busy, setBusy] = useState(false)
  const { decimalSeparator } = getNumberFormatSettings()

  const formattedTotal = hideBalances
    ? `XX${decimalSeparator}XX`
    : `${localCurrencySymbol}${total ? formatFiatBalance(total, localCurrencySymbol) : ''}`

  const onPressYes = async () => {
    setBusy(true)
    try {
      if (revokePhone) {
        AppAnalytics.track(SettingsEvents.settings_delete_account_confirm)
        if (numberVerified) {
          try {
            await revokeNumberAsync.execute()
          } catch (error) {
            dispatch(showError(ErrorMessages.PHONE_NUMBER_REVOKE_FAILED))
            return
          }
        }
      }
      const pinIsCorrect = await ensurePincode({
        title: t('securitySettings.confirmPinTitle'),
        subtitle: t('walletRemoval.pinSubtitle'),
      })
      if (pinIsCorrect) {
        AppAnalytics.track(SettingsEvents.start_account_removal)
        navigate(Screens.BackupPhrase, { isAccountRemoval: true, revokePhone })
      }
    } catch (error) {
      Logger.error(TAG, 'PIN ensure error', error)
    } finally {
      setBusy(false)
    }
  }

  const onPressSaveFirst = async () => {
    try {
      const pinIsCorrect = await ensurePincode({
        title: t('securitySettings.confirmPinTitle'),
        subtitle: t('backupFlow.pinSubtitle'),
      })
      if (pinIsCorrect) {
        navigate(Screens.BackupIntroduction, { origin: 'settings' })
      }
    } catch (error) {
      Logger.error(TAG, 'PIN ensure error', error)
    }
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <StepProgress step={1} totalSteps={4} />
        <Text style={styles.title}>{t('walletRemoval.intro.title')}</Text>
        <Text style={styles.subtitle}>{t('walletRemoval.intro.subtitle')}</Text>
        {total !== null && (
          <View style={styles.totalBox} testID="WalletRemovalIntro/Total">
            <Text style={styles.totalLabel}>{t('walletRemoval.intro.totalLabel')}</Text>
            <Text style={styles.totalValue}>
              {t('walletRestored.approx', { amount: formattedTotal })}
            </Text>
            <Text style={styles.totalCaption}>{t('walletRemoval.intro.totalCaption')}</Text>
          </View>
        )}
        <InLineNotification
          variant={NotificationVariant.Info}
          title={t('walletRemoval.intro.moneyTitle')}
          description={t('walletRemoval.intro.moneyBody')}
        />
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={
            revokeNumberAsync.loading
              ? t('deleteAccountWarning.buttonLabelRevokingPhoneNumber')
              : t('walletRemoval.intro.yes')
          }
          onPress={onPressYes}
          disabled={busy || revokeNumberAsync.loading}
          size={BtnSizes.FULL}
          type={BtnTypes.PRIMARY}
          testID="WalletRemovalIntro/Yes"
        />
        <Button
          text={t('walletRemoval.intro.saveFirst')}
          onPress={onPressSaveFirst}
          disabled={busy}
          size={BtnSizes.FULL}
          type={BtnTypes.SECONDARY}
          testID="WalletRemovalIntro/SaveFirst"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  totalBox: {
    backgroundColor: Colors.gray1,
    borderRadius: 16,
    padding: Spacing.Regular16,
    gap: Spacing.Tiny4,
  },
  totalLabel: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  totalValue: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  totalCaption: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
})

export default WalletRemovalIntro
