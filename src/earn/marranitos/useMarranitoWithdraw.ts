import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert } from 'react-native'
import { showErrorMessage } from 'src/components/ErrorMessage'
import { showToast } from 'src/components/showToast'
import MarranitosContract from 'src/earn/marranitos/MarranitosContract'
import { getPassword } from 'src/pincode/authentication'
import { useSelector } from 'src/redux/hooks'
import Logger from 'src/utils/Logger'
import { walletAddressSelector } from 'src/web3/selectors'
import { Address } from 'viem'

const TAG = 'earn/marranitos/useMarranitoWithdraw'

// Withdraw of a legacy Marranito stake, as the old Invertir list did it.
// Moved out of PoolList unchanged; its own review screen replaces it later.
export function useMarranitoWithdraw(onDone: () => void) {
  const { t } = useTranslation()
  const walletAddress = useSelector(walletAddressSelector)
  const [withdrawing, setWithdrawing] = useState<number | null>(null)

  const withdraw = async (stakeIndex: number) => {
    try {
      setWithdrawing(stakeIndex)
      const password = await getPassword(walletAddress as string, true)
      const wallet = walletAddress as Address
      const result = await MarranitosContract.withdraw(stakeIndex, wallet, password)

      if (typeof result === 'object' && result.type === 'EARLY_WITHDRAW_CONFIRMATION') {
        const { remainingDays, amount, penalty, finalAmount } = result.data
        Alert.alert(
          t('earnFlow.staking.earlyWithdrawTitle'),
          t('earnFlow.staking.earlyWithdrawConfirmation', {
            days: remainingDays,
            amount,
            penalty,
            finalAmount,
          }),
          [
            { text: t('global.cancel'), style: 'cancel' },
            {
              text: t('global.confirm'),
              onPress: () => {
                MarranitosContract.withdraw(stakeIndex, wallet, password, true)
                  .then((success) => {
                    if (success === true) {
                      onDone()
                      showToast({ message: t('earnFlow.staking.withdrawSuccess') })
                    }
                  })
                  .catch((error) => {
                    Logger.error(TAG, 'Error withdrawing stake early', error)
                    showErrorMessage({
                      error: error instanceof Error ? error : new Error(String(error)),
                      context: { screen: 'EarnHome', action: 'withdraw' },
                      variant: 'sheet',
                    })
                  })
              },
            },
          ]
        )
      } else if (result === true) {
        onDone()
        showToast({ message: t('earnFlow.staking.withdrawSuccess') })
      } else {
        showErrorMessage({
          error: new Error(t('earnFlow.staking.withdrawFailed')),
          context: { screen: 'EarnHome', action: 'withdraw' },
          variant: 'sheet',
        })
      }
    } catch (error) {
      Logger.error(TAG, 'Error withdrawing stake', error)
      showErrorMessage({
        error: error instanceof Error ? error : new Error(t('earnFlow.staking.withdrawFailed')),
        context: { screen: 'EarnHome', action: 'withdraw' },
        variant: 'sheet',
      })
    } finally {
      setWithdrawing(null)
    }
  }

  return { withdraw, withdrawing }
}
