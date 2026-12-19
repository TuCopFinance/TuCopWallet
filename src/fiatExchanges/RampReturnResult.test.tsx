import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import RampReturnResult from 'src/fiatExchanges/RampReturnResult'
import { navigateClearingStack, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'

describe('RampReturnResult', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('confirms the order and goes home', () => {
    const { getByText, getByTestId } = render(<RampReturnResult />)
    expect(getByText('systemNotices.rampReturn.title')).toBeTruthy()
    expect(getByText('systemNotices.rampReturn.body')).toBeTruthy()
    fireEvent.press(getByTestId('RampReturnResult/Done'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('opens Activity', () => {
    const { getByTestId } = render(<RampReturnResult />)
    fireEvent.press(getByTestId('RampReturnResult/SeeActivity'))
    expect(navigateClearingStack).toHaveBeenCalledWith(Screens.TabNavigator, {
      initialScreen: Screens.TabActivity,
    })
  })
})
