import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { SessionTypes } from '@walletconnect/types'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import QrScanButton from 'src/components/QrScanButton'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Touchable from 'src/components/Touchable'
import { useRouteNotice } from 'src/components/useRouteNotice'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import i18n from 'src/i18n'
import { headerWithBackButton } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { networkConnectedSelector } from 'src/networkInfo/selectors'
import { useSelector } from 'src/redux/hooks'
import { useFeatureGate } from 'src/statsig/hooks'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import DappTile, { dappHost } from 'src/walletConnect/screens/DappTile'
import { selectSessions } from 'src/walletConnect/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.WalletConnectSessions>

export const openScanner = () => navigate(Screens.QRNavigator, { screen: Screens.QRScanner })

function ScanToConnectButton() {
  const canConnect = useFeatureGate(StatsigFeatureGates.SHOW_WALLET_CONNECT)
  return canConnect ? <QrScanButton testID="ScanButton" /> : null
}

function SessionRow({ session }: { session: SessionTypes.Struct }) {
  const { metadata } = session.peer
  return (
    <Touchable
      borderRadius={Spacing.Small12}
      onPress={() => navigate(Screens.WalletConnectSessionDetail, { topic: session.topic })}
      style={styles.rowContainer}
      testID={`WalletConnectSessions/Row/${session.topic}`}
    >
      <View style={styles.row}>
        <DappTile metadata={metadata} size={40} />
        <View style={styles.rowContent}>
          <Text style={styles.appName} numberOfLines={1}>
            {metadata?.name}
          </Text>
          <Text style={styles.host} numberOfLines={1}>
            {dappHost(metadata?.url)}
          </Text>
        </View>
        <ForwardChevron color={Colors.gray4} />
      </View>
    </Touchable>
  )
}

function Sessions({ route, navigation }: Props) {
  const { t } = useTranslation()
  const { sessions } = useSelector(selectSessions)
  const canConnect = useFeatureGate(StatsigFeatureGates.SHOW_WALLET_CONNECT)
  const isConnected = useSelector(networkConnectedSelector)
  const [notice] = useRouteNotice(route.params?.notice, () =>
    navigation.setParams({ notice: undefined })
  )

  if (!isConnected) {
    return (
      <View style={styles.centered} testID="WalletConnectSessions/Offline">
        <StateCard
          variant="warning"
          title={t('connectedApps.offline.title')}
          subtitle={t('connectedApps.offline.body')}
        />
      </View>
    )
  }

  const noticeView = notice ? (
    <InLineNotification
      variant={NotificationVariant.Success}
      title={
        notice.kind === 'connected'
          ? t('connectedApps.notice.connected.title')
          : t('connectedApps.notice.disconnected.title', { dappName: notice.dappName })
      }
      description={
        notice.kind === 'connected'
          ? t('connectedApps.notice.connected.body', { dappName: notice.dappName })
          : t('connectedApps.notice.disconnected.body')
      }
      style={styles.notice}
      testID="WalletConnectSessions/Notice"
    />
  ) : null

  if (sessions.length === 0) {
    return (
      <SafeAreaView style={styles.flex} edges={['bottom']}>
        <ScrollView contentContainerStyle={styles.emptyContent} testID="WalletConnectSessionsView">
          {noticeView}
          <View style={styles.emptyCenter} testID="WalletConnectSessions/Empty">
            <Text style={styles.emptyTitle}>{t('connectedApps.empty.title')}</Text>
            <Text style={styles.emptyBody}>
              {canConnect ? t('connectedApps.empty.body') : t('systemNotices.connectionsOff.title')}
            </Text>
          </View>
        </ScrollView>
        {canConnect && (
          <StickyCtaBottom>
            <Button
              text={t('connectedApps.scan')}
              onPress={openScanner}
              size={BtnSizes.FULL}
              type={BtnTypes.PRIMARY}
              testID="WalletConnectSessions/Scan"
            />
          </StickyCtaBottom>
        )}
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.flex} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content} testID="WalletConnectSessionsView">
        {noticeView}
        <Text style={styles.subtitle}>{t('connectedApps.list.subtitle')}</Text>
        {sessions.map((session) => (
          <SessionRow key={session.topic} session={session} />
        ))}
      </ScrollView>
      {canConnect && (
        <StickyCtaBottom>
          <Button
            text={t('connectedApps.connectAnother')}
            onPress={openScanner}
            size={BtnSizes.FULL}
            type={BtnTypes.SECONDARY}
            testID="WalletConnectSessions/ConnectAnother"
          />
        </StickyCtaBottom>
      )}
    </SafeAreaView>
  )
}

Sessions.navigationOptions = () => {
  return {
    ...headerWithBackButton,
    headerTitle: i18n.t('settingsMenu.connectedApps') ?? '',
    headerRight: () => <ScanToConnectButton />,
  }
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: variables.contentPadding,
  },
  content: {
    paddingHorizontal: variables.contentPadding,
    paddingBottom: Spacing.Thick24,
  },
  emptyContent: {
    flexGrow: 1,
    paddingHorizontal: variables.contentPadding,
  },
  emptyCenter: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  emptyTitle: {
    ...typeScale.titleSmall,
    color: Colors.black,
    textAlign: 'center',
  },
  emptyBody: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    textAlign: 'center',
  },
  notice: {
    marginBottom: Spacing.Regular16,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    paddingBottom: Spacing.Regular16,
  },
  rowContainer: {
    borderColor: Colors.gray2,
    borderWidth: 1,
    borderRadius: Spacing.Small12,
    marginBottom: Spacing.Small12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.Regular16,
    gap: Spacing.Small12,
  },
  rowContent: {
    flex: 1,
  },
  appName: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  host: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
})

export default Sessions
