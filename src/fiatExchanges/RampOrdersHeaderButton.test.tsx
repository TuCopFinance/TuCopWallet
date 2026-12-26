import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import RampOrdersHeaderButton from 'src/fiatExchanges/RampOrdersHeaderButton'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'

describe('RampOrdersHeaderButton', () => {
  it('opens Mis órdenes from the header', () => {
    const { getByTestId } = render(<RampOrdersHeaderButton />)
    expect(getByTestId('ramp-orders')).toHaveTextContent('rampOrders.headerLink')
    fireEvent.press(getByTestId('ramp-orders'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOrdersScreen)
  })
})
