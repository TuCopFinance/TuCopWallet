import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'src/app/actions'
import { appStateSelector } from 'src/app/selectors'
import { useSelector } from 'src/redux/hooks'
import ReFiColombiaSubsidiesContract from 'src/subsidies/ReFiColombiaSubsidiesContract'
import { walletAddressSelector } from 'src/web3/selectors'
import { Address } from 'viem'

export type SubsidyCardStatus = 'loading' | 'claimable' | 'claimed' | 'notBeneficiary' | 'error'

/**
 * What the Inicio subsidy card can say about this week. Read-only (no PIN, nothing signed).
 * While the status is unknown the card stays neutral; a failed read shows a retry, never a
 * guessed "claimed" or "claimable". `updating` is true while a read runs, so a status known
 * from an earlier read is shown with "Actualizando" instead of an error.
 */
export function useSubsidyCardStatus(): {
  status: SubsidyCardStatus
  updating: boolean
  retry: () => void
} {
  const walletAddress = useSelector(walletAddressSelector)
  const appState = useSelector(appStateSelector)
  const [status, setStatus] = useState<SubsidyCardStatus>(() =>
    walletAddress && ReFiColombiaSubsidiesContract.getLastKnownClaim(walletAddress as Address)
      ? 'claimed'
      : 'loading'
  )
  const [updating, setUpdating] = useState(false)
  const latestRead = useRef(0)

  const load = useCallback(async () => {
    if (!walletAddress) return
    const read = ++latestRead.current
    setStatus((current) => (current === 'error' ? 'loading' : current))
    setUpdating(true)
    try {
      const ubi = await ReFiColombiaSubsidiesContract.getUBIStatus(walletAddress as Address)
      if (read !== latestRead.current) return
      setStatus(
        !ubi.isBeneficiary ? 'notBeneficiary' : ubi.hasClaimedThisWeek ? 'claimed' : 'claimable'
      )
    } catch {
      if (read !== latestRead.current) return
      setStatus('error')
    } finally {
      if (read === latestRead.current) setUpdating(false)
    }
  }, [walletAddress])

  useEffect(() => {
    if (appState === AppState.Active) {
      void load()
    }
  }, [appState, load])

  const retry = useCallback(() => {
    void load()
  }, [load])

  return { status, updating, retry }
}
