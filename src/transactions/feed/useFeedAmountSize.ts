import { useWindowDimensions } from 'react-native'
import { typeScale } from 'src/styles/fonts'

export const NARROW_FEED_WIDTH = 360

// Under 360 pt wide the amount drops one size so a title like "Recibido" stays whole.
export function useFeedAmountSize() {
  return useWindowDimensions().width < NARROW_FEED_WIDTH ? typeScale.labelSmall : undefined
}
