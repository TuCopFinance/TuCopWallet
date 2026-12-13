import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'src/redux/hooks'
import { unlockWallet } from 'src/tucopramp/unlock'
import Logger from 'src/utils/Logger'
import { walletAddressSelector } from 'src/web3/selectors'

const TAG = 'fiatExchanges/useRampUnlock'

export type RampUnlockStatus = 'checking' | 'unlocked' | 'cancelled'

// Recargar, Retirar and Mis ordenes read signed data as soon as they open (limits, party
// session, orders), so the wallet is unlocked first. A wallet already unlocked (600 s window)
// shows no PIN screen. `reasonKey` is the subtitle of the PIN screen.
export function useRampUnlock(reasonKey: string) {
  const { t } = useTranslation()
  const walletAddress = useSelector(walletAddressSelector)
  const [status, setStatus] = useState<RampUnlockStatus>('checking')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setStatus('checking')
    unlockWallet(walletAddress, t(reasonKey))
      .then((unlocked) => {
        if (active) setStatus(unlocked ? 'unlocked' : 'cancelled')
      })
      .catch((err) => {
        Logger.warn(TAG, 'wallet unlock failed', err)
        if (active) setStatus('cancelled')
      })
    return () => {
      active = false
    }
  }, [walletAddress, attempt])

  const retry = useCallback(() => setAttempt((value) => value + 1), [])

  return { status, retry }
}
