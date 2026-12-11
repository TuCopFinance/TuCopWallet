import { render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import BridgeRampPayScreen from 'src/bridgeramp/pay/BridgeRampPayScreen'
import { resetPayState, updatePayState } from 'src/bridgeramp/pay/store'
import { initialState as bridgerampInitialState } from 'src/bridgeramp/slice'
import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import { ClientLimitError } from 'src/tucopramp/clientLimitErrors'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'

const verifiedParty = {
  id: 'pty_1',
  type: 'individual' as const,
  status: { kyc: 'approved', tos: 'accepted', endorsements: [{ name: 'cop', status: 'approved' }] },
  restricted: false,
  created_at: '',
  updated_at: '',
}

const PAUSED: ClientLimitError = {
  check: 'service_paused',
  service: 'pay',
  currency: 'USDC',
  level: 2,
  limit: null,
  remaining: null,
  resets_at: '2027-01-01T05:00:00.000Z',
}

function renderPay() {
  const store = createMockStore({
    web3: { account: USER },
    bridgeramp: {
      ...bridgerampInitialState,
      party: {
        status: 'loaded',
        value: verifiedParty,
        needsOnboarding: false,
        errorCode: null,
        onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
      },
    } as RootState['bridgeramp'],
  })
  return render(
    <Provider store={store}>
      <BridgeRampPayScreen />
    </Provider>
  )
}

function refusedOnQuote(clientLimit: ClientLimitError | null) {
  updatePayState({
    step: 'amount',
    usdc: '100',
    error: { scope: 'quote', code: 'client_limit_exceeded', clientLimit },
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getFeatureGate).mockReturnValue(true)
  resetPayState()
})

afterEach(() => {
  resetPayState()
})

describe('BridgeRampPayScreen client limit refusals', () => {
  it('says the service is paused until the date, without blaming the level', () => {
    refusedOnQuote(PAUSED)
    const { getByTestId } = renderPay()
    const notice = getByTestId('bridgeramppay-error-client_limit_exceeded')
    expect(notice).toHaveTextContent(/clientLimits\.errors\.service_paused, \{"time":/)
    expect(notice).not.toHaveTextContent(/clientLimits\.errors\.resetsAt/)
  })

  it('falls back to the copy without a date when service_paused has no resets_at', () => {
    refusedOnQuote({ ...PAUSED, resets_at: null })
    const { getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-error-client_limit_exceeded')).toHaveTextContent(
      /clientLimits\.errors\.service_pausedNoTime/
    )
  })

  it('tells a commerce client the shared capacity renews at the date', () => {
    refusedOnQuote({
      ...PAUSED,
      check: 'capacity_reached',
      level: 5,
      limit: '20000',
      remaining: '0',
      resets_at: '2026-12-12T05:00:00.000Z',
    })
    const { getByTestId } = renderPay()
    const notice = getByTestId('bridgeramppay-error-client_limit_exceeded')
    expect(notice).toHaveTextContent(/clientLimits\.errors\.capacity_reached, \{"time":/)
    expect(notice).not.toHaveTextContent(/clientLimits\.errors\.resetsAt/)
  })

  it('uses the copy without a date when capacity_reached has no resets_at', () => {
    refusedOnQuote({ ...PAUSED, check: 'capacity_reached', level: 5, resets_at: null })
    const { getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-error-client_limit_exceeded')).toHaveTextContent(
      /clientLimits\.errors\.capacity_reachedNoTime/
    )
  })

  it('shows the pay specific line when the refusal detail could not be read', () => {
    refusedOnQuote(null)
    const { getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-error-client_limit_exceeded')).toHaveTextContent(
      /bridgeRampPay\.errors\.client_limit_exceeded/
    )
  })

  it('keeps the support code after the client limit copy', () => {
    updatePayState({
      step: 'amount',
      usdc: '100',
      error: {
        scope: 'quote',
        code: 'client_limit_exceeded',
        clientLimit: PAUSED,
        requestId: 'req-123',
      },
    })
    const { getByTestId } = renderPay()
    const notice = getByTestId('bridgeramppay-error-client_limit_exceeded')
    expect(notice).toHaveTextContent(/clientLimits\.errors\.service_paused/)
    expect(notice).toHaveTextContent(/bridgeramp\.supportCode.*req-123/)
  })
})
