import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React from 'react'
import EarnDepositReview from 'src/earn/EarnDepositReview'
import EarnWithdrawReview from 'src/earn/EarnWithdrawReview'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'

type Props = NativeStackScreenProps<StackParamList, Screens.EarnConfirmationScreen>

// The single Revisar of the earn pools: invest, or withdraw / claim / exit.
export default function EarnConfirmationScreen({ route, navigation }: Props) {
  const { mode } = route.params
  if (mode === 'deposit' || mode === 'swap-deposit') {
    return <EarnDepositReview params={{ ...route.params, mode }} navigation={navigation} />
  }
  return <EarnWithdrawReview params={{ ...route.params, mode }} navigation={navigation} />
}
