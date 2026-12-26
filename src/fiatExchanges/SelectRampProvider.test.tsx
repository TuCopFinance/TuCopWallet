import { render } from '@testing-library/react-native'
import * as React from 'react'
import SelectRampProvider from 'src/fiatExchanges/SelectRampProvider'
import { Screens } from 'src/navigator/Screens'
import { getMockStackScreenProps } from 'test/utils'

jest.mock('src/fiatExchanges/OnrampChooser', () => {
  const { createElement } = jest.requireActual('react')
  const { Text } = jest.requireActual('react-native')
  return () => createElement(Text, { testID: 'onramp-chooser' })
})
jest.mock('src/fiatExchanges/WithdrawChooser', () => {
  const { createElement } = jest.requireActual('react')
  const { Text } = jest.requireActual('react-native')
  return () => createElement(Text, { testID: 'withdraw-chooser' })
})

describe('SelectRampProvider', () => {
  it('opens Recargar for the onramp direction', () => {
    const props = getMockStackScreenProps(Screens.SelectRampProvider, { direction: 'onramp' })
    const { getByTestId, queryByTestId } = render(<SelectRampProvider {...props} />)
    expect(getByTestId('onramp-chooser')).toBeTruthy()
    expect(queryByTestId('withdraw-chooser')).toBeNull()
    expect(props.navigation.setOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        headerTitle: 'rampProviders.onramp.title',
        headerRight: expect.any(Function),
      })
    )
  })

  it('opens Retirar for the offramp direction', () => {
    const props = getMockStackScreenProps(Screens.SelectRampProvider, { direction: 'offramp' })
    const { getByTestId } = render(<SelectRampProvider {...props} />)
    expect(getByTestId('withdraw-chooser')).toBeTruthy()
    expect(props.navigation.setOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        headerTitle: 'tokenDetails.actions.withdraw',
        headerRight: expect.any(Function),
      })
    )
  })
})
