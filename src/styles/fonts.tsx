import { Platform, StyleSheet } from 'react-native'
import { compact } from 'src/styles/screenSize'

export const Inter = {
  Regular: Platform.OS === 'android' ? 'RedHatDisplayRegular' : 'RedHatDisplay-Regular',
  Medium: Platform.OS === 'android' ? 'RedHatDisplayMedium' : 'RedHatDisplay-Medium',
  SemiBold: Platform.OS === 'android' ? 'RedHatDisplaySemiBold' : 'RedHatDisplay-SemiBold',
  Bold: Platform.OS === 'android' ? 'RedHatDisplayBold' : 'RedHatDisplay-Bold',
}

// Every text style in feature code comes from `typeScale`. Font sizes are
// the SAME across iOS and Android; a prior Platform.select() branch on
// medium keys shipped 12pt on Android + 16pt on iOS for what was
// supposed to be the same style, producing a real cross-platform bug.
// Removed. See .claude/rules/design-system.md §2.
// On compact screens (src/styles/screenSize.ts) titles and 16-18 sizes step
// down; 14 and below never change, so body text stays readable.
export const typeScale = StyleSheet.create({
  titleLarge: {
    fontFamily: Inter.Bold,
    fontSize: compact(32, 28),
    lineHeight: compact(36, 32),
    letterSpacing: -0.32,
  },
  titleMedium: {
    fontFamily: Inter.Bold,
    fontSize: compact(24, 22),
    lineHeight: compact(32, 28),
  },
  titleSmall: {
    fontFamily: Inter.Bold,
    fontSize: compact(20, 18),
    lineHeight: compact(28, 24),
  },
  titleXSmall: {
    fontFamily: Inter.Bold,
    fontSize: 16,
    lineHeight: 20,
  },
  labelSemiBoldLarge: {
    fontFamily: Inter.SemiBold,
    fontSize: compact(18, 16),
    lineHeight: compact(28, 24),
  },
  labelSemiBoldMedium: {
    fontFamily: Inter.SemiBold,
    fontSize: compact(16, 15),
    lineHeight: compact(24, 22),
  },
  labelSemiBoldSmall: {
    fontFamily: Inter.SemiBold,
    fontSize: 14,
    lineHeight: 20,
  },
  labelSemiBoldXSmall: {
    fontFamily: Inter.SemiBold,
    fontSize: 12,
    lineHeight: 16,
  },
  labelLarge: {
    fontFamily: Inter.Medium,
    fontSize: compact(18, 16),
    lineHeight: compact(28, 24),
  },
  labelMedium: {
    fontFamily: Inter.Medium,
    fontSize: compact(16, 15),
    lineHeight: compact(24, 22),
  },
  labelSmall: {
    fontFamily: Inter.Medium,
    fontSize: 14,
    lineHeight: 20,
  },
  labelXSmall: {
    fontFamily: Inter.Medium,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.12,
  },
  labelXXSmall: {
    fontFamily: Inter.Medium,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.2,
  },
  bodyLarge: {
    fontFamily: Inter.Regular,
    fontSize: compact(18, 16),
    lineHeight: compact(28, 24),
  },
  bodyMedium: {
    fontFamily: Inter.Regular,
    fontSize: compact(16, 15),
    lineHeight: compact(24, 22),
  },
  bodySmall: {
    fontFamily: Inter.Regular,
    fontSize: 14,
    lineHeight: 20,
  },
  bodyXSmall: {
    fontFamily: Inter.Regular,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.12,
  },
  bodyXXSmall: {
    fontFamily: Inter.Regular,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.2,
  },
})
