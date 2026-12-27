import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import NoActivity from './NoActivity'

describe('NoActivity Component', () => {
  it('renders the shared empty state with a title and a gray line', () => {
    const { getByText, getByTestId } = render(<NoActivity loading={false} error={undefined} />)

    expect(getByTestId('NoActivity/Empty')).toBeTruthy()
    expect(getByText('transactionFeed.noTransactionsTitle')).toBeTruthy()
    expect(getByText('transactionFeed.noTransactions')).toBeTruthy()
  })

  it('shows only the spinner while loading, never the empty state', () => {
    const { getByTestId, queryByTestId, queryByText } = render(
      <NoActivity loading error={undefined} />
    )

    expect(getByTestId('NoActivity/loading')).toBeTruthy()
    expect(queryByTestId('NoActivity/Empty')).toBeNull()
    expect(queryByText('transactionFeed.noTransactions')).toBeNull()
  })

  it('renders error message when error exists', () => {
    const { getByText, getByTestId, queryByText, queryByTestId } = render(
      <NoActivity error={new Error('Something went wrong')} loading />
    )

    expect(queryByTestId('NoActivity/loading')).toBeFalsy()
    expect(queryByText('transactionFeed.noTransactions')).toBeFalsy()
    expect(getByTestId('NoActivity/Error')).toBeTruthy()
    expect(queryByTestId('NoActivity/Empty')).toBeNull()
    expect(getByText('errorLoadingActivity.0')).toBeTruthy()
    expect(getByText('errorLoadingActivity.1')).toBeTruthy()
  })

  it('offers a retry on the error', () => {
    const onRetry = jest.fn()
    const { getByTestId } = render(
      <NoActivity error={new Error('Something went wrong')} onRetry={onRetry} />
    )
    fireEvent.press(getByTestId('NoActivity/Retry'))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
