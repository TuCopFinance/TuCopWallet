import React from 'react'
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import LinearGradient from 'react-native-linear-gradient'
import Touchable from 'src/components/Touchable'
import InfoIcon from 'src/icons/status/InfoIcon'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Layout } from 'src/styles/layout'

export type MoneyTileKind = 'pesos' | 'dollars' | 'gold' | 'investments'

interface Props {
  kind: MoneyTileKind
  label: string
  value: string
  subtitle?: string
  // Short note shown as a small info icon beside the label, so the tile keeps
  // its height. Read out with the tile; the screen the tile opens explains it.
  labelNote?: string
  icon?: React.ReactNode
  full?: boolean
  onPress: () => void
  testID?: string
}

const TILE_STYLE: Record<
  MoneyTileKind,
  { colors: string[]; locations?: number[]; text: string; sub: string; border: string }
> = {
  pesos: {
    colors: [Colors.white, Colors.white],
    text: Colors.primary,
    sub: Colors.gray4,
    border: Colors.primary10,
  },
  dollars: {
    colors: [Colors.balanceCardGreenStart, Colors.balanceCardGreenMid, Colors.balanceCardGreenEnd],
    text: Colors.white,
    sub: 'rgba(255,255,255,0.85)',
    border: 'transparent',
  },
  gold: {
    colors: [Colors.balanceCardGoldPeak, Colors.balanceCardGoldMid, Colors.balanceCardGoldEnd],
    locations: [0, 0.55, 1],
    text: Colors.balanceCardGoldStart,
    sub: Colors.balanceCardGoldStart,
    border: 'transparent',
  },
  investments: {
    colors: [Colors.balanceCardBlueStart, Colors.balanceCardBlueMid, Colors.balanceCardBlueEnd],
    text: Colors.white,
    sub: 'rgba(255,255,255,0.85)',
    border: 'transparent',
  },
}

const VALUE_SIZE = 17
const VALUE_SIZE_FULL = 24
// Average glyph width relative to font size for the amount font.
const GLYPH_RATIO = 0.62

// adjustsFontSizeToFit is iOS-only, so the size is fitted to the tile width up front and the
// amount never truncates on small Android phones.
export function fitValueSize(value: string, screenWidth: number, full: boolean) {
  const max = full ? VALUE_SIZE_FULL : VALUE_SIZE
  const available = full
    ? screenWidth - 2 * Layout.screenMargin - 2 * Layout.tilePadding
    : (screenWidth - 2 * Layout.screenMargin - Layout.cardGap) / 2 - 2 * Layout.tilePadding
  const fitted = Math.floor(available / (Math.max(value.length, 1) * GLYPH_RATIO))
  return Math.max(12, Math.min(max, fitted))
}

export function MoneyTile({
  kind,
  label,
  value,
  subtitle,
  labelNote,
  icon,
  full,
  onPress,
  testID,
}: Props) {
  const tile = TILE_STYLE[kind]
  const { width } = useWindowDimensions()
  const valueSize = fitValueSize(value, width, !!full)
  return (
    <View style={[styles.wrap, full && styles.wrapFull]}>
      <Touchable
        onPress={onPress}
        borderRadius={Layout.tileRadius}
        testID={testID ?? `MoneyTile/${kind}`}
        accessibilityRole="button"
        accessibilityLabel={labelNote ? `${label} ${value}, ${labelNote}` : `${label} ${value}`}
      >
        <LinearGradient
          colors={tile.colors}
          locations={tile.locations}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.tile, full && styles.tileFull, { borderColor: tile.border }]}
        >
          <View style={styles.head}>
            <View style={styles.labelRow}>
              <Text style={[styles.label, { color: tile.sub }]} numberOfLines={1}>
                {label}
              </Text>
              {!!labelNote && (
                <InfoIcon
                  size={14}
                  color={tile.sub as Colors}
                  testID={`${testID ?? `MoneyTile/${kind}`}/LabelNote`}
                />
              )}
            </View>
            {icon}
          </View>
          <Text
            style={[
              styles.value,
              full && styles.valueFull,
              { color: tile.text, fontSize: valueSize },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.5}
            // fitValueSize already sizes it to the tile; Android has no shrink-to-fit to undo a scale.
            maxFontSizeMultiplier={1}
          >
            {value}
          </Text>
          {!!subtitle && (
            <Text style={[styles.subtitle, { color: tile.sub }]} numberOfLines={2}>
              {subtitle}
            </Text>
          )}
        </LinearGradient>
      </Touchable>
    </View>
  )
}

// Two columns, 8 apart; children are MoneyTile.
export function MoneyTileGrid({
  children,
  testID,
}: {
  children: React.ReactNode
  testID?: string
}) {
  const items = React.Children.toArray(children)
  const rows: React.ReactNode[][] = []
  for (let i = 0; i < items.length; i += 2) {
    rows.push(items.slice(i, i + 2))
  }
  return (
    <View style={styles.grid} testID={testID}>
      {rows.map((row, index) => (
        <View key={index} style={styles.gridRow}>
          {row}
          {row.length === 1 && <View style={styles.wrap} />}
        </View>
      ))}
    </View>
  )
}

export default MoneyTile

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    borderRadius: Layout.tileRadius,
  },
  wrapFull: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    alignSelf: 'stretch',
  },
  tile: {
    borderRadius: Layout.tileRadius,
    borderWidth: 1.5,
    padding: Layout.tilePadding,
    gap: 4,
    minHeight: 78,
    overflow: 'hidden',
  },
  tileFull: {
    minHeight: 132,
    justifyContent: 'flex-end',
  },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
  },
  label: {
    ...typeScale.labelSemiBoldSmall,
    flexShrink: 1,
  },
  value: {
    ...typeScale.labelSemiBoldMedium,
    fontSize: 17,
  },
  valueFull: {
    fontSize: 24,
    lineHeight: 30,
  },
  subtitle: {
    ...typeScale.bodyXSmall,
  },
  grid: {
    gap: Layout.cardGap,
  },
  gridRow: {
    flexDirection: 'row',
    gap: Layout.cardGap,
  },
})
