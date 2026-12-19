import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Dialog from 'src/components/Dialog'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CheckCircle from 'src/icons/status/CheckCircle'
import InfoIcon from 'src/icons/status/InfoIcon'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { closeSession } from 'src/walletConnect/actions'
import DappTile, { dappHost } from 'src/walletConnect/screens/DappTile'
import { sessionsSelector } from 'src/walletConnect/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.WalletConnectSessionDetail>

function Bullet({ ok, text }: { ok: boolean; text: string }) {
  return (
    <View style={styles.bullet}>
      {ok ? (
        <CheckCircle size={20} color={Colors.successDark} />
      ) : (
        <InfoIcon size={20} color={Colors.infoDark} />
      )}
      <Text style={styles.bulletText}>{text}</Text>
    </View>
  )
}

function SessionDetail({ route }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const sessions = useSelector(sessionsSelector)
  const session = sessions.find((s) => s.topic === route.params.topic)
  const [confirming, setConfirming] = useState(false)
  const disconnecting = useRef(false)

  useEffect(() => {
    if (!session && !disconnecting.current) {
      navigateBack()
    }
  }, [session])

  if (!session) {
    return null
  }

  const { metadata } = session.peer
  const dappName = metadata?.name ?? ''

  const disconnect = () => {
    disconnecting.current = true
    setConfirming(false)
    dispatch(closeSession(session))
    navigate(Screens.WalletConnectSessions, { notice: { kind: 'disconnected', dappName } })
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <Dialog
        title={t('disconnectTitle', { dappName })}
        actionText={t('connectedApps.disconnect.keep')}
        actionPress={() => setConfirming(false)}
        secondaryActionText={t('disconnect')}
        secondaryActionPress={disconnect}
        isVisible={confirming}
        isActionHighlighted
        onBackgroundPress={() => setConfirming(false)}
        testID="WalletConnectSessionDetail/Dialog"
      >
        {t('connectedApps.disconnect.body')}
      </Dialog>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.head}>
          <DappTile metadata={metadata} size={48} />
          <View style={styles.headText}>
            <Text style={styles.name} numberOfLines={1}>
              {dappName}
            </Text>
            <Text style={styles.host} numberOfLines={1}>
              {dappHost(metadata?.url)}
            </Text>
          </View>
        </View>
        <Bullet ok text={t('connectedApps.detail.canSee')} />
        <Bullet ok text={t('connectedApps.detail.canAsk')} />
        <Bullet ok={false} text={t('connectedApps.detail.cannotMove')} />
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('disconnect')}
          onPress={() => setConfirming(true)}
          size={BtnSizes.FULL}
          type={BtnTypes.SECONDARY}
          testID="WalletConnectSessionDetail/Disconnect"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: variables.contentPadding,
    paddingTop: Spacing.Regular16,
    gap: Spacing.Regular16,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    marginBottom: Spacing.Smallest8,
  },
  headText: {
    flex: 1,
  },
  name: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  host: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  bullet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
  },
  bulletText: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    flex: 1,
  },
})

export default SessionDetail
