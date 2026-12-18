import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Text, TouchableOpacity, View } from 'react-native'
import { Provider } from 'react-redux'
import { fetchBridgeRampParty } from 'src/bridgeramp/saga'
import { useDirectOrder } from 'src/fiatExchanges/useDirectOrder'
import { createMockStore } from 'test/utils'

jest.mock('src/bridgeramp/api', () => ({
  ...jest.requireActual('src/bridgeramp/api'),
  getWithdrawal: jest.fn(),
}))

function Probe() {
  const state = useDirectOrder({ kind: 'sell', withdrawalId: 'wd_1', payoutId: 'po_1' })
  return (
    <View>
      <Text testID="status">{state.status}</Text>
      <TouchableOpacity testID="refresh" onPress={state.refresh} />
      <TouchableOpacity testID="retry" onPress={state.retry} />
    </View>
  )
}

function partyOpens(store: ReturnType<typeof createMockStore>) {
  return store.getActions().filter((action) => action.type === fetchBridgeRampParty.type).length
}

describe('useDirectOrder without a session', () => {
  it('opens the party session once, not on every refresh, and again only on retry', () => {
    const store = createMockStore({
      bridgeramp: { session: null, party: { status: 'error', value: null } },
    })
    const { getByTestId } = render(
      <Provider store={store}>
        <Probe />
      </Provider>
    )
    expect(partyOpens(store)).toBe(1)
    expect(getByTestId('status')).toHaveTextContent('error')
    fireEvent.press(getByTestId('refresh'))
    fireEvent.press(getByTestId('refresh'))
    fireEvent.press(getByTestId('refresh'))
    expect(partyOpens(store)).toBe(1)
    fireEvent.press(getByTestId('retry'))
    expect(partyOpens(store)).toBe(2)
  })

  it('does not open it while an open is already running', () => {
    const store = createMockStore({
      bridgeramp: { session: null, party: { status: 'loading', value: null } },
    })
    render(
      <Provider store={store}>
        <Probe />
      </Provider>
    )
    expect(partyOpens(store)).toBe(0)
  })
})
