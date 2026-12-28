import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import RampLevelScreen from 'src/fiatExchanges/RampLevelScreen'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { ClientLimitsHalf, useClientLimitsState } from 'src/tucopramp/clientLimits'
import { unlockWallet } from 'src/tucopramp/unlock'
import { Screens } from 'src/navigator/Screens'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/tucopramp/unlock')
jest.mock('src/tucopramp/clientLimits', () => ({
  ...jest.requireActual('src/tucopramp/clientLimits'),
  useClientLimitsState: jest.fn(() => ({ limits: null, status: 'loaded' })),
}))

const p2pLimits: ClientLimitsHalf = {
  level: 2,
  level_name: 'basico',
  manual: false,
  blocked: false,
  next_level: null,
  services: {
    p2p_onramp: {
      currency: 'COP',
      available: true,
      min_per_operation: '20000',
      max_per_operation: '2000000',
      day: { limit: '2000000', used: '0', remaining: '2000000' },
      month: { limit: '6000000', used: '0', remaining: '6000000' },
      open_operations: null,
    },
  },
}

function enableGates(gates: StatsigFeatureGates[]) {
  jest.mocked(getFeatureGate).mockImplementation((gate) => gates.includes(gate))
}

async function flush() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

function renderScreen() {
  return render(
    <Provider store={createMockStore({})}>
      <RampLevelScreen {...getMockStackScreenProps(Screens.RampLevelScreen)} />
    </Provider>
  )
}

describe('RampLevelScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(unlockWallet).mockResolvedValue(true)
    jest.mocked(useClientLimitsState).mockReturnValue({ limits: null, status: 'loaded' })
  })

  it('asks for the PIN with its reason and reads nothing before', async () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP])
    jest.mocked(unlockWallet).mockResolvedValue(false)
    const { getByTestId } = renderScreen()
    await flush()
    expect(jest.mocked(unlockWallet).mock.calls[0][1]).toBe('rampProviders.pinReason.level')
    expect(getByTestId('ramp-level-pin-cancelled')).toBeTruthy()
    for (const call of jest.mocked(useClientLimitsState).mock.calls) {
      expect(call[1]).toBe(false)
    }
  })

  it('shows the P2P level card for the services that are on', async () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP])
    jest
      .mocked(useClientLimitsState)
      .mockImplementation((half) =>
        half === 'p2p' ? { limits: p2pLimits, status: 'loaded' } : { limits: null, status: 'idle' }
      )
    const { getByTestId, queryByTestId } = renderScreen()
    await flush()
    expect(getByTestId('ramp-level-p2p-level')).toHaveTextContent(
      'clientLimits.titleService, {"service":"rampProviders.tucopramp.name","level":"clientLimits.levels.basico"}'
    )
    expect(getByTestId('ramp-level-p2p-p2p_onramp')).toHaveTextContent(
      /^clientLimits\.services\.p2p_onramp/
    )
    expect(getByTestId('ramp-level-p2p-p2p_onramp-line0')).toHaveTextContent(
      /^clientLimits\.short\.perOperation/
    )
    expect(queryByTestId('ramp-level-direct-missing')).toBeNull()
  })

  it('says where to see the Rampa Externa level without a session', async () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP])
    jest.mocked(useClientLimitsState).mockReturnValue({ limits: null, status: 'idle' })
    const { getByTestId } = renderScreen()
    await flush()
    expect(getByTestId('ramp-level-direct-missing')).toHaveTextContent('rampLevel.directNoSession')
  })

  it('shows the error with a retry when the level cannot be read', async () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP])
    jest.mocked(useClientLimitsState).mockReturnValue({ limits: null, status: 'unreachable' })
    const { getByTestId } = renderScreen()
    await flush()
    expect(getByTestId('ramp-level-p2p-error')).toHaveTextContent(
      'rampProviders.tucopramp.namerampLevel.error'
    )
    const before = jest.mocked(useClientLimitsState).mock.calls.length
    fireEvent.press(getByTestId('ramp-level-p2p-retry'))
    const last = jest.mocked(useClientLimitsState).mock.calls.slice(before)
    expect(last.some((call) => call[0] === 'p2p' && call[2] === 1)).toBe(true)
  })

  it('sets the header title', async () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP])
    const props = getMockStackScreenProps(Screens.RampLevelScreen)
    render(
      <Provider store={createMockStore({})}>
        <RampLevelScreen {...props} />
      </Provider>
    )
    await flush()
    expect(props.navigation.setOptions).toHaveBeenCalledWith({ headerTitle: 'rampLevel.title' })
  })

  it('says when there is no level yet', async () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP])
    const { getByTestId } = renderScreen()
    await flush()
    expect(getByTestId('ramp-level-p2p-empty')).toBeTruthy()
  })
})
