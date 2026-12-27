import { act, render } from '@testing-library/react-native'
import * as React from 'react'
import PincodeDisplay from 'src/pincode/PincodeDisplay'

describe('PincodeDisplay', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('shows a filled dot for every typed digit once the last one hides', async () => {
    const { getAllByTestId, rerender, queryByText } = render(
      <PincodeDisplay pin="1" maxLength={4} />
    )
    rerender(<PincodeDisplay pin="12" maxLength={4} />)
    expect(queryByText('2')).toBeTruthy()
    expect(getAllByTestId('PincodeDisplay/DotFilled')).toHaveLength(1)

    await act(async () => {
      jest.advanceTimersByTime(2000)
    })
    expect(queryByText('2')).toBeNull()
    expect(getAllByTestId('PincodeDisplay/DotFilled')).toHaveLength(2)
    expect(getAllByTestId('PincodeDisplay/DotEmpty')).toHaveLength(2)
  })
})
