import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { formatFiatBalance, getNumberFormatSettings } from 'src/utils/numberFormat'
import { SafeAreaView } from 'react-native-safe-area-context'
import { hideWalletBalancesSelector } from 'src/app/selectors'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import FullAddress from 'src/components/FullAddress'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { useHomeTotalLocalBalance } from 'src/home/useHomeTotalLocalBalance'
import { phraseCorrectionNotice } from 'src/import/phraseCorrectionNotice'
import { getLocalCurrencySymbol } from 'src/localCurrency/selectors'
import { noHeaderGestureDisabled } from 'src/navigator/Headers'
import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { settingsPath } from 'src/utils/settingsPath'
import useBackHandler from 'src/utils/useBackHandler'
import { walletAddressSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.WalletRestored>

function WalletRestored({ route }: Props) {
  const { origin } = route.params
  const { t } = useTranslation()
  const total = useHomeTotalLocalBalance()
  const hideBalances = useSelector(hideWalletBalancesSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const walletAddress = useSelector(walletAddressSelector)
  const { decimalSeparator } = getNumberFormatSettings()
  // Read once on mount: the notice shows on this screen only.
  const [correctedWords] = useState(() => phraseCorrectionNotice.consume())

  useBackHandler(() => true, [])

  const formattedTotal = hideBalances
    ? `XX${decimalSeparator}XX`
    : `${localCurrencySymbol}${total ? formatFiatBalance(total, localCurrencySymbol) : ''}`

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <StateCard
          variant="success"
          title={t('walletRestored.title')}
          subtitle={
            origin === 'storeWipe'
              ? t('walletRestored.storeWipeBody')
              : t('walletRestored.importBody')
          }
          testID="WalletRestored"
        >
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>{t('walletRestored.total')}</Text>
            {total === null ? (
              <SkeletonPlaceholder>
                <View style={styles.skeleton} />
              </SkeletonPlaceholder>
            ) : (
              <Text style={styles.totalValue} testID="WalletRestored/Total">
                {t('walletRestored.approx', { amount: formattedTotal })}
              </Text>
            )}
          </View>
        </StateCard>
        {correctedWords > 0 ? (
          <InLineNotification
            variant={NotificationVariant.Info}
            description={t(
              correctedWords === 1
                ? 'walletRestored.phraseCorrectedOne'
                : 'walletRestored.phraseCorrectedMany',
              { count: correctedWords, ...settingsPath(t) }
            )}
            style={styles.notice}
            testID="WalletRestored/PhraseCorrected"
          />
        ) : null}
        {origin === 'import' && !!walletAddress && (
          <View style={styles.addressBlock}>
            <Text style={styles.addressLabel}>{t('importExistingKey.v5.addressLabel')}</Text>
            <FullAddress address={walletAddress} testID="WalletRestored/Address" />
          </View>
        )}
      </ScrollView>
      <StickyCtaBottom showDivider={false}>
        <Button
          text={t('chooseYourAdventure.v5.goHome')}
          onPress={navigateHome}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="WalletRestored/GoHome"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

WalletRestored.navigationOptions = noHeaderGestureDisabled

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Thick24,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    alignSelf: 'stretch',
    marginTop: Spacing.Regular16,
  },
  totalLabel: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  totalValue: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  skeleton: {
    width: 96,
    height: 16,
    borderRadius: 4,
  },
  notice: {
    marginTop: Spacing.Thick24,
  },
  addressBlock: {
    marginTop: Spacing.Thick24,
    gap: Spacing.Tiny4,
  },
  addressLabel: {
    ...typeScale.labelSmall,
    color: Colors.gray4,
  },
})

export default WalletRestored
