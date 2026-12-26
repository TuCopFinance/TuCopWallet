import { render } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet, View } from 'react-native'
import BackButton from 'src/components/BackButton'
import CustomHeader from 'src/components/header/CustomHeader'

// BackButton's touchable is padded 16 and shifted left -16, so the chevron starts where the
// header's left slot starts. The caller's paddingHorizontal is the one owner of the side margin.
function pad(style: any) {
  const s: any = StyleSheet.flatten(style) ?? {}
  return Number(s.paddingLeft ?? s.paddingHorizontal ?? s.padding ?? 0)
}

function chevronX(tree: ReturnType<typeof render>) {
  let x = 0
  const start: any = tree.getByTestId('CustomHeaderLeftContent')
  let node: any = start
  while (node) {
    if (typeof node.type === 'string') {
      const s: any = StyleSheet.flatten(node.props?.style) ?? {}
      x += Number(s.left ?? 0) + Number(s.marginLeft ?? 0)
      if (node !== start) {
        x += pad(node.props.style)
      }
    }
    node = node.parent
  }
  return x
}

describe('CustomHeader back chevron inset', () => {
  it('puts the chevron at 16 when the caller passes paddingHorizontal 16', () => {
    const tree = render(<CustomHeader style={{ paddingHorizontal: 16 }} left={<BackButton />} />)
    expect(chevronX(tree)).toBe(16)
  })

  it('does not add a second inset when the header sits in a parent that pads 16', () => {
    const tree = render(
      <View style={{ paddingHorizontal: 16 }}>
        <CustomHeader left={<BackButton />} />
      </View>
    )
    expect(chevronX(tree)).toBe(16)
  })

  it('keeps the caller padding on both sides so the title stays centered', () => {
    const tree = render(
      <CustomHeader style={{ paddingHorizontal: 16 }} left={<BackButton />} title="T" />
    )
    const s: any = StyleSheet.flatten(tree.toJSON() && (tree.toJSON() as any).props.style)
    expect(s.paddingHorizontal).toBe(16)
    expect(s.paddingLeft).toBeUndefined()
    expect(s.paddingRight).toBeUndefined()
  })
})
