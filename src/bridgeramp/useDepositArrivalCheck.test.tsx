import { useFocusEffect } from '@react-navigation/native'
import { render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { checkBridgeRampDeposit, DEPOSIT_WINDOW_MS } from 'src/bridgeramp/saga'
import { initialState as bridgerampInitialState } from 'src/bridgeramp/slice'
import { useDepositArrivalCheck } from 'src/bridgeramp/useDepositArrivalCheck'
import { getFeatureGate } from 'src/statsig'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')

function Probe() {
  useDepositArrivalCheck()
  return null
}

function renderProbe(deposit: Partial<typeof bridgerampInitialState.deposit>) {
  const store = createMockStore({
    bridgeramp: {
      ...bridgerampInitialState,
      deposit: { ...bridgerampInitialState.deposit, ...deposit },
    },
  })
  render(
    <Provider store={store}>
      <Probe />
    </Provider>
  )
  return store
}

describe('useDepositArrivalCheck', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // Run the focus callback right away, as a focused tab would.
    jest.mocked(useFocusEffect).mockImplementation((effect) => {
      React.useEffect(effect, [])
    })
    jest.mocked(getFeatureGate).mockReturnValue(true)
  })

  it('looks for a payout on focus while the key was shown recently', () => {
    const store = renderProbe({ status: 'ready', instructionsShownAt: Date.now() - 60_000 })
    expect(store.getActions()).toEqual([checkBridgeRampDeposit()])
  })

  it('does nothing once the deposit window is over', () => {
    const store = renderProbe({
      status: 'ready',
      instructionsShownAt: Date.now() - DEPOSIT_WINDOW_MS - 1,
    })
    expect(store.getActions()).toEqual([])
  })

  it('does nothing without a deposit account', () => {
    expect(renderProbe({ status: 'idle', instructionsShownAt: Date.now() }).getActions()).toEqual(
      []
    )
  })

  it('still finds pesos already sent with the deposit gate off', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    expect(renderProbe({ status: 'ready', instructionsShownAt: Date.now() }).getActions()).toEqual([
      checkBridgeRampDeposit(),
    ])
  })
})
