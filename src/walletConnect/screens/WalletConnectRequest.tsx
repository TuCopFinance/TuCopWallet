import { BottomSheetScreenProps } from '@th3rdwave/react-navigation-bottom-sheet'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, Text } from 'react-native'
import BottomSheetScrollView from 'src/components/BottomSheetScrollView'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { cancelPairing } from 'src/walletConnect/pairingState'
import ActionRequest from 'src/walletConnect/screens/ActionRequest'
import ConnectionTimedOut from 'src/walletConnect/screens/ConnectionTimedOut'
import SessionRequest from 'src/walletConnect/screens/SessionRequest'
import { WalletConnectRequestType } from 'src/walletConnect/types'

type Props = BottomSheetScreenProps<StackParamList, Screens.WalletConnectRequest>

function WalletConnectRequest({ route: { params } }: Props) {
  const { t } = useTranslation()

  const onCancelLoading = () => {
    cancelPairing()
    navigateBack()
  }

  return (
    <BottomSheetScrollView
      containerStyle={
        params.type === WalletConnectRequestType.Loading ||
        params.type === WalletConnectRequestType.TimeOut
          ? styles.loadingTimeoutContainer
          : undefined
      }
    >
      {params.type === WalletConnectRequestType.Loading && (
        <>
          <Text style={styles.title}>{t('connectedApps.connect.title')}</Text>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.connecting}>{t('connectedApps.connect.loading')}</Text>
          {params.cancellable && (
            <Button
              onPress={onCancelLoading}
              text={t('cancel')}
              type={BtnTypes.TERTIARY}
              size={BtnSizes.FULL}
              style={styles.cancel}
              testID="WalletConnectRequest/LoadingCancel"
            />
          )}
        </>
      )}

      {params.type === WalletConnectRequestType.Session && <SessionRequest {...params} />}

      {params.type === WalletConnectRequestType.Action && <ActionRequest {...params} />}

      {params.type === WalletConnectRequestType.TimeOut && <ConnectionTimedOut />}
    </BottomSheetScrollView>
  )
}

const styles = StyleSheet.create({
  loadingTimeoutContainer: {
    alignItems: 'center',
    minHeight: 370,
  },
  title: {
    ...typeScale.titleSmall,
    color: colors.black,
    marginBottom: Spacing.Thick24,
  },
  connecting: {
    ...typeScale.labelSemiBoldSmall,
    color: colors.gray4,
    marginTop: Spacing.Thick24,
  },
  cancel: {
    marginTop: Spacing.Thick24,
    alignSelf: 'stretch',
  },
})

export default WalletConnectRequest
