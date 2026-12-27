import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { DetailLine, ReviewDetails } from 'src/swap/ReviewDetails'

describe('ReviewDetails', () => {
  it('renders nothing when there is nothing inside', () => {
    const { queryByTestId } = render(
      <ReviewDetails testID="Details">
        {false}
        {null}
      </ReviewDetails>
    )
    expect(queryByTestId('Details')).toBeNull()
  })

  it('opens on the tap and says first when the loss could not be measured', () => {
    const { getByTestId, queryByTestId } = render(
      <ReviewDetails unmeasured testID="Details">
        <DetailLine label="Fee" value="COP$100" testID="Fee" />
      </ReviewDetails>
    )
    expect(queryByTestId('LineItemRow/Fee')).toBeNull()
    fireEvent.press(getByTestId('Details/Toggle'))
    expect(getByTestId('LineItemRow/Details/LossUnmeasured')).toHaveTextContent(
      'swapFlow.review.lossUnmeasured'
    )
    expect(getByTestId('LineItemRow/Fee')).toHaveTextContent('COP$100')
  })
})
