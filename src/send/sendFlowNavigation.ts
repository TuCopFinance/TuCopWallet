import { SendOrigin } from 'src/analytics/types'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RecipientType } from 'src/recipients/recipient'

export interface SendFlowTokenParams {
  forceTokenId?: boolean
  defaultTokenIdOverride?: string
}

// Step after "a quien": the chosen address goes on to the amount step.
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
  navigate(Screens.SendEnterAmount, {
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
