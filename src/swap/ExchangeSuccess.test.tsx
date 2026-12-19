import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import { navigate, navigateClearingStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import ExchangeSuccess from 'src/swap/ExchangeSuccess'
import { finishExchange } from 'src/swap/finishExchange'
import { setLastSwapPair } from 'src/swap/slice'
import { createMockStore } from 'test/utils'
import { mockCeloTokenId, mockCusdTokenId } from 'test/values'

jest.mock('src/swap/finishExchange')

const hash = '0x1111111111111111111111111111111111111111111111111111111111111111'

function renderSuccess(origin?: 'home' | 'payKey') {
  const store = createMockStore({})
  const tree = render(
    <Provider store={store}>
      <ExchangeSuccess
        fromTokenId={mockCeloTokenId}
        toTokenId={mockCusdTokenId}
        fromAmount="10"
        toAmount="24.21"
        transactionHash={hash}
        origin={origin}
      />
    </Provider>
  )
  return { ...tree, store }
}

describe('ExchangeSuccess', () => {
  beforeEach(() => jest.clearAllMocks())

  it('says what was swapped, saves the pair and Listo goes to the origin', () => {
    const { getByText, getByTestId, store } = renderSuccess('home')
    expect(getByText('swapFlow.success.title', { exact: false })).toBeTruthy()
    expect(getByText('swapFlow.success.body', { exact: false })).toBeTruthy()
    expect(store.getActions()).toContainEqual(
      setLastSwapPair({ fromTokenId: mockCeloTokenId, toTokenId: mockCusdTokenId })
    )
    fireEvent.press(getByTestId('ExchangeSuccess/Done'))
    expect(finishExchange).toHaveBeenCalledWith('home')
  })

  it('continues the key payment after a swap made to pay', () => {
    const { getByText, getByTestId } = renderSuccess('payKey')
    expect(getByText('bridgeRampPay.swapDone.title', { exact: false })).toBeTruthy()
    expect(getByTestId('ExchangeSuccess/Done')).toHaveTextContent('bridgeRampPay.swapDone.cta')
    fireEvent.press(getByTestId('ExchangeSuccess/Done'))
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampPay)
  })

  it('opens Movimientos when the transaction is not in the feed yet', () => {
    const { getByTestId } = renderSuccess('home')
    fireEvent.press(getByTestId('ExchangeSuccess/ViewTx'))
    expect(navigateClearingStack).toHaveBeenCalledWith(Screens.TabNavigator, {
      initialScreen: Screens.TabActivity,
    })
  })
})
