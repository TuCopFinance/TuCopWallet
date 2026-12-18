import { render } from '@testing-library/react-native'
import React from 'react'
import EarnConfirmationScreen from 'src/earn/EarnConfirmationScreen'
import { Screens } from 'src/navigator/Screens'
import { getMockStackScreenProps } from 'test/utils'
import { mockEarnPositions } from 'test/values'

jest.mock('src/earn/EarnDepositReview', () => ({
  __esModule: true,
  default: ({ params }: any) =>
    jest
      .requireActual('react')
      .createElement(
        jest.requireActual('react-native').Text,
        { testID: 'DepositReview' },
        params.mode
      ),
}))
jest.mock('src/earn/EarnWithdrawReview', () => ({
  __esModule: true,
  default: ({ params }: any) =>
    jest
      .requireActual('react')
      .createElement(
        jest.requireActual('react-native').Text,
        { testID: 'WithdrawReview' },
        params.mode
      ),
}))

const pool = mockEarnPositions[0]

describe('EarnConfirmationScreen', () => {
  it.each(['deposit', 'swap-deposit'] as const)('renders the deposit review for %s', (mode) => {
    const props = getMockStackScreenProps(Screens.EarnConfirmationScreen, {
      pool,
      mode,
      inputAmount: '1',
      useMax: false,
    } as any)
    const { getByTestId } = render(<EarnConfirmationScreen {...props} />)
    expect(getByTestId('DepositReview')).toHaveTextContent(mode)
  })

  it.each(['withdraw', 'claim-rewards', 'exit'] as const)(
    'renders the withdraw review for %s',
    (mode) => {
      const props = getMockStackScreenProps(Screens.EarnConfirmationScreen, {
        pool,
        mode,
        useMax: true,
      })
      const { getByTestId } = render(<EarnConfirmationScreen {...props} />)
      expect(getByTestId('WithdrawReview')).toHaveTextContent(mode)
    }
  )
})
