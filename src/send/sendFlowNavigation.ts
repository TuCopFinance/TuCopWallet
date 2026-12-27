import { SendOrigin } from 'src/analytics/types'
import { navigate, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { RecipientType } from 'src/recipients/recipient'

// A donde, Moneda, Monto, Revisar.
export const SEND_FLOW_STEPS = 4

export interface SendFlowTokenParams {
  forceTokenId?: boolean
  defaultTokenIdOverride?: string
}

// "Que moneda" (step 2) unless the token is already chosen; the token step
// itself skips to the amount when only one token has balance.
export function navigateToSendTokenOrAmount(
  params: StackParamList[Screens.SendEnterAmount],
  options: { replaceCurrent?: boolean } = {}
) {
  const go = options.replaceCurrent ? replace : navigate
  if (params.forceTokenId || params.defaultTokenIdOverride) {
    go(Screens.SendEnterAmount, params)
  } else {
    go(Screens.SendSelectToken, params)
  }
}

// Step after "a quien": the chosen address goes on to the token / amount step.
export function navigateToSendAmountStep({
  address,
  name,
  isFromScan,
  forceTokenId,
  defaultTokenIdOverride,
}: {
  address: string
  name?: string | null
  isFromScan: boolean
} & SendFlowTokenParams) {
  navigateToSendTokenOrAmount({
    isFromScan,
    forceTokenId,
    defaultTokenIdOverride,
    origin: SendOrigin.AppSendFlow,
    recipient: {
      address,
      name: name ?? undefined,
      recipientType: RecipientType.Address,
    },
  })
}
