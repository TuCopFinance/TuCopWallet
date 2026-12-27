import {
  navigateToDeposit,
  navigateToWithdraw,
  redirectGatedRampDeepLink,
} from 'src/fiatExchanges/rampEntry'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'

jest.mock('src/statsig')

function enableGates(gates: StatsigFeatureGates[]) {
  jest.mocked(getFeatureGate).mockImplementation((gate) => gates.includes(gate))
}

describe('rampEntry', () => {
  beforeEach(() => jest.clearAllMocks())

  it('asks who gets the money when Pagar is on', () => {
    enableGates([StatsigFeatureGates.SHOW_BREB_PAYMENTS])
    navigateToWithdraw()
    expect(navigate).toHaveBeenCalledWith(Screens.WithdrawRecipient)
  })

  it('goes straight to the Retirar chooser when Pagar is off', () => {
    enableGates([
      StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP,
      StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
    ])
    navigateToWithdraw()
    expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'offramp' })
  })

  it('opens the Recargar chooser', () => {
    navigateToDeposit()
    expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'onramp' })
  })

  it('lets a link to the recipient question through when Pagar and a withdraw service are on', () => {
    enableGates([
      StatsigFeatureGates.SHOW_BREB_PAYMENTS,
      StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
    ])
    expect(redirectGatedRampDeepLink(Screens.WithdrawRecipient, {})).toBe(false)
  })

  it('sends a link to the recipient question to the Retirar chooser when Pagar is off', () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP])
    expect(redirectGatedRampDeepLink(Screens.WithdrawRecipient, {})).toBe(true)
    expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'offramp' })
  })

  it('opens the order a link names when P2P purchases are off', () => {
    enableGates([])
    expect(redirectGatedRampDeepLink(Screens.TuCOPRampOnrampFlow, { orderId: 'ord_1' })).toBe(true)
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOrderDetailScreen, { orderId: 'ord_1' })
    expect(navigateHome).not.toHaveBeenCalled()
  })

  it('sends a link to the recipient question home when no withdraw service is on', () => {
    enableGates([])
    expect(redirectGatedRampDeepLink(Screens.WithdrawRecipient, {})).toBe(true)
    expect(navigateHome).toHaveBeenCalled()
  })
})
