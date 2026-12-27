import { RAMP_PROVIDERS, RampDirection } from 'src/fiatExchanges/rampProviders'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'

// Entry points into the ramp chooser (SelectRampProvider). Every surface that
// lets the user add or take out money goes through these helpers. The legacy
// cash-in/out screens are gone, so the chooser is the only path; when no ramp
// is on for the direction it shows its "no options" text.

// True when at least one ramp (TuCOP Ramp P2P or TuCOP Ramp) is enabled for
// the given direction.
export function isRampDirectionEnabled(direction: RampDirection): boolean {
  return RAMP_PROVIDERS.some((provider) => getFeatureGate(provider.gate[direction]))
}

// Retirar asks first who gets the money: the user (Retirar steps) or another person's Bre-B key
// (Pagar). Without Pagar there is nothing to ask.
export function navigateToWithdraw() {
  if (getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)) {
    navigate(Screens.WithdrawRecipient)
  } else {
    navigate(Screens.SelectRampProvider, { direction: 'offramp' })
  }
}

export function navigateToDeposit() {
  navigate(Screens.SelectRampProvider, { direction: 'onramp' })
}

type RampScreenGate =
  | { direction: RampDirection; gate: StatsigFeatureGates }
  | { direction: RampDirection; gate: null } // the chooser: any gate for the direction

function directionFromParams(params: Record<string, unknown>): RampDirection {
  return params.direction === 'onramp' ? 'onramp' : 'offramp'
}

function rampScreenGate(screen: string, params: Record<string, unknown>): RampScreenGate | null {
  switch (screen) {
    case Screens.TuCOPRampOfframpFlow:
      return { direction: 'offramp', gate: StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP }
    case Screens.TuCOPRampOnrampFlow:
      return { direction: 'onramp', gate: StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP }
    case Screens.BridgeRampFlow: {
      const direction = directionFromParams(params)
      return {
        direction,
        gate:
          direction === 'onramp'
            ? StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP
            : StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
      }
    }
    case Screens.DepositReceiveChoice:
    case Screens.DepositKey:
    case Screens.DepositArrived:
      return { direction: 'onramp', gate: StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP }
    // Retirar steps carry a draft built on the way: they only open from the Retirar entry,
    // which asks for the PIN first, so a link to one always lands on the chooser.
    case Screens.WithdrawEnterAmount:
    case Screens.WithdrawDestination:
    case Screens.WithdrawAddBreBKey:
    case Screens.WithdrawBankAccount:
    case Screens.WithdrawMethod:
      return { direction: 'offramp', gate: StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP }
    case Screens.SelectRampProvider:
      return { direction: directionFromParams(params), gate: null }
    // The recipient question exists only with Pagar on; without it a link lands on the chooser.
    case Screens.WithdrawRecipient:
      return getFeatureGate(StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)
        ? { direction: 'offramp', gate: null }
        : { direction: 'offramp', gate: StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP }
    default:
      return null
  }
}

// Guards deep links (e.g. push notifications through /openScreen) that point
// at a ramp screen. Every ramp flow opens through the chooser, which unlocks the
// wallet (PIN) before any signed read: a deep link into a flow lands on the
// chooser for its direction when that direction has a ramp on, or on home
// otherwise. Returns true when it took care of the navigation; false when the
// target is not a ramp flow (or is the chooser itself) and the caller should
// navigate as usual.
export function redirectGatedRampDeepLink(
  screen: string,
  params: Record<string, unknown>
): boolean {
  const target = rampScreenGate(screen, params)
  if (!target) {
    return false
  }
  const allowed = target.gate
    ? getFeatureGate(target.gate)
    : isRampDirectionEnabled(target.direction)
  if (allowed && !target.gate) {
    return false
  }
  // The service is off, but the link names an order the user already has.
  if (
    !allowed &&
    screen === Screens.TuCOPRampOnrampFlow &&
    typeof params.orderId === 'string' &&
    params.orderId
  ) {
    navigate(Screens.TuCOPRampOrderDetailScreen, { orderId: params.orderId })
    return true
  }
  if (isRampDirectionEnabled(target.direction)) {
    navigate(Screens.SelectRampProvider, { direction: target.direction })
  } else {
    navigateHome()
  }
  return true
}
