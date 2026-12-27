import { useFocusEffect } from '@react-navigation/native'
import { useCallback, useRef } from 'react'
import { checkBridgeRampDeposit, DEPOSIT_WINDOW_MS } from 'src/bridgeramp/saga'
import { bridgeRampDepositSelector } from 'src/bridgeramp/selectors'
import { useDispatch, useSelector } from 'src/redux/hooks'

// Inicio and Movimientos look for a TuCOP Ramp payout when they gain focus, while the
// deposit key was shown recently: the user is told they can leave the deposit screen and
// come back. The check is read-only and never signs; the arrival only becomes a pending
// deposit the user converts (or keeps) with a tap. It runs with the deposit gate off too:
// that gate stops new deposits, and these pesos were already sent.
export function useDepositArrivalCheck() {
  const dispatch = useDispatch()
  const deposit = useSelector(bridgeRampDepositSelector)
  // Read at focus time only: the check itself moves instructionsShownAt, which must not
  // re-run it while the tab stays focused.
  const latest = useRef(deposit)
  latest.current = deposit

  useFocusEffect(
    useCallback(() => {
      const { status, instructionsShownAt } = latest.current
      if (status !== 'ready' || instructionsShownAt === null) return
      if (Date.now() - instructionsShownAt > DEPOSIT_WINDOW_MS) return
      dispatch(checkBridgeRampDeposit())
    }, [])
  )
}
