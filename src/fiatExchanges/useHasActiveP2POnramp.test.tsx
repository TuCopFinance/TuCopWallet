import { useIsFocused } from '@react-navigation/native'
import { renderHook } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { useHasActiveP2POnramp } from 'src/fiatExchanges/useHasActiveP2POnramp'
import { createMockStore } from 'test/utils'

jest.mock('@react-navigation/native', () => ({ useIsFocused: jest.fn() }))

function setup(status: string, enabled = true) {
  const store = createMockStore({ tucopramp: { onramp: { status } } } as any)
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )
  const hook = renderHook(() => useHasActiveP2POnramp(enabled), { wrapper })
  const checks = () =>
    store.getActions().filter((a) => a.type === 'tucopramp/checkActiveOnrampOrder').length
  return { ...hook, checks }
}

describe('useHasActiveP2POnramp', () => {
  beforeEach(() => jest.mocked(useIsFocused).mockReturnValue(true))

  it('says a purchase waiting for its proof or review is open', () => {
    expect(setup('awaiting-proof-upload').result.current).toBe(true)
    expect(setup('awaiting-review').result.current).toBe(true)
  })

  it('says no purchase is open when it ended or never started', () => {
    expect(setup('idle').result.current).toBe(false)
    expect(setup('completed').result.current).toBe(false)
  })

  it('asks the server again each time the screen is back in focus', () => {
    const { rerender, checks } = setup('idle')
    expect(checks()).toBe(1)
    jest.mocked(useIsFocused).mockReturnValue(false)
    rerender({})
    expect(checks()).toBe(1)
    jest.mocked(useIsFocused).mockReturnValue(true)
    rerender({})
    expect(checks()).toBe(2)
  })

  it('does not ask before the wallet is unlocked', () => {
    expect(setup('idle', false).checks()).toBe(0)
  })
})
