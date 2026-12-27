import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import SwapFinish from 'src/swap/twoStep/SwapFinish'
import { useSwapFinish } from 'src/swap/twoStep/useSwapFinish'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/navigator/NavigationService')
jest.mock('src/swap/twoStep/useSwapFinish', () => ({ useSwapFinish: jest.fn() }))

const mockRemove = jest.fn()

function mockFinish(record: Record<string, unknown>) {
  jest.mocked(useSwapFinish).mockReturnValue({
    record,
    dollars: undefined,
    pesos: undefined,
    sellAmount: new BigNumber(0),
    step2Sent: true,
    issue: null,
    canConfirm: false,
    remove: mockRemove,
    refresh: jest.fn(),
  } as unknown as ReturnType<typeof useSwapFinish>)
}

const renderScreen = () =>
  render(
    <Provider store={createMockStore({})}>
      <SwapFinish {...getMockStackScreenProps(Screens.SwapFinish, { id: 'swap-1' })} />
    </Provider>
  )

describe('SwapFinish', () => {
  beforeEach(() => jest.clearAllMocks())

  it('lets the person take off En curso a step 2 left with nothing on chain', () => {
    mockFinish({ id: 'swap-1', status: 'awaiting_step2', step2SwapId: 'swap-2' })
    const { getByTestId, getByText, queryByTestId } = renderScreen()
    expect(getByTestId('SwapFinish/Sent')).toBeTruthy()
    expect(getByText('swapFlow.twoStep.step2UnknownBody')).toBeTruthy()
    expect(queryByTestId('SwapFinish/Confirm')).toBeNull()
    fireEvent.press(getByTestId('SwapFinish/Sent/Remove'))
    expect(mockRemove).toHaveBeenCalledTimes(1)
    expect(navigateHome).toHaveBeenCalled()
  })

  it('never offers removal while a sent step 2 has a hash to settle', () => {
    mockFinish({
      id: 'swap-1',
      status: 'awaiting_step2',
      step2SwapId: 'swap-2',
      step2TxHash: '0x1111111111111111111111111111111111111111111111111111111111111111',
    })
    const { getByText, queryByTestId } = renderScreen()
    expect(getByText('swapFlow.twoStep.step2SentBody')).toBeTruthy()
    expect(queryByTestId('SwapFinish/Sent/Remove')).toBeNull()
  })
})
