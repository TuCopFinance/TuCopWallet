import { render } from '@testing-library/react-native'
import React from 'react'
import { BuyProgressRows } from 'src/gold/GoldBuyConfirmation'

jest.mock('src/statsig')

describe('BuyProgressRows', () => {
  it('shows prepare and buy rows while the approval is being sent', () => {
    const { getByTestId } = render(<BuyProgressRows steps={2} sent={0} />)
    expect(getByTestId('GoldBuyConfirmation/Step/prepare')).toHaveTextContent(
      'swapFlow.progress.inProgress'
    )
    expect(getByTestId('GoldBuyConfirmation/Step/buy')).toHaveTextContent('goldFlow.progress.buy')
  })

  it('marks the approval done once it is sent', () => {
    const { getByTestId } = render(<BuyProgressRows steps={2} sent={1} />)
    expect(getByTestId('GoldBuyConfirmation/Step/prepare')).toHaveTextContent('done')
    expect(getByTestId('GoldBuyConfirmation/Step/buy')).toHaveTextContent(
      'swapFlow.progress.inProgress'
    )
  })

  it('shows only the buy row with one transaction', () => {
    const { queryByTestId, getByTestId } = render(<BuyProgressRows steps={1} sent={0} />)
    expect(queryByTestId('GoldBuyConfirmation/Step/prepare')).toBeNull()
    expect(getByTestId('GoldBuyConfirmation/Step/buy')).toBeTruthy()
  })
})
