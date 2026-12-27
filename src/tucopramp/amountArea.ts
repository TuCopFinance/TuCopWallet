import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

// The amount line (titleLarge plus its padding) and a two-line bodySmall error under it.
export const AMOUNT_AREA_HEIGHT =
  typeScale.titleLarge.lineHeight +
  2 * Spacing.Smallest8 +
  Spacing.Smallest8 +
  2 * typeScale.bodySmall.lineHeight
