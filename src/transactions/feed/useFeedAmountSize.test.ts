import { renderHook } from '@testing-library/react-native'
import * as ReactNative from 'react-native'
import { typeScale } from 'src/styles/fonts'
import { useFeedAmountSize } from 'src/transactions/feed/useFeedAmountSize'

function atWidth(width: number) {
  jest
    .spyOn(ReactNative, 'useWindowDimensions')
    .mockReturnValue({ width, height: 568, scale: 2, fontScale: 1 })
  return renderHook(() => useFeedAmountSize()).result.current
}

describe('useFeedAmountSize', () => {
  afterEach(() => jest.restoreAllMocks())

  it('drops the amount one size under 360 pt wide', () => {
    expect(atWidth(320)).toEqual(typeScale.labelSmall)
  })

  it('keeps the row style from 360 pt up', () => {
    expect(atWidth(360)).toBeUndefined()
    expect(atWidth(402)).toBeUndefined()
  })
})
