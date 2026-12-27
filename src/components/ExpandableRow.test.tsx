import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Text } from 'react-native'
import ExpandableRow from 'src/components/ExpandableRow'

describe('ExpandableRow', () => {
  it('starts closed and opens and closes in place', () => {
    const { getByTestId, queryByTestId, getByText, queryByText } = render(
      <ExpandableRow title="Penalidad" lines={['Linea uno', 'Linea dos']} testID="Row">
        <Text>Extra</Text>
      </ExpandableRow>
    )
    expect(getByText('Penalidad')).toBeTruthy()
    expect(queryByTestId('Row/Body')).toBeNull()
    expect(queryByText('Linea uno')).toBeNull()

    fireEvent.press(getByTestId('Row/Toggle'))
    expect(getByText('Linea uno')).toBeTruthy()
    expect(getByText('Linea dos')).toBeTruthy()
    expect(getByText('Extra')).toBeTruthy()

    fireEvent.press(getByTestId('Row/Toggle'))
    expect(queryByTestId('Row/Body')).toBeNull()
  })

  it('tells screen readers whether it is open', () => {
    const { getByLabelText, getByTestId } = render(
      <ExpandableRow title="Renovación" lines={['x']} testID="Row" />
    )
    expect(getByLabelText('Renovación')).toHaveProp('accessibilityState', { expanded: false })
    fireEvent.press(getByTestId('Row/Toggle'))
    expect(getByLabelText('Renovación')).toHaveProp('accessibilityState', { expanded: true })
  })
})
