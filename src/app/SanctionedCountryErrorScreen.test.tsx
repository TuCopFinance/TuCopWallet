import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import SanctionedCountryErrorScreen from 'src/app/SanctionedCountryErrorScreen'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'

describe('SanctionedCountryErrorScreen', () => {
  it('explains the country block and only offers help', () => {
    const { getByText, getByTestId } = render(<SanctionedCountryErrorScreen />)
    expect(getByText('sanctionedV5.title')).toBeTruthy()
    expect(getByText('sanctionedV5.body')).toBeTruthy()
    fireEvent.press(getByTestId('SanctionedCountry/Help'))
    expect(navigate).toHaveBeenCalledWith(Screens.SupportContact)
  })
})
