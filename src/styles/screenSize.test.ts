function loadWith(width: number, height: number) {
  let mods: {
    screen: typeof import('src/styles/screenSize')
    fonts: typeof import('src/styles/fonts')
    layout: typeof import('src/styles/layout')
    styles: typeof import('src/styles/styles')
  } = undefined as any
  jest.isolateModules(() => {
    // isolateModules gives a fresh react-native too, so mock the copy these modules see.
    const { Dimensions } = require('react-native')
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width, height, scale: 2, fontScale: 1 })
    mods = {
      screen: require('src/styles/screenSize'),
      fonts: require('src/styles/fonts'),
      layout: require('src/styles/layout'),
      styles: require('src/styles/styles'),
    }
  })
  jest.restoreAllMocks()
  return mods
}

describe('small screens', () => {
  it.each([
    [320, 568, true],
    [375, 667, true],
    [360, 640, true],
    [360, 780, false],
    [375, 812, false],
    [402, 874, false],
  ])('%ix%i compact is %s', (w, h, expected) => {
    expect(loadWith(w, h).screen.isCompactScreen).toBe(expected)
  })

  it('keeps every size on a normal phone', () => {
    const { fonts, layout, styles } = loadWith(402, 874)
    expect(fonts.typeScale.titleLarge).toMatchObject({ fontSize: 32, lineHeight: 36 })
    expect(fonts.typeScale.labelMedium).toMatchObject({ fontSize: 16, lineHeight: 24 })
    expect(layout.Layout).toMatchObject({ cardPadding: 16, tilePadding: 14.5, sectionGap: 24 })
    expect(styles.Spacing.Thick24).toBe(24)
    expect(styles.Spacing.XLarge48).toBe(48)
  })

  it('steps titles and spacing down on a compact phone, never body under 14', () => {
    const { fonts, layout, styles } = loadWith(320, 568)
    expect(fonts.typeScale.titleLarge).toMatchObject({ fontSize: 28, lineHeight: 32 })
    expect(fonts.typeScale.titleMedium).toMatchObject({ fontSize: 22, lineHeight: 28 })
    expect(fonts.typeScale.bodyLarge).toMatchObject({ fontSize: 16, lineHeight: 24 })
    expect(fonts.typeScale.bodyMedium).toMatchObject({ fontSize: 15, lineHeight: 22 })
    expect(fonts.typeScale.bodySmall).toMatchObject({ fontSize: 14, lineHeight: 20 })
    expect(layout.Layout).toMatchObject({
      screenMargin: 16,
      cardPadding: 12,
      tilePadding: 12,
      sectionGap: 16,
    })
    expect(styles.Spacing.Regular16).toBe(16)
    expect(styles.Spacing.Thick24).toBe(20)
    expect(styles.Spacing.Large32).toBe(24)
    expect(styles.Spacing.XLarge48).toBe(32)
  })
})
