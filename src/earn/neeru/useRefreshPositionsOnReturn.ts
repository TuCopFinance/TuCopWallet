import { useFocusEffect } from '@react-navigation/native'
import { useCallback, useEffect, useRef } from 'react'
import { AppState } from 'src/app/actions'
import { appStateSelector } from 'src/app/selectors'
import { fetchPositionsStart } from 'src/earn/neeru/slice'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { walletAddressSelector } from 'src/web3/selectors'

// Interest and the penalty state change by the day, so the list is fetched
// again whenever the person comes back to it: screen focus, the app back in
// the foreground, or a term or free window ending while it is open.
export function useRefreshPositionsOnReturn(phaseKey?: string) {
  const dispatch = useDispatch()
  const walletAddress = useSelector(walletAddressSelector)
  const appState = useSelector(appStateSelector)
  const previousAppState = useRef(appState)
  const previousPhase = useRef(phaseKey)

  const refresh = useCallback(() => {
    if (walletAddress) dispatch(fetchPositionsStart())
  }, [dispatch, walletAddress])

  useFocusEffect(refresh)

  useEffect(() => {
    if (previousAppState.current !== AppState.Active && appState === AppState.Active) refresh()
    previousAppState.current = appState
  }, [appState, refresh])

  useEffect(() => {
    if (phaseKey !== undefined && previousPhase.current !== phaseKey) refresh()
    previousPhase.current = phaseKey
  }, [phaseKey, refresh])
}
