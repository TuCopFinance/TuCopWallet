import type { TFunction } from 'i18next'
import { priceCostLabel } from 'src/swap/exchangeFormat'
import {
  isNoGoodPriceError,
  isPriceRefusal,
  quoteRefusalDetail,
  SwapPriceCost,
} from 'src/swap/quoteGuards'
import networkConfig from 'src/web3/networkConfig'

// Why a Pesos leg (Retirar, Pagar, Recargar) was refused for its price, in
// the same terms as Cambiar. Null when the refusal was not about the price.
export type RampPriceRefusal = 'too_large' | 'loss_too_large' | 'no_good_price'

export function rampPriceRefusal(error: unknown): RampPriceRefusal | null {
  const detail = quoteRefusalDetail(error)
  if (detail === 'amount_too_large') return 'too_large'
  if (detail === 'loss_too_large') return 'loss_too_large'
  if (isNoGoodPriceError(error)) return 'no_good_price'
  return null
}

// Refused for its price, checked or not, by us or by the backend. The
// wallet's own Mento quote has no such check, so it is never tried after one.
export function isRampPriceRefusal(error: unknown): boolean {
  return isPriceRefusal(error) || rampPriceRefusal(error) !== null
}

// The refusal line, as in Cambiar. Without a real "Prueba con hasta" link
// it asks for another amount; Dolares are named only where the screen can
// use them instead.
export function rampPriceRefusalText(
  t: TFunction,
  refusal: RampPriceRefusal,
  { hasTryUpTo = false, tryDollars = false }: { hasTryUpTo?: boolean; tryDollars?: boolean } = {}
): string {
  const parts =
    refusal === 'no_good_price'
      ? [t('swapFlow.amount.noGoodPrice')]
      : [
          t(
            refusal === 'loss_too_large'
              ? 'swapFlow.amount.lossTooLarge'
              : 'swapFlow.amount.tooLargeNow'
          ),
          ...(hasTryUpTo ? [] : [t('swapFlow.amount.tryAnother')]),
        ]
  if (tryDollars) parts.push(t('pesosUnavailable.tryDollars'))
  return parts.join(' ')
}

// The ramp's Pesos legs always have Pesos on one side, and the cost is told in Pesos.
export function rampPriceCostLabel(t: TFunction, cost: SwapPriceCost) {
  return priceCostLabel(t, cost, { tokenId: networkConfig.copmTokenId, symbol: 'COPm' })
}
