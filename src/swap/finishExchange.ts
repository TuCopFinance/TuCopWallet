import {
  navigate,
  navigateClearingStack,
  navigateHome,
  navigateHomeAndThenToScreen,
  popToScreen,
} from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { ExchangeOrigin } from 'src/swap/types'

// Where "Listo" goes after a swap or a gold buy/sell, by where the user
// started it.
export function finishExchange(origin: ExchangeOrigin | undefined) {
  switch (origin) {
    case 'home':
      navigateHome()
      return
    case 'tokenDetails':
      popBackTo(Screens.TokenDetails)
      return
    case 'payKey':
      navigate(Screens.BridgeRampPay)
      return
    case 'earn':
      popBackTo(Screens.EarnPoolInfoScreen)
      return
    case 'gold':
      navigateHomeAndThenToScreen(Screens.GoldHome)
      return
    case 'activity':
    default:
      navigateClearingStack(Screens.TabNavigator, { initialScreen: Screens.TabActivity })
  }
}

// popToScreen only reads the route name; the screen below keeps its own
// params, so none are passed.
function popBackTo(routeName: Screens.TokenDetails | Screens.EarnPoolInfoScreen) {
  popToScreen(...([routeName] as unknown as Parameters<typeof popToScreen>))
}
