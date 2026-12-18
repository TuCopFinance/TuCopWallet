import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import ErrorScreen from 'src/app/ErrorScreen'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { restartApp } from 'src/utils/AppRestart'

jest.mock('src/utils/AppRestart')

const mockRoute = {
  name: Screens.ErrorScreen as Screens.ErrorScreen,
  key: '1',
  params: { errorMessage: 'appInitFailed' },
}

describe('ErrorScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows the v5 copy and never the raw error key', () => {
    const { getByText, queryByText } = render(<ErrorScreen route={mockRoute} />)
    expect(getByText('appInitError.titleV5')).toBeTruthy()
    expect(getByText('appInitError.bodyV5')).toBeTruthy()
    expect(queryByText(/appInitFailed/)).toBeNull()
  })

  it('does not show a message passed as a prop either', () => {
    const { queryByText } = render(<ErrorScreen route={mockRoute} errorMessage={'Déjà vu'} />)
    expect(queryByText(/Déjà vu/)).toBeNull()
  })

  it('retries and opens help', () => {
    const { getByTestId } = render(<ErrorScreen route={mockRoute} />)
    fireEvent.press(getByTestId('ErrorContinueButton'))
    expect(restartApp).toHaveBeenCalledTimes(1)
    fireEvent.press(getByTestId('ErrorScreen/Help'))
    expect(navigate).toHaveBeenCalledWith(Screens.SupportContact)
  })
})
