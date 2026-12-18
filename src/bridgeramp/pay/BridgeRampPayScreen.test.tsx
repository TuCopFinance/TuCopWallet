import { fireEvent, render } from '@testing-library/react-native'
import type { TFunction } from 'i18next'
import * as React from 'react'
import { Share } from 'react-native'
import { Provider } from 'react-redux'
import { Payment } from 'src/bridgeramp/pay/api'
import BridgeRampPayScreen, { payErrorMessage } from 'src/bridgeramp/pay/BridgeRampPayScreen'
import { getPayState, resetPayState, updatePayState } from 'src/bridgeramp/pay/store'
import { navigateBack } from 'src/navigator/NavigationService'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import { initialState as bridgerampInitialState } from 'src/bridgeramp/slice'
import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import { ClientLimitError } from 'src/tucopramp/clientLimitErrors'
import { createMockStore } from 'test/utils'
import useMoneyFlowLeaving from 'src/navigator/useMoneyFlowLeaving'

jest.mock('src/navigator/useMoneyFlowLeaving', () => {
  const actual = jest.requireActual('src/navigator/useMoneyFlowLeaving')
  return { __esModule: true, default: jest.fn(actual.default) }
})
jest.mock('src/statsig')
jest.mock('src/fiatExchanges/useRampUnlock', () => ({
  useRampUnlock: jest.fn(() => ({ status: 'unlocked', retry: jest.fn() })),
}))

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
  return {
    store,
    ...render(
      <Provider store={store}>
        <BridgeRampPayScreen />
      </Provider>
    ),
  }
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
  jest.mocked(useRampUnlock).mockReturnValue({ status: 'unlocked', retry: jest.fn() })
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

describe('BridgeRampPayScreen completed payment', () => {
  const payment = {
    id: 'pay_1',
    status: 'completed',
    destination_amount: { amount: '245500.00', asset: 'COP' },
  } as Payment

  it('shows no step on the result and shares the receipt', () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' })
    updatePayState({ step: 'done', payment })
    const { getByTestId, queryByTestId } = renderPay()

    expect(queryByTestId('StepLabel')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-share'))
    expect(share).toHaveBeenCalledWith({
      message: expect.stringContaining('bridgeRampPay.receipt'),
    })
    expect(share.mock.calls[0][0]).toMatchObject({
      message: expect.stringContaining('"id":"pay_1"'),
    })
  })

  it('does not offer the receipt while the payment is on its way', () => {
    updatePayState({ step: 'tracking', payment: { ...payment, status: 'processing' } })
    const { queryByTestId } = renderPay()
    expect(queryByTestId('bridgeramppay-share')).toBeNull()
  })
})

describe('BridgeRampPayScreen back while paying', () => {
  const lastLeaving = () => {
    const calls = jest.mocked(useMoneyFlowLeaving).mock.calls
    return calls[calls.length - 1][0]
  }

  it('blocks back while sending', () => {
    updatePayState({ step: 'sending' })
    renderPay()
    expect(lastLeaving()).toEqual({ sending: true, moved: false })
  })

  it.each(['tracking', 'done'] as const)('treats %s as money moved', (step) => {
    updatePayState({ step, payment: { id: 'pay_1', status: 'processing' } as Payment })
    renderPay()
    expect(lastLeaving()).toEqual({ sending: false, moved: true })
  })

  it('lets back work before anything is sent', () => {
    updatePayState({ step: 'amount', payment: null })
    renderPay()
    expect(lastLeaving()).toEqual({ sending: false, moved: false })
  })
})

describe('payErrorMessage', () => {
  it('quotes the range narrowed to the client level', () => {
    const t = ((key: string, opts?: object) =>
      `${key} ${JSON.stringify(opts ?? {})}`) as unknown as TFunction
    const message = payErrorMessage(
      t,
      { scope: 'quote', code: 'out_of_range' },
      { min: 20, max: 100 }
    )
    expect(message).toContain('"min":20')
    expect(message).toContain('"max":100')
  })
})

