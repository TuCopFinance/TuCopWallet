import { Dimensions, Text } from 'react-native'

export const SMALL_SCREEN_HEIGHT = 740
export const COMPACT_SCREEN_WIDTH = 360

// Read once at start: phones do not change size while the app runs, and the
// shared type scale and spacing are built from it at import time.
const { width, height } = Dimensions.get('window')

export const isCompactScreen = width < COMPACT_SCREEN_WIDTH || height < SMALL_SCREEN_HEIGHT

export function compact<T>(normal: T, small: T): T {
  return isCompactScreen ? small : normal
}

// Caps on the phone's large-text setting. Titles and short labels in fixed-width
// places stop at 1.3x so they do not cut; body text can grow to 1.5x.
export const TITLE_MAX_FONT_SCALE = 1.3
// One-line labels in fixed columns (balance actions, tab bar): a narrower cap.
export const LABEL_MAX_FONT_SCALE = 1.15
export const BODY_MAX_FONT_SCALE = 1.5

// Text.defaultProps is honoured by React 18's jsx runtime; React 19 drops it for
// function components, so replace this when upgrading.
export function capBodyFontScale() {
  const TextWithDefaults = Text as unknown as { defaultProps?: Record<string, unknown> }
  TextWithDefaults.defaultProps = {
    ...TextWithDefaults.defaultProps,
    maxFontSizeMultiplier: BODY_MAX_FONT_SCALE,
  }
}
