import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { getCopmOracleStatus } from 'src/bridgeramp/mentoOracle'
import { BRIDGE_RAMP_QUIET_RETRY_MS } from 'src/bridgeramp/useBridgeRampAvailability'
import WithdrawMethod from 'src/fiatExchanges/WithdrawMethod'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import { USDC_RAMP_GATES } from 'src/usdcramp/gates'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import { WithdrawDraftWithDestination } from 'src/fiatExchanges/withdrawDraft'
import { navigate, navigateHome, popToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { useClientLimitsState } from 'src/tucopramp/clientLimits'
import { unlockWallet } from 'src/tucopramp/unlock'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/bridgeramp/mentoOracle')
const mockPrimaryRoute = jest.fn((..._args: unknown[]): boolean | null => null)
jest.mock('src/bridgeramp/withdrawRoute', () => ({
  useWithdrawRouteTokens: () => null,
  usePrimaryWithdrawRoute: (...args: unknown[]) => mockPrimaryRoute(...args),
}))
jest.mock('src/tucopramp/unlock')
jest.mock('src/fiatExchanges/useRampUnlock')
jest.mock('src/fiatExchanges/RampWhichOneSheet', () => ({ __esModule: true, default: () => null }))
jest.mock('src/tucopramp/clientLimits', () => ({
  ...jest.requireActual('src/tucopramp/clientLimits'),
  useClientLimitsState: jest.fn(),
}))

const retryUnlock = jest.fn()
function setUnlock(status: 'checking' | 'unlocked' | 'cancelled') {
  jest.mocked(useRampUnlock).mockReturnValue({ status, retry: retryUnlock })
}

const freshOracle = {
  fresh: true,
  lastReportAt: 1_791_579_364,
  ageSeconds: 60,
  expirySeconds: 360,
  copPerUsd: 3195,
}

const verifiedParty = {
  id: 'pty_1',
  type: 'individual',
  status: { kyc: 'approved', tos: 'accepted', endorsements: [{ name: 'cop', status: 'approved' }] },
  restricted: false,
  created_at: '',
  updated_at: '',
}

const OFFRAMP_GATES = [
  StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
  StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
  StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP_BREB_KEY,
]

function service(currency: 'COP' | 'USDC', min: string, max: string) {
  return {
    currency,
    available: true,
    min_per_operation: min,
    max_per_operation: max,
    day: null,
    month: null,
    open_operations: null,
  }
}

const p2pLimits = { services: { p2p_offramp: service('COP', '100000', '2000000') } }
const directLimits = { services: { withdraw: service('USDC', '50', '2000') } }

const keyDraft: WithdrawDraftWithDestination = {
  currency: 'pesos',
  amount: '150000',
  destination: { kind: 'p2p_key', key: '@juanaperez', bankName: null },
}
const accountDraft: WithdrawDraftWithDestination = {
  currency: 'pesos',
  amount: '150000',
  destination: {
    kind: 'p2p_account',
    bankCode: '007',
    bankName: 'Banco Siete',
    accountType: 'savings',
    accountNumber: '1234567890',
  },
}
const directDraft: WithdrawDraftWithDestination = {
  currency: 'dollars',
  amount: '60',
  destination: {
    kind: 'direct_key',
    destinationId: 'dst_1',
    keyMasked: '@ju***ez',
    bankName: null,
  },
}

const keyProfile = {
  method: 'bre_b_key',
  bre_b_key: '@juanaperez',
  bank_code: null,
  bank_account_type: null,
  bank_account_number: null,
  full_name: 'Juana',
  cedula: '1',
  email: 'j@example.com',
  lastUsedAt: 2,
}

function enableGates(gates: StatsigFeatureGates[]) {
  jest.mocked(getFeatureGate).mockImplementation((gate) => gates.includes(gate))
}

function renderScreen(
  draft: WithdrawDraftWithDestination,
  profiles: any[] = [],
  { party = verifiedParty as any, offramp = {} as any, tokens = undefined as any } = {}
) {
  const store = createMockStore({
    bridgeramp: { party: { value: party } },
    tucopramp: { offramp: { savedPayoutProfiles: profiles, ...offramp } },
    ...(tokens ? { tokens } : {}),
  } as any)
  const props = getMockStackScreenProps(Screens.WithdrawMethod, { draft })
  return render(
    <Provider store={store}>
      <WithdrawMethod {...props} />
    </Provider>
  )
}

async function flush() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

describe('WithdrawMethod', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    enableGates(OFFRAMP_GATES)
    setUnlock('unlocked')
    jest.mocked(getCopmOracleStatus).mockResolvedValue(freshOracle)
    jest.mocked(unlockWallet).mockResolvedValue(true)
    jest
      .mocked(useClientLimitsState)
      .mockImplementation((half) =>
        half === 'p2p'
          ? ({ status: 'loaded', limits: p2pLimits } as any)
          : ({ status: 'loaded', limits: directLimits } as any)
      )
  })

  it('reads no limits and checks nothing before the PIN', async () => {
    setUnlock('checking')
    const { getByTestId } = renderScreen(keyDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/Loading')).toBeTruthy()
    expect(useClientLimitsState).toHaveBeenCalledWith('p2p', false)
    expect(useClientLimitsState).toHaveBeenCalledWith('direct', false)
    expect(getCopmOracleStatus).not.toHaveBeenCalled()
  })

  it('shows the cancelled PIN state', async () => {
    setUnlock('cancelled')
    const { getByTestId } = renderScreen(keyDraft)
    fireEvent.press(getByTestId('WithdrawMethod/PinCancelled/EnterPin'))
    expect(retryUnlock).toHaveBeenCalled()
    fireEvent.press(getByTestId('WithdrawMethod/PinCancelled/Home'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('opens P2P with the amount and the key already filled in', async () => {
    const { getByTestId } = renderScreen(keyDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/Subtitle')).toHaveTextContent(
      /rampWithdraw\.method\.subtitleKey/
    )
    expect(getByTestId('WithdrawMethod/Subtitle')).toHaveTextContent(/@ju/)
    expect(getByTestId('WithdrawMethod/Subtitle')).not.toHaveTextContent(/@juanaperez/)

    fireEvent.press(getByTestId('WithdrawMethod/P2P'))
    await flush()
    expect(unlockWallet).toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow, {
      prefill: { amountCop: '150000', payout: { method: 'bre_b_key', breBKey: '@juanaperez' } },
    })
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_p2p',
      direction: 'offramp',
    })
  })

  it('disables P2P for a key while Bre-B key payouts are off', async () => {
    enableGates([
      StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
      StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
    ])
    const { getByTestId } = renderScreen(keyDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/P2P')).toBeDisabled()
    expect(getByTestId('WithdrawMethod/P2P')).toHaveTextContent(/rampWithdraw\.method\.p2pBankOnly/)
    fireEvent.press(getByTestId('WithdrawMethod/P2P'))
    await flush()
    expect(navigate).not.toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow, expect.anything())
  })

  it.each([
    ['blocked', { blocked: true, ...p2pLimits }, /clientLimits\.blockedShort/],
    [
      'not available',
      { services: { p2p_offramp: { ...service('COP', '0', '0'), available: false } } },
      /clientLimits\.notAvailableShort/,
    ],
  ])('marks P2P TuCOP unavailable when the level is %s', async (_case, limits, reason) => {
    jest
      .mocked(useClientLimitsState)
      .mockImplementation((half) =>
        half === 'p2p'
          ? ({ status: 'loaded', limits } as any)
          : ({ status: 'loaded', limits: directLimits } as any)
      )
    const { getByTestId } = renderScreen(keyDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/P2P')).toBeDisabled()
    expect(getByTestId('WithdrawMethod/P2P')).toHaveTextContent(reason)
  })

  it('never blocks P2P TuCOP while the level is loading or could not be read', async () => {
    jest
      .mocked(useClientLimitsState)
      .mockImplementation((half) =>
        half === 'p2p'
          ? ({ status: 'unreachable', limits: null } as any)
          : ({ status: 'loaded', limits: directLimits } as any)
      )
    const { getByTestId } = renderScreen(keyDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/P2P')).not.toBeDisabled()
  })

  it('keeps P2P for a bank account while Bre-B key payouts are off', async () => {
    enableGates([
      StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
      StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
    ])
    const { getByTestId } = renderScreen(accountDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/P2P')).not.toBeDisabled()
  })

  it('opens P2P with a bank account and disables TuCOP Ramp for it', async () => {
    const { getByTestId } = renderScreen(accountDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/Direct')).toBeDisabled()
    expect(getByTestId('WithdrawMethod/Direct')).toHaveTextContent(
      /rampWithdraw\.method\.directKeysOnly/
    )
    fireEvent.press(getByTestId('WithdrawMethod/P2P'))
    await flush()
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow, {
      prefill: {
        amountCop: '150000',
        payout: {
          method: 'bank_account',
          bankCode: '007',
          accountType: 'savings',
          accountNumber: '1234567890',
        },
      },
    })
  })

  it('opens TuCOP Ramp with the verified key and the dollars amount', async () => {
    const { getByTestId } = renderScreen(directDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/P2P')).toBeDisabled()
    expect(getByTestId('WithdrawMethod/P2P')).toHaveTextContent(
      /rampWithdraw\.method\.p2pNoDollars/
    )
    fireEvent.press(getByTestId('WithdrawMethod/Direct'))
    await flush()
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, {
      direction: 'offramp',
      prefill: { currency: 'dollars', amount: '60', destinationId: 'dst_1' },
    })
  })

  it('turns a new key into a one-tap key check on Rampa Externa, with the key and amount kept', async () => {
    const { getByTestId, queryByTestId } = renderScreen(keyDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/Direct')).not.toBeDisabled()
    expect(getByTestId('WithdrawMethod/Direct-summary')).toHaveTextContent(
      'rampWithdraw.method.directVerifyKey'
    )
    expect(queryByTestId('WithdrawMethod/DirectSetup')).toBeNull()
    fireEvent.press(getByTestId('WithdrawMethod/Direct'))
    await flush()
    expect(unlockWallet).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.stringContaining('rampProviders.pinReason.openService')
    )
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, {
      direction: 'offramp',
      prefill: {
        currency: keyDraft.currency,
        amount: keyDraft.amount,
        destinationId: '',
        breBKey: '@juanaperez',
      },
    })
  })

  it('says the identity check comes first when the user is not verified yet', async () => {
    const { getByTestId } = renderScreen(keyDraft, [], { party: null })
    await flush()
    expect(getByTestId('WithdrawMethod/Direct-summary')).toHaveTextContent(
      'rampWithdraw.method.directVerifyFirst'
    )
  })

  it('shows each service as its name and one line', async () => {
    const { getByTestId } = renderScreen(directDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/Direct-summary')).toHaveTextContent(
      'rampWithdraw.method.directSummary'
    )
    expect(getByTestId('WithdrawMethod/Direct')).not.toHaveTextContent(
      /rampWithdraw\.method\.directBody/
    )
  })

  it('sends the user back to the destination when no service takes it', async () => {
    const { getByTestId, queryByTestId } = renderScreen({
      ...accountDraft,
      currency: 'dollars',
    })
    await flush()
    expect(queryByTestId('WithdrawMethod/ChangeAmount')).toBeNull()
    fireEvent.press(getByTestId('WithdrawMethod/ChangeDestination'))
    expect(popToScreen).toHaveBeenCalledWith(Screens.WithdrawDestination, expect.anything())
  })

  it('disables only P2P while a P2P withdrawal is open', async () => {
    const { getByTestId } = renderScreen(directDraft, [], {
      offramp: { activeCheckStatus: 'done', activeOrderId: 'ord_1' },
    })
    await flush()
    expect(getByTestId('WithdrawMethod/P2P')).toHaveTextContent(/rampWithdraw\.method\.p2pActive/)
    expect(getByTestId('WithdrawMethod/Direct')).not.toBeDisabled()
  })

  it('disables a service when the amount is outside its limits and offers to change it', async () => {
    const { getByTestId } = renderScreen({ ...directDraft, amount: '5000' })
    await flush()
    expect(getByTestId('WithdrawMethod/Direct')).toHaveTextContent(
      /rampWithdraw\.method\.outOfLimits/
    )
    fireEvent.press(getByTestId('WithdrawMethod/ChangeAmount'))
    expect(popToScreen).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'offramp' })
  })

  it('shows no change amount button while one service can pay', async () => {
    const { queryByTestId } = renderScreen(accountDraft)
    await flush()
    expect(queryByTestId('WithdrawMethod/ChangeAmount')).toBeNull()
  })

  it('puts the usable service first when the other one cannot pay', async () => {
    const rowOrder = (getAll: (id: RegExp) => any[]) =>
      getAll(/^WithdrawMethod\/(P2P|Direct)$/).map((row) => row.props.testID)

    const toAccount = renderScreen(accountDraft)
    await flush()
    expect(rowOrder(toAccount.getAllByTestId)).toEqual([
      'WithdrawMethod/P2P',
      'WithdrawMethod/Direct',
    ])
    toAccount.unmount()

    const inDollars = renderScreen(directDraft)
    await flush()
    expect(rowOrder(inDollars.getAllByTestId)).toEqual([
      'WithdrawMethod/Direct',
      'WithdrawMethod/P2P',
    ])
  })

  it('puts the last used service first', async () => {
    const p2pFirst = renderScreen(keyDraft, [keyProfile])
    await flush()
    const p2pRow = p2pFirst.getByTestId('WithdrawMethod/P2P')
    expect(p2pRow).toHaveTextContent(/rampProviders\.v5\.lastUsed/)
    p2pFirst.unmount()

    const directFirst = renderScreen(directDraft)
    await flush()
    expect(directFirst.getByTestId('WithdrawMethod/Direct')).toHaveTextContent(
      /rampProviders\.v5\.lastUsed/
    )
    expect(directFirst.getByTestId('WithdrawMethod/P2P')).not.toHaveTextContent(
      /rampProviders\.v5\.lastUsed/
    )
  })

  const pesosDirectDraft: WithdrawDraftWithDestination = {
    ...directDraft,
    currency: 'pesos',
    amount: '150000',
  }

  it('marks TuCOP Ramp unavailable when neither the market nor the primary route can price it, and retries', async () => {
    jest.useFakeTimers()
    jest
      .mocked(getCopmOracleStatus)
      .mockRejectedValueOnce(new Error('rpc down'))
      .mockRejectedValueOnce(new Error('rpc down'))
    mockPrimaryRoute.mockReturnValue(false)
    const { getByTestId } = renderScreen(pesosDirectDraft)
    await flush()
    await act(async () => {
      jest.advanceTimersByTime(BRIDGE_RAMP_QUIET_RETRY_MS)
    })
    await flush()
    expect(getByTestId('WithdrawMethod/Direct')).toBeDisabled()

    fireEvent.press(getByTestId('WithdrawMethod/DirectRetry'))
    await flush()
    expect(getByTestId('WithdrawMethod/Direct')).toBeEnabled()
    mockPrimaryRoute.mockReturnValue(null)
    jest.useRealTimers()
  })

  it('keeps the pesos withdraw open off-hours when the primary route prices it', async () => {
    jest.mocked(getCopmOracleStatus).mockResolvedValue({ ...freshOracle, fresh: false })
    mockPrimaryRoute.mockReturnValue(true)
    const { getByTestId } = renderScreen(pesosDirectDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/Direct')).toBeEnabled()
    expect(mockPrimaryRoute.mock.calls[mockPrimaryRoute.mock.calls.length - 1].slice(1)).toEqual([
      BigInt('150000000000000000000000'),
      null,
      true,
      0,
    ])
    mockPrimaryRoute.mockReturnValue(null)
  })

  it('offers Dolares in one tap when Pesos cannot go out and P2P cannot take it', async () => {
    enableGates([...OFFRAMP_GATES, USDC_RAMP_GATES.offramp])
    jest.mocked(getCopmOracleStatus).mockResolvedValue({ ...freshOracle, fresh: false })
    mockPrimaryRoute.mockReturnValue(false)
    const { getByTestId, queryByTestId } = renderScreen(pesosDirectDraft, [], {
      offramp: { activeCheckStatus: 'done', activeOrderId: 'ord_1' },
      tokens: {
        tokenBalances: {
          [networkConfig.usdcTokenId]: {
            name: 'USDC',
            networkId: NetworkId['celo-mainnet'],
            tokenId: networkConfig.usdcTokenId,
            address: networkConfig.usdcTokenId.split(':')[1],
            symbol: 'USDC',
            decimals: 6,
            balance: '20',
            priceUsd: '1',
            priceFetchedAt: Date.now(),
          },
        },
      },
    })
    await flush()
    expect(getByTestId('WithdrawMethod/Direct')).toBeDisabled()
    expect(getByTestId('WithdrawMethod/P2P')).toBeDisabled()
    expect(getByTestId('WithdrawMethod/Direct')).toHaveTextContent(/pesosUnavailable\.tryDollars/)
    // Nothing to choose, so the help link gives its room to the rows.
    expect(queryByTestId('WithdrawMethod/WhichOne')).toBeNull()
    expect(queryByTestId('WithdrawMethod/ChangeAmount')).toBeNull()
    fireEvent.press(getByTestId('WithdrawMethod/UseDollars'))
    expect(popToScreen).toHaveBeenCalledWith(Screens.SelectRampProvider, {
      direction: 'offramp',
      useDollars: expect.any(Number),
    })
    mockPrimaryRoute.mockReturnValue(null)
  })

  it('without Dolares says only that Pesos are not available, with no Dolares way out', async () => {
    enableGates([...OFFRAMP_GATES, USDC_RAMP_GATES.offramp])
    jest.mocked(getCopmOracleStatus).mockResolvedValue({ ...freshOracle, fresh: false })
    mockPrimaryRoute.mockReturnValue(false)
    const { getByTestId, queryByTestId } = renderScreen(pesosDirectDraft, [], {
      offramp: { activeCheckStatus: 'done', activeOrderId: 'ord_1' },
    })
    await flush()
    expect(getByTestId('WithdrawMethod/Direct')).toHaveTextContent(/pesosUnavailable\.plain/)
    expect(getByTestId('WithdrawMethod/Direct')).not.toHaveTextContent(
      /pesosUnavailable\.tryDollars/
    )
    expect(queryByTestId('WithdrawMethod/UseDollars')).toBeNull()
    mockPrimaryRoute.mockReturnValue(null)
  })

  it('never blocks a dollars withdraw on the market hours', async () => {
    jest.mocked(getCopmOracleStatus).mockResolvedValue({ ...freshOracle, fresh: false })
    const { getByTestId } = renderScreen(directDraft)
    await flush()
    expect(getByTestId('WithdrawMethod/Direct')).toBeEnabled()
    expect(getCopmOracleStatus).not.toHaveBeenCalled()
  })

  it('never names the payment providers', async () => {
    const { queryByText } = renderScreen(directDraft)
    await flush()
    expect(queryByText(/\b(Bridge|Mento|TuCOP Solutions)\b/)).toBeNull()
  })
})
