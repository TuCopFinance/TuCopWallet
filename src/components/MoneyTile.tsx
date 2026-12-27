import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import LinearGradient from 'react-native-linear-gradient'
import Touchable from 'src/components/Touchable'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Layout } from 'src/styles/layout'

export type MoneyTileKind = 'pesos' | 'dollars' | 'gold' | 'investments'

interface Props {
  kind: MoneyTileKind
  label: string
  value: string
  subtitle?: string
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

export function MoneyTile({ kind, label, value, subtitle, icon, full, onPress, testID }: Props) {
  const tile = TILE_STYLE[kind]
  return (
    <View style={[styles.wrap, full && styles.wrapFull]}>
      <Touchable
        onPress={onPress}
        borderRadius={Layout.tileRadius}
        testID={testID ?? `MoneyTile/${kind}`}
        accessibilityRole="button"
        accessibilityLabel={`${label} ${value}`}
      >
        <LinearGradient
          colors={tile.colors}
          locations={tile.locations}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.tile, full && styles.tileFull, { borderColor: tile.border }]}
        >
          <View style={styles.head}>
            <Text style={[styles.label, { color: tile.sub }]} numberOfLines={1}>
              {label}
            </Text>
            {icon}
          </View>
          <Text
            style={[styles.value, full && styles.valueFull, { color: tile.text }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.5}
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
    shadowColor: Colors.balanceCardBlueStart,
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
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
