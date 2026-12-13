import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import AppLoading, { SHOW_RESTART_BUTTON_TIMEOUT } from 'src/app/AppLoading'
import { restartApp } from 'src/utils/AppRestart'

jest.mock('src/utils/AppRestart')

describe('AppLoading', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.clearAllMocks()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('shows the opening state without a retry button', () => {
    const { getByText, getByTestId, queryByTestId } = render(<AppLoading />)
    expect(getByText('appLoading.openingV5')).toBeTruthy()
    expect(getByTestId('AppLoading/Spinner')).toBeTruthy()
    expect(queryByTestId('RestartButton')).toBeNull()
    expect(queryByTestId('AppLoading/Slow')).toBeNull()
  })

  it('offers a retry after 10 seconds and keeps the opening line', async () => {
    const { getByText, getByTestId } = render(<AppLoading />)
    await act(async () => {
      jest.advanceTimersByTime(SHOW_RESTART_BUTTON_TIMEOUT)
    })
    expect(getByText('appLoading.openingV5')).toBeTruthy()
    expect(getByTestId('AppLoading/Slow')).toHaveTextContent('appLoading.slowV5')
    expect(getByTestId('RestartButton')).toHaveTextContent('common.retry')
    fireEvent.press(getByTestId('RestartButton'))
    expect(restartApp).toHaveBeenCalledTimes(1)
  })
})
