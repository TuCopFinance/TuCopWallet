import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'

// Screens that start something new in a service with its own switch. Screens that show or
// take out what the user already has are left out on purpose.
const NEW_OPERATION_SCREENS: Record<string, StatsigFeatureGates | undefined> = {
  [Screens.TabSwap]: StatsigFeatureGates.SHOW_SWAP,
  [Screens.SwapScreenWithBack]: StatsigFeatureGates.SHOW_SWAP,
  [Screens.SwapEnterAmount]: StatsigFeatureGates.SHOW_SWAP,
  [Screens.SwapReview]: StatsigFeatureGates.SHOW_SWAP,
  [Screens.GoldBuyPayWith]: StatsigFeatureGates.SHOW_GOLD,
  [Screens.GoldBuyEnterAmount]: StatsigFeatureGates.SHOW_GOLD,
  [Screens.GoldBuyConfirmation]: StatsigFeatureGates.SHOW_GOLD,
  [Screens.ReFiColombiaSubsidies]: StatsigFeatureGates.SHOW_SUBSIDY,
}

// Sends a deep link to a turned-off service to Inicio. Returns true when it did.
export function redirectTurnedOffDeepLink(screen: string): boolean {
  const gate = NEW_OPERATION_SCREENS[screen]
  if (!gate || getFeatureGate(gate)) {
    return false
  }
  navigateHome()
  return true
}
