import { render } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet } from 'react-native'
import BackButton from 'src/components/BackButton'
import CustomHeader from 'src/components/header/CustomHeader'

// BackButton's touchable is padded 16 and shifted left -16, so the chevron starts where
// the header's left slot starts; the slot inset is what keeps it off the screen edge.
function chevronX(tree: ReturnType<typeof render>) {
  const root: any = tree.toJSON()
  const hs: any = StyleSheet.flatten(root.props.style)
  const headerPad = hs.paddingLeft ?? hs.paddingHorizontal ?? hs.padding ?? 0
  const slot: any = StyleSheet.flatten(tree.getByTestId('CustomHeaderLeftContent').props.style)
  const slotOffset =
    Number(slot.left ?? 0) + Number(slot.marginLeft ?? 0) + Number(slot.paddingLeft ?? 0)
  return Number(headerPad) + slotOffset
}

describe('CustomHeader back chevron inset', () => {
  it('keeps the back chevron off the screen edge when a caller passes paddingHorizontal 16', () => {
    const tree = render(<CustomHeader style={{ paddingHorizontal: 16 }} left={<BackButton />} />)
    expect(chevronX(tree)).toBeGreaterThanOrEqual(16)
  })

  it('keeps the back chevron at 16 when a caller passes no padding', () => {
    const tree = render(<CustomHeader left={<BackButton />} />)
    expect(chevronX(tree)).toBe(16)
  })
})
