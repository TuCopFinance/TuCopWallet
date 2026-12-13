import { renderHook } from '@testing-library/react-native'
import { navigateHome } from 'src/navigator/NavigationService'
import useMoneyFlowLeaving from 'src/navigator/useMoneyFlowLeaving'
import useBackHandler from 'src/utils/useBackHandler'

jest.mock('src/utils/useBackHandler')

const mockSetOptions = jest.fn()
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockLiveNavigation,
}))
const mockLiveNavigation = { setOptions: mockSetOptions }

const pressAndroidBack = () => {
  const calls = jest.mocked(useBackHandler).mock.calls
  return calls[calls.length - 1][0]()
}
const lastOptions = () => mockSetOptions.mock.calls[mockSetOptions.mock.calls.length - 1][0]

beforeEach(() => jest.clearAllMocks())

describe('useMoneyFlowLeaving', () => {
  it('leaves the screen as usual before anything is sent', () => {
    renderHook(() => useMoneyFlowLeaving({ sending: false }))
    expect(pressAndroidBack()).toBe(false)
    expect(lastOptions().gestureEnabled).toBe(true)
    expect(lastOptions().headerLeft({ canGoBack: true })).not.toBeNull()
  })

  it('blocks every way out while sending', () => {
    renderHook(() => useMoneyFlowLeaving({ sending: true }))
    expect(pressAndroidBack()).toBe(true)
    expect(navigateHome).not.toHaveBeenCalled()
    expect(lastOptions().gestureEnabled).toBe(false)
    expect(lastOptions().headerLeft()).toBeNull()
  })

  it('goes home instead of back once the money moved', () => {
    renderHook(() => useMoneyFlowLeaving({ sending: false, moved: true }))
    expect(pressAndroidBack()).toBe(true)
    expect(navigateHome).toHaveBeenCalledTimes(1)
    expect(lastOptions().gestureEnabled).toBe(false)
    lastOptions().headerLeft().props.onPress()
    expect(navigateHome).toHaveBeenCalledTimes(2)
  })

  it('runs the given exit once the money moved', () => {
    const onLeave = jest.fn()
    renderHook(() => useMoneyFlowLeaving({ sending: false, moved: true, onLeave }))
    pressAndroidBack()
    expect(onLeave).toHaveBeenCalledTimes(1)
    expect(navigateHome).not.toHaveBeenCalled()
  })
})
