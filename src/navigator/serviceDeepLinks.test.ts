import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { redirectTurnedOffDeepLink } from 'src/navigator/serviceDeepLinks'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'

jest.mock('src/statsig')

const NEW_OPERATIONS: [Screens, StatsigFeatureGates][] = [
  [Screens.TabSwap, StatsigFeatureGates.SHOW_SWAP],
  [Screens.SwapScreenWithBack, StatsigFeatureGates.SHOW_SWAP],
  [Screens.SwapEnterAmount, StatsigFeatureGates.SHOW_SWAP],
  [Screens.SwapReview, StatsigFeatureGates.SHOW_SWAP],
  [Screens.GoldBuyPayWith, StatsigFeatureGates.SHOW_GOLD],
  [Screens.GoldBuyEnterAmount, StatsigFeatureGates.SHOW_GOLD],
  [Screens.GoldBuyConfirmation, StatsigFeatureGates.SHOW_GOLD],
  [Screens.ReFiColombiaSubsidies, StatsigFeatureGates.SHOW_SUBSIDY],
]

describe('redirectTurnedOffDeepLink', () => {
  beforeEach(() => jest.clearAllMocks())

  it.each(NEW_OPERATIONS)('sends %s home only while %s is off', (screen, serviceGate) => {
    jest.mocked(getFeatureGate).mockImplementation((gate) => gate !== serviceGate)
    expect(redirectTurnedOffDeepLink(screen)).toBe(true)
    expect(navigateHome).toHaveBeenCalledTimes(1)

    jest.mocked(getFeatureGate).mockImplementation((gate) => gate === serviceGate)
    expect(redirectTurnedOffDeepLink(screen)).toBe(false)
    expect(navigateHome).toHaveBeenCalledTimes(1)
  })

  it.each([
    Screens.GoldHome,
    Screens.GoldSellEnterAmount,
    Screens.EarnHome,
    Screens.WalletConnectSessions,
    Screens.TuCOPRampOrdersScreen,
  ])('never closes %s, where the user sees or takes out what they have', (screen) => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    expect(redirectTurnedOffDeepLink(screen)).toBe(false)
    expect(navigateHome).not.toHaveBeenCalled()
  })
})
