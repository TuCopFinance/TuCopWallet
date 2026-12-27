import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useLayoutEffect } from 'react'
import { useTranslation } from 'react-i18next'
import OnrampChooser from 'src/fiatExchanges/OnrampChooser'
import { RampDirection } from 'src/fiatExchanges/rampProviders'
import RampOrdersHeaderButton from 'src/fiatExchanges/RampOrdersHeaderButton'
import WithdrawChooser from 'src/fiatExchanges/WithdrawChooser'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'

type Props = NativeStackScreenProps<StackParamList, Screens.SelectRampProvider>

// Entry of Recargar (onramp) and Retirar (offramp), redesign v5. Both unlock the wallet on
// entry before any signed read.
function SelectRampProvider({ route, navigation }: Props) {
  const { t } = useTranslation()
  const direction: RampDirection = route.params?.direction ?? 'offramp'
  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle:
        (direction === 'onramp'
          ? t('rampProviders.onramp.title')
          : t('tokenDetails.actions.withdraw')) ?? '',
      headerRight: () => <RampOrdersHeaderButton />,
    })
  }, [navigation, direction])
  return direction === 'onramp' ? (
    <OnrampChooser />
  ) : (
    <WithdrawChooser
      useDollarsAt={route.params?.useDollars}
      // Params stay on this screen, so a used switch is cleared or a new amount step would repeat it.
      onUsedDollars={() => navigation.setParams({ useDollars: undefined })}
    />
  )
}

export default SelectRampProvider