describe('BridgeRampPayScreen with the pay gate off', () => {
  it('does not resume or poll a payment', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const { store, getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-unavailable')).toBeTruthy()
    const types = store.getActions().map((action: { type: string }) => action.type)
    expect(types).not.toContain('bridgeRampPay/resume')
    expect(types).not.toContain('bridgeRampPay/poll')
  })
})

describe('BridgeRampPayScreen PIN on entry', () => {
  const SIGNED = ['bridgeRampPay/resume', 'bridgeRampPay/poll']

  function actionTypes(store: ReturnType<typeof renderPay>['store']) {
    return store.getActions().map((action: { type: string }) => action.type)
  }

  it('asks for the PIN with the pay reason', () => {
    renderPay()
    expect(useRampUnlock).toHaveBeenCalledWith('rampProviders.pinReason.pay')
  })

  it('reads nothing signed while the PIN screen is open', () => {
    jest.mocked(useRampUnlock).mockReturnValue({ status: 'checking', retry: jest.fn() })
    const { store, getByTestId, queryByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-unlocking')).toBeTruthy()
    expect(queryByTestId('StepLabel')).toBeNull()
    const types = actionTypes(store)
    SIGNED.forEach((type) => expect(types).not.toContain(type))
    expect(types.some((type) => /fetch.*party/i.test(type))).toBe(false)
  })

  it('shows the enter PIN state when the PIN is cancelled and retries on tap', () => {
    const retry = jest.fn()
    jest.mocked(useRampUnlock).mockReturnValue({ status: 'cancelled', retry })
    const { store, getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-pin-cancelled')).toHaveTextContent(
      /bridgeRampPay\.pinCancelled\.title/
    )
    const types = actionTypes(store)
    SIGNED.forEach((type) => expect(types).not.toContain(type))
    expect(types.some((type) => /fetch.*party/i.test(type))).toBe(false)
    fireEvent.press(getByTestId('bridgeramppay-pin-cancelled/EnterPin'))
    expect(retry).toHaveBeenCalledTimes(1)
    expect(getByTestId('bridgeramppay-pin-cancelled/Home')).toBeTruthy()
  })

  it('loads the party and resumes the payment once unlocked', () => {
    const { store } = renderPay()
    const types = actionTypes(store)
    expect(types).toContain('bridgeRampPay/resume')
    expect(types.some((type) => /fetch.*party/i.test(type))).toBe(true)
  })
})

describe('BridgeRampPayScreen leaving', () => {
  it('drops the flow when leaving unlocked', () => {
    const { store, unmount } = renderPay()
    unmount()
    expect(store.getActions().map((a: { type: string }) => a.type)).toContain(
      'bridgeRampPay/abandon'
    )
  })

  it('signs nothing when leaving with the PIN cancelled', () => {
    jest.mocked(useRampUnlock).mockReturnValue({ status: 'cancelled', retry: jest.fn() })
    const { store, unmount } = renderPay()
    unmount()
    expect(store.getActions().map((a: { type: string }) => a.type)).not.toContain(
      'bridgeRampPay/abandon'
    )
  })
})

describe('BridgeRampPayScreen key and name steps', () => {
  function actions(store: ReturnType<typeof renderPay>['store']) {
    return store.getActions() as { type: string; payload?: any }[]
  }

  it('asks for the key first, as step 1 of 5', () => {
    const { getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-recipient')).toBeTruthy()
    expect(getByTestId('StepLabel')).toHaveTextContent(
      'rampProviders.badge.step, {"step":1,"total":5}'
    )
    expect(getByTestId('bridgeramppay-recipient-continue')).toBeDisabled()
  })

  it('goes to the name step without calling the service', () => {
    const { getByTestId, store } = renderPay()
    fireEvent.changeText(getByTestId('bridgeramppay-key-input'), '@tienda.rosa')
    fireEvent.press(getByTestId('bridgeramppay-recipient-continue'))
    expect(getByTestId('bridgeramppay-name')).toBeTruthy()
    expect(getByTestId('StepLabel')).toHaveTextContent(
      'rampProviders.badge.step, {"step":2,"total":5}'
    )
    expect(getByTestId('bridgeramppay-name')).toHaveTextContent(/@tienda\.rosa/)
    expect(actions(store).map((a) => a.type)).not.toContain('bridgeRampPay/registerRecipient')
  })

  it('verifies the key with the typed key and name once the name is valid', () => {
    updatePayState({ step: 'name', breBKey: '@tienda.rosa' })
    const { getByTestId, store } = renderPay()
    expect(getByTestId('bridgeramppay-verify')).toBeDisabled()
    fireEvent.changeText(getByTestId('bridgeramppay-name-input'), 'Rosa Martinez')
    fireEvent.press(getByTestId('bridgeramppay-verify'))
    const register = actions(store).find((a) => a.type === 'bridgeRampPay/registerRecipient')
    expect(register?.payload).toEqual({
      breBKey: '@tienda.rosa',
      ownerName: 'Rosa Martinez',
      idempotencyKey: expect.any(String),
    })
  })

  it('shows the key error under the field with the key kept', () => {
    updatePayState({
      step: 'recipient',
      breBKey: '@mia',
      error: { scope: 'recipient', code: 'own_key' },
    })
    const { getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-key-input').props.value).toBe('@mia')
    expect(getByTestId('bridgeramppay-key-error-own_key')).toHaveTextContent(
      /bridgeRampPay\.errors\.own_key/
    )
  })

  it('shows a full waiting state with no step while the key is checked', () => {
    updatePayState({ step: 'verifying' })
    const { getByTestId, queryByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-verifying')).toHaveTextContent(
      /bridgeRampPay\.verifying\.title/
    )
    expect(queryByTestId('StepLabel')).toBeNull()
  })

  it('lets the user change the key or the name when no account matched', () => {
    updatePayState({
      step: 'recipient',
      breBKey: '@tienda.rosa',
      ownerName: 'Rosa Martinez',
      error: { scope: 'recipient', code: 'directory_no_match' },
    })
    const { getByTestId, queryByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-not-found')).toHaveTextContent(
      /bridgeRampPay\.notFound\.title/
    )
    expect(queryByTestId('StepLabel')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-change-name'))
    expect(getPayState()).toMatchObject({ step: 'name', error: null, ownerName: 'Rosa Martinez' })
    expect(getByTestId('bridgeramppay-name-input').props.value).toBe('Rosa Martinez')
  })

  it('goes back to the key with it kept from the no-match state', () => {
    updatePayState({
      step: 'recipient',
      breBKey: '@tienda.rosa',
      error: { scope: 'recipient', code: 'directory_no_match' },
    })
    const { getByTestId } = renderPay()
    fireEvent.press(getByTestId('bridgeramppay-change-key'))
    expect(getByTestId('bridgeramppay-key-input').props.value).toBe('@tienda.rosa')
  })

  it.each(['verification_timeout', 'directory_unavailable', 'destination_create_failed'])(
    'offers a retry with the same key and name on %s',
    (code) => {
      updatePayState({
        step: 'recipient',
        breBKey: '@tienda.rosa',
        ownerName: 'Rosa Martinez',
        error: { scope: 'recipient', code },
      })
      const { getByTestId, store } = renderPay()
      expect(getByTestId('bridgeramppay-no-response')).toHaveTextContent(
        /bridgeRampPay\.noResponse\.title/
      )
      fireEvent.press(getByTestId('bridgeramppay-retry-verify'))
      const register = actions(store).find((a) => a.type === 'bridgeRampPay/registerRecipient')
      expect(register?.payload).toMatchObject({
        breBKey: '@tienda.rosa',
        ownerName: 'Rosa Martinez',
      })
    }
  )

  it('cancels and leaves from the no-response state', () => {
    updatePayState({
      step: 'recipient',
      breBKey: '@tienda.rosa',
      ownerName: 'Rosa Martinez',
      error: { scope: 'recipient', code: 'verification_timeout' },
    })
    const { getByTestId, store } = renderPay()
    fireEvent.press(getByTestId('bridgeramppay-cancel-verify'))
    expect(actions(store).map((a) => a.type)).toContain('bridgeRampPay/abandon')
    expect(navigateBack).toHaveBeenCalled()
  })
})
