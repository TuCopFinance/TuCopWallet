import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import type { TFunction } from 'i18next'
import * as React from 'react'
import { Provider } from 'react-redux'
import { Payment, PayQuote } from 'src/bridgeramp/pay/api'
import { Destination } from 'src/bridgeramp/api'
import networkConfig from 'src/web3/networkConfig'
import BridgeRampPayScreen, { payErrorMessage } from 'src/bridgeramp/pay/BridgeRampPayScreen'
import { getPayState, resetPayState, updatePayState } from 'src/bridgeramp/pay/store'
import { payRequestQuote } from 'src/bridgeramp/pay/saga'
import Clipboard from '@react-native-clipboard/clipboard'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { BridgeRampSavedPayee } from 'src/bridgeramp/slice'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import { initialState as bridgerampInitialState } from 'src/bridgeramp/slice'
import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { ClientLimitError } from 'src/tucopramp/clientLimitErrors'
import { createMockStore } from 'test/utils'
import * as clientLimitsModule from 'src/tucopramp/clientLimits'
import useMoneyFlowLeaving from 'src/navigator/useMoneyFlowLeaving'

jest.mock('src/navigator/useMoneyFlowLeaving', () => {
  const actual = jest.requireActual('src/navigator/useMoneyFlowLeaving')
  return { __esModule: true, default: jest.fn(actual.default) }
})
jest.mock('src/statsig')
jest.mock('src/fiatExchanges/rampEntry', () => ({ navigateToDeposit: jest.fn() }))
jest.mock('@react-native-clipboard/clipboard', () => ({ setString: jest.fn() }))
jest.mock('src/components/showToast')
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

function renderPay(
  usdcBalance?: string,
  savedPayees: BridgeRampSavedPayee[] = [],
  party?: RootState['bridgeramp']['party'],
  pendingPayment: RootState['bridgeramp']['pendingPayment'] = null,
  copmBalance?: string
) {
  const usdc = networkConfig.usdcTokenId
  const copm = networkConfig.copmTokenId
  const store = createMockStore({
    web3: { account: USER },
    ...(usdcBalance !== undefined
      ? {
          tokens: {
            tokenBalances: {
              [usdc]: {
                tokenId: usdc,
                networkId: 'celo-mainnet' as any,
                address: usdc.split(':').at(-1),
                symbol: 'USDC',
                decimals: 6,
                balance: usdcBalance,
                priceUsd: '1',
              },
              ...(copmBalance !== undefined && {
                [copm]: {
                  tokenId: copm,
                  networkId: 'celo-mainnet' as any,
                  address: copm.split(':').at(-1),
                  symbol: 'COPm',
                  decimals: 18,
                  balance: copmBalance,
                  priceUsd: '0.00025',
                },
              }),
            },
          },
        }
      : {}),
    bridgeramp: {
      ...bridgerampInitialState,
      pendingPayment,
      savedPayees,
      party: party ?? {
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

describe('BridgeRampPayScreen payment status', () => {
  const payment = {
    id: 'pay_1',
    status: 'completed',
    destination_amount: { amount: '80948.00', asset: 'COP' },
  } as Payment

  it('shows the paid amount and offers the order detail once completed', () => {
    updatePayState({ step: 'done', payment, destination: HOLDER, quote: quote() })
    const { getByTestId, queryByTestId } = renderPay()
    expect(queryByTestId('StepProgress')).toBeNull()
    expect(getByTestId('bridgeramppay-status-completed')).toHaveTextContent(
      /bridgeRampPay\.status\.completed\.title, \{"amount":"US\$20,00"\}/
    )
    expect(queryByTestId('bridgeramppay-share')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-view-order'))
    expect(navigate).toHaveBeenCalledWith(Screens.DirectOrderDetailScreen, {
      kind: 'pay',
      paymentId: 'pay_1',
    })
  })

  it('finishes and drops the flow from Listo', () => {
    updatePayState({ step: 'done', payment })
    const { getByTestId, store } = renderPay()
    fireEvent.press(getByTestId('bridgeramppay-done'))
    expect(store.getActions().map((a: { type: string }) => a.type)).toContain(
      'bridgeRampPay/abandon'
    )
    expect(navigateBack).toHaveBeenCalled()
  })

  it('shows the timeline and a refresh while the payment is on its way', () => {
    updatePayState({
      step: 'tracking',
      payment: { ...payment, status: 'processing' },
      destination: HOLDER,
      quote: quote(),
    })
    const { getByTestId, queryByTestId, store } = renderPay()
    expect(getByTestId('bridgeramppay-status-processing')).toBeTruthy()
    expect(getByTestId('bridgeramppay-timeline')).toHaveTextContent(
      /bridgeRampPay\.status\.timeline\.toBank/
    )
    expect(queryByTestId('bridgeramppay-view-order')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-refresh'))
    const poll = store.getActions().find((a: { type: string }) => a.type === 'bridgeRampPay/poll')
    expect(poll?.payload).toMatchObject({ paymentId: 'pay_1' })
    fireEvent.press(getByTestId('bridgeramppay-leave'))
    expect(navigateBack).toHaveBeenCalled()
  })

  it('tells the user when tracking gave up, keeping the refresh', () => {
    updatePayState({
      step: 'tracking',
      payment: { ...payment, status: 'processing' },
      error: { scope: 'tracking', code: 'poll_timeout' },
    })
    const { getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-poll-timeout')).toBeTruthy()
    expect(getByTestId('bridgeramppay-refresh')).toBeTruthy()
  })

  it('shows the order number with a copy button and help when the payment failed', () => {
    updatePayState({ step: 'done', payment: { ...payment, status: 'failed' } as Payment })
    const { getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-order-id')).toHaveTextContent('pay_1')
    fireEvent.press(getByTestId('bridgeramppay-copy-order'))
    expect(Clipboard.setString).toHaveBeenCalledWith('pay_1')
    fireEvent.press(getByTestId('bridgeramppay-help'))
    expect(navigate).toHaveBeenCalledWith(Screens.SupportContact, { prefilledText: 'pay_1' })
  })

  it('offers to try again with the same key and name after a refund', () => {
    updatePayState({
      step: 'done',
      payment: { ...payment, status: 'refunded' } as Payment,
      breBKey: '@tienda.rosa',
      ownerName: 'Rosa Martinez',
      destination: HOLDER,
    })
    const { getByTestId, store } = renderPay()
    expect(getByTestId('bridgeramppay-status-refunded')).toBeTruthy()
    fireEvent.press(getByTestId('bridgeramppay-retry-pay'))
    const register = store
      .getActions()
      .find((a: { type: string }) => a.type === 'bridgeRampPay/registerRecipient')
    expect(register?.payload).toMatchObject({
      breBKey: '@tienda.rosa',
      ownerName: 'Rosa Martinez',
    })
  })

  it('does not offer a retry for a refund resumed without the key', () => {
    updatePayState({ step: 'done', payment: { ...payment, status: 'refunded' } as Payment })
    const { queryByTestId, getByTestId } = renderPay()
    expect(queryByTestId('bridgeramppay-retry-pay')).toBeNull()
    expect(getByTestId('bridgeramppay-done')).toBeTruthy()
  })
})

describe('BridgeRampPayScreen saved payees', () => {
  const ROSA: BridgeRampSavedPayee = {
    key: '@tienda.rosa',
    name: 'Rosa Martinez',
    walletAddress: USER.toLowerCase(),
    lastPaidAt: Date.UTC(2026, 11, 10),
    keyMasked: '@tie***osa',
    lastPaidUsdc: '20',
  }

  it('lists only this wallet payees with the masked key', () => {
    const other = { ...ROSA, key: '@otro', keyMasked: '@ot***ro', walletAddress: '0xother' }
    const { getByTestId, queryByTestId, queryByText } = renderPay(undefined, [ROSA, other])
    expect(getByTestId('bridgeramppay-saved')).toBeTruthy()
    expect(getByTestId('bridgeramppay-payee-@tie***osa')).toHaveTextContent(/Rosa Martinez/)
    expect(queryByTestId('bridgeramppay-payee-@ot***ro')).toBeNull()
    expect(queryByText('@tienda.rosa')).toBeNull()
  })

  it('verifies the saved key again with the saved name on tap', () => {
    const { getByTestId, store } = renderPay(undefined, [ROSA])
    fireEvent.press(getByTestId('bridgeramppay-payee-@tie***osa'))
    const register = store
      .getActions()
      .find((a: { type: string }) => a.type === 'bridgeRampPay/registerRecipient')
    expect(register?.payload).toMatchObject({
      breBKey: '@tienda.rosa',
      ownerName: 'Rosa Martinez',
    })
  })

  it('masks a payee saved without a masked key', () => {
    const { getByTestId } = renderPay(undefined, [{ ...ROSA, keyMasked: undefined }])
    expect(getByTestId('bridgeramppay-payee-***rosa')).toBeTruthy()
  })

  it('shows no list without saved payees', () => {
    const { queryByTestId } = renderPay()
    expect(queryByTestId('bridgeramppay-saved')).toBeNull()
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
    expect(message).toContain('"min":"US$20,00"')
    expect(message).toContain('"max":"US$100,00"')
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

  it('resumes a payment already on its way', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const { store, queryByTestId } = renderPay('5', [], undefined, {
      paymentId: 'pay_1',
      txHash: null,
      createdAt: Date.now(),
    })
    expect(queryByTestId('bridgeramppay-unavailable')).toBeNull()
    await waitFor(() =>
      expect(store.getActions().map((a: { type: string }) => a.type)).toContain(
        'bridgeRampPay/resume'
      )
    )
  })

  it('shows the status of a payment being tracked, and closes on a new one', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    updatePayState({
      step: 'tracking',
      payment: { id: 'pay_1', status: 'processing' } as Payment,
    })
    const { getByTestId } = renderPay('5')
    await waitFor(() => expect(getByTestId('bridgeramppay-status-processing')).toBeTruthy())
    await act(async () => {
      updatePayState({ step: 'amount' })
    })
    expect(getByTestId('bridgeramppay-unavailable')).toBeTruthy()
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
    expect(queryByTestId('StepProgress')).toBeNull()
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
    expect(getByTestId('StepProgress')).toHaveTextContent(
      'registrationSteps, {"step":1,"totalSteps":6}'
    )
    expect(getByTestId('bridgeramppay-recipient-continue')).toBeDisabled()
  })

  it('goes to the name step without calling the service', () => {
    const { getByTestId, store } = renderPay()
    fireEvent.changeText(getByTestId('bridgeramppay-key-input'), '@tienda.rosa')
    fireEvent.press(getByTestId('bridgeramppay-recipient-continue'))
    expect(getByTestId('bridgeramppay-name')).toBeTruthy()
    expect(getByTestId('StepProgress')).toHaveTextContent(
      'registrationSteps, {"step":2,"totalSteps":6}'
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

  it('checks the key format before going on', () => {
    updatePayState({ step: 'recipient', breBKey: 'abc' })
    const { getByTestId } = renderPay()
    fireEvent.press(getByTestId('bridgeramppay-recipient-continue'))
    expect(getPayState().step).toBe('recipient')
    expect(getByTestId('bridgeramppay-key-error-invalid_bre_b_key')).toBeTruthy()
    fireEvent.changeText(getByTestId('bridgeramppay-key-input'), '3001234567')
    fireEvent.press(getByTestId('bridgeramppay-recipient-continue'))
    expect(getPayState().step).toBe('name')
  })

  it('shows three saved payees until the user asks for all', () => {
    const payees = [1, 2, 3, 4].map((n) => ({
      key: `@payee${n}`,
      name: `Persona ${n}`,
      walletAddress: USER.toLowerCase(),
      lastPaidAt: n,
    }))
    const { getByTestId, queryByTestId } = renderPay(undefined, payees)
    expect(getByTestId('bridgeramppay-payee-***yee3')).toBeTruthy()
    expect(queryByTestId('bridgeramppay-payee-***yee4')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-saved-all'))
    expect(getByTestId('bridgeramppay-payee-***yee4')).toBeTruthy()
  })

  it('shows the pesos left as dollars on their own screen and pays again with them', () => {
    updatePayState({
      step: 'problem',
      problem: 'in_dollars',
      destination: HOLDER,
      funding: 'copm',
      usdc: '50',
      error: { scope: 'send', code: 'swap_done_send_failed' },
    })
    const { getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-problem-in_dollars')).toHaveTextContent(
      /bridgeRampPay\.problem\.in_dollars\.title/
    )
    fireEvent.press(getByTestId('bridgeramppay-problem-again'))
    expect(getPayState()).toMatchObject({
      step: 'amount',
      funding: 'usdc',
      usdc: '50',
      error: null,
    })
  })

  it('starts over from a problem of a payment resumed after a restart', () => {
    updatePayState({
      step: 'problem',
      problem: 'swap_failed',
      destination: null,
      error: { scope: 'send', code: 'swap_failed' },
    })
    const { getByTestId } = renderPay()
    fireEvent.press(getByTestId('bridgeramppay-problem-retry'))
    expect(getPayState()).toMatchObject({ step: 'recipient', problem: null, error: null })
  })

  it('offers help with the code when the last payment could not be confirmed', () => {
    updatePayState({
      step: 'problem',
      problem: 'lost',
      error: { scope: 'tracking', code: 'pending_expired', requestId: 'pay_7' },
    })
    const { getByTestId } = renderPay()
    expect(getByTestId('bridgeramppay-problem-lost')).toHaveTextContent(/bridgeramp\.supportCode/)
    fireEvent.press(getByTestId('bridgeramppay-problem-help'))
    expect(navigate).toHaveBeenCalledWith(Screens.SupportContact, { order: { id: 'pay_7' } })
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
    expect(queryByTestId('StepProgress')).toBeNull()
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
    expect(queryByTestId('StepProgress')).toBeNull()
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

const HOLDER = {
  id: 'dst_1',
  status: 'verified',
  ownership: 'third_party',
  key_masked: '@tienda.rosa',
  owner_name: 'Rosa Martinez',
  holder: { name: 'Rosa Elena Martinez', bank: 'Bancolombia', document_last4: '1234' },
} as unknown as Destination

function quote(overrides: Partial<PayQuote> = {}): PayQuote {
  const now = new Date().toISOString()
  return {
    id: 'q_1',
    product: 'pay',
    destination_id: 'dst_1',
    destination_amount: { amount: '80948', asset: 'COP' },
    source_amount: { amount: '20', asset: 'USDC' },
    fees: { tucop: { amount: '0.40', asset: 'USDC' } },
    rate: { value: '4130', base: 'USDC', quote: 'COP' },
    settlement_time: { min_minutes: 15, max_minutes: 30 },
    expires_at: new Date(Date.now() + 120_000).toISOString(),
    created_at: now,
    ...overrides,
  } as PayQuote
}

describe('BridgeRampPayScreen amount step', () => {
  function typeAmount(getByTestId: (id: string) => any, digits: string) {
    for (const digit of digits) {
      fireEvent.press(getByTestId(`digit${digit}`))
    }
  }

  it('titles with the first name and shows no limits before Revisar', () => {
    updatePayState({ step: 'amount', destination: HOLDER })
    const { getByTestId, queryByTestId } = renderPay('60')
    expect(getByTestId('bridgeramppay-amount')).toHaveTextContent(
      /bridgeRampPay\.amount\.title, \{"name":"Rosa"\}/
    )
    expect(getByTestId('StepProgress')).toHaveTextContent(
      'registrationSteps, {"step":5,"totalSteps":6}'
    )
    expect(queryByTestId('bridgeramppay-limit')).toBeNull()
  })

  it('shows the minimum after Revisar and fixes it with Usar minimo', () => {
    updatePayState({ step: 'amount', destination: HOLDER })
    const { getByTestId, store } = renderPay('60')
    typeAmount(getByTestId, '1')
    fireEvent.press(getByTestId('bridgeramppay-amount-continue'))
    expect(getByTestId('bridgeramppay-limit')).toHaveTextContent(/bridgeRampPay\.limit\.min/)
    expect(store.getActions().map((a: { type: string }) => a.type)).not.toContain(
      'bridgeRampPay/requestQuote'
    )
    fireEvent.press(getByTestId('bridgeramppay-limit-fix'))
    expect(getByTestId('bridgeramppay-amount-continue')).not.toBeDisabled()
  })

  it('hides the pesos estimate while a limit line is shown', () => {
    updatePayState({ step: 'amount', destination: HOLDER, effectiveRate: '4000' })
    const { getByTestId, queryByTestId } = renderPay('60')
    typeAmount(getByTestId, '1')
    expect(getByTestId('bridgeramppay-estimate')).toBeTruthy()
    fireEvent.press(getByTestId('bridgeramppay-amount-continue'))
    expect(getByTestId('bridgeramppay-limit')).toBeTruthy()
    expect(queryByTestId('bridgeramppay-estimate')).toBeNull()
  })

  it('asks for a quote when the amount is in range', () => {
    updatePayState({ step: 'amount', destination: HOLDER })
    const { getByTestId, store } = renderPay('60')
    typeAmount(getByTestId, '20')
    fireEvent.press(getByTestId('bridgeramppay-amount-continue'))
    const quoteAction = store
      .getActions()
      .find((a: { type: string }) => a.type === 'bridgeRampPay/requestQuote')
    expect(quoteAction?.payload).toMatchObject({ usdc: '20' })
  })

  it('says the balance is short and offers the full balance', () => {
    updatePayState({ step: 'amount', destination: HOLDER })
    const { getByTestId } = renderPay('15')
    typeAmount(getByTestId, '20')
    expect(getByTestId('bridgeramppay-exceeds-balance')).toHaveTextContent(
      /bridgeRampPay\.amount\.overBalance, \{"amount":"US\$[0-9.,]+"\}/
    )
    expect(getByTestId('bridgeramppay-amount-continue')).toBeDisabled()
    fireEvent.press(getByTestId('bridgeramppay-use-balance'))
    expect(getByTestId('bridgeramppay-amount-value')).toHaveTextContent('US$15,00')
  })

  it('offers Max beside the balance on short phones, where the amount row is hidden', () => {
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 375, height: 667, scale: 2, fontScale: 1 })
    updatePayState({ step: 'amount', destination: HOLDER })
    const { getByTestId, queryByTestId } = renderPay('15')
    expect(queryByTestId('bridgeramppay-amount-options')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-max'))
    expect(getByTestId('bridgeramppay-amount-value')).toHaveTextContent('US$15,00')
    dimensions.mockRestore()
  })

  it('drops the estimate while over balance on short phones and says what can be paid', () => {
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 1 })
    updatePayState({ step: 'amount', destination: HOLDER, effectiveRate: '4000' })
    const { getByTestId, queryByTestId } = renderPay('15')
    typeAmount(getByTestId, '20')
    expect(getByTestId('bridgeramppay-exceeds-balance')).toHaveTextContent(
      /bridgeRampPay\.amount\.overBalance, \{"amount":"US\$15,00"\}/
    )
    expect(queryByTestId('bridgeramppay-estimate')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-use-balance'))
    expect(getByTestId('bridgeramppay-amount-value')).toHaveTextContent('US$15,00')
    dimensions.mockRestore()
  })

  it('keeps the amount row and no extra Max on tall phones', () => {
    updatePayState({ step: 'amount', destination: HOLDER })
    const { getByTestId, queryByTestId } = renderPay('15')
    expect(getByTestId('bridgeramppay-amount-options')).toBeTruthy()
    expect(queryByTestId('bridgeramppay-max')).toBeNull()
  })

  it('shows the server minimum as a limit line', () => {
    updatePayState({
      step: 'amount',
      destination: HOLDER,
      usdc: '3',
      error: { scope: 'quote', code: 'amount_below_minimum', limit: '5' },
    })
    const { getByTestId } = renderPay('60')
    expect(getByTestId('bridgeramppay-limit')).toHaveTextContent(
      /bridgeRampPay\.limit\.min, \{"amount":"US\$5,00"\}/
    )
  })

  it('shows a minimum in pesos in pesos, with no dollar fill-in', () => {
    updatePayState({
      step: 'amount',
      destination: HOLDER,
      usdc: '3',
      error: { scope: 'quote', code: 'amount_below_minimum', limit: '4000.00', limitAsset: 'COP' },
    })
    const { getByTestId, queryByTestId } = renderPay('60')
    expect(getByTestId('bridgeramppay-limit')).toHaveTextContent(/COP/)
    expect(getByTestId('bridgeramppay-limit')).not.toHaveTextContent(/US\$/)
    expect(queryByTestId('bridgeramppay-limit-fix')).toBeNull()
  })
})

describe('BridgeRampPayScreen review step', () => {
  it('shows what is paid with the fee, who gets it and the pay button with the amount', () => {
    updatePayState({ step: 'review', destination: HOLDER, quote: quote(), usdc: '20' })
    const { getByTestId } = renderPay('60')
    expect(getByTestId('StepProgress')).toHaveTextContent(
      'registrationSteps, {"step":6,"totalSteps":6}'
    )
    expect(getByTestId('bridgeramppay-review-send')).toHaveTextContent(/US\$20,00/)
    fireEvent.press(getByTestId('bridgeramppay-review-details/Toggle'))
    expect(getByTestId('LineItemRow/bridgeramppay-review-fee')).toHaveTextContent(/US\$/)
    expect(getByTestId('LineItemRowTitle/bridgeramppay-review-fee')).toHaveTextContent(
      'swapFlow.review.rampCosts'
    )
    expect(getByTestId('bridgeramppay-review-arrives')).toHaveTextContent(
      /bridgeRampPay\.review\.arrives.*bridgeRampPay\.review\.windowShort/
    )
    expect(getByTestId('bridgeramppay-review-recipient')).toHaveTextContent(
      /Rosa Elena Martinez.*@tienda\.rosa/
    )
    expect(getByTestId('bridgeramppay-send')).toHaveTextContent(
      /bridgeRampPay\.review\.cta, \{"amount":"US\$20,00"\}/
    )
  })

  it('shows what the Pesos swap costs when paying with Pesos, and nothing it cannot tell', () => {
    updatePayState({
      step: 'review',
      destination: HOLDER,
      quote: quote(),
      usdc: '20',
      funding: 'copm',
      copmPriceCost: {
        percent: '1.4',
        limitPercent: '0.9',
        measured: true,
        side: 'sell',
        amount: '1150',
      },
    })
    const { getByTestId, queryByTestId: queryFirst, unmount } = renderPay('0')
    expect(getByTestId('bridgeramppay-review-price-cost')).toHaveTextContent(
      /swapFlow\.review\.loss.*swapFlow\.review\.lossValue.*"percent":"1,4"/
    )
    expect(queryFirst('LineItemRow/bridgeramppay-review-loss-amount')).toBeNull()
    unmount()
    updatePayState({ copmPriceCost: null })
    const { getByTestId: getAgain, queryByTestId } = renderPay('0')
    expect(queryByTestId('bridgeramppay-review-price-cost')).toBeNull()
    fireEvent.press(getAgain('bridgeramppay-review-details/Toggle'))
    expect(getAgain('LineItemRow/bridgeramppay-review-details/LossUnmeasured')).toBeTruthy()
  })

  describe('a Pesos loss the person may accept', () => {
    const OFFER = {
      totalBps: 720,
      percent: '7.2',
      side: 'sell' as const,
      amount: '14400',
      receive: '19.8',
    }

    it('offers the loss on the amount step and asks again once accepted', () => {
      updatePayState({
        step: 'amount',
        destination: HOLDER,
        usdc: '20',
        funding: 'copm',
        effectiveRate: '4000',
        error: { scope: 'quote', code: 'copm_too_large' },
        copmLossOffer: OFFER,
      })
      const { getByTestId, queryByTestId, store } = renderPay('0', [], undefined, null, '500000')
      expect(getByTestId('bridgeramppay-loss-notice')).toBeTruthy()
      expect(queryByTestId('bridgeramppay-error-copm_too_large')).toBeNull()
      fireEvent.press(getByTestId('bridgeramppay-loss/Accept'))
      expect(getPayState()).toMatchObject({
        copmAcceptedLoss: OFFER,
        copmLossOffer: null,
        error: null,
      })
      expect(store.getActions()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: payRequestQuote.type,
            payload: expect.objectContaining({ usdc: '20' }),
          }),
        ])
      )
    })

    it('keeps the refusal when there is no offer', () => {
      updatePayState({
        step: 'amount',
        destination: HOLDER,
        usdc: '20',
        funding: 'copm',
        effectiveRate: '4000',
        error: { scope: 'quote', code: 'copm_too_large' },
      })
      const { getByTestId, queryByTestId } = renderPay('0', [], undefined, null, '500000')
      expect(getByTestId('bridgeramppay-error-copm_too_large')).toBeTruthy()
      expect(queryByTestId('bridgeramppay-loss-notice')).toBeNull()
    })

    it('keeps the box ticked on the review, and unticking goes back to the amount', () => {
      updatePayState({
        step: 'review',
        destination: HOLDER,
        quote: quote(),
        usdc: '20',
        funding: 'copm',
        copmAcceptedLoss: OFFER,
        copmPriceCost: {
          percent: '6.9',
          limitPercent: '6.4',
          measured: true,
          side: 'sell',
          amount: '13800',
        },
      })
      const { getByTestId } = renderPay('0', [], undefined, null, '500000')
      expect(getByTestId('bridgeramppay-loss/Check').props.accessibilityState).toEqual({
        checked: true,
      })
      // The ticked box never stands without the cost it accepts.
      expect(getByTestId('bridgeramppay-review-price-cost')).toHaveTextContent(/"percent":"6,9"/)
      fireEvent.press(getByTestId('bridgeramppay-loss/Check'))
      expect(getPayState()).toMatchObject({ step: 'amount', copmAcceptedLoss: null, quote: null })
    })

    it('shows no box on the review once the cost is back at 5% or less', () => {
      updatePayState({
        step: 'review',
        destination: HOLDER,
        quote: quote(),
        usdc: '20',
        funding: 'copm',
        copmAcceptedLoss: OFFER,
        copmPriceCost: {
          percent: '4.6',
          limitPercent: '4.1',
          measured: true,
          side: 'sell',
          amount: '9200',
        },
      })
      const { queryByTestId } = renderPay('0', [], undefined, null, '500000')
      expect(queryByTestId('bridgeramppay-loss/Check')).toBeNull()
    })
  })

  it('puts the Pesos cost above the Pesos row on short phones', () => {
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 1 })
    updatePayState({
      step: 'review',
      destination: HOLDER,
      quote: quote(),
      usdc: '20',
      funding: 'copm',
      copmPriceCost: {
        percent: '1.8',
        limitPercent: '1.3',
        measured: false,
        side: 'sell',
        amount: '3600',
      },
    })
    const { getByTestId, toJSON } = renderPay('0')
    expect(getByTestId('bridgeramppay-review-price-cost')).toBeTruthy()
    const tree = JSON.stringify(toJSON())
    const cost = tree.indexOf('bridgeramppay-review-price-cost')
    const payWith = tree.indexOf('bridgeramppay-review-paywith')
    expect(payWith).toBeGreaterThan(-1)
    expect(cost).toBeLessThan(payWith)
    dimensions.mockRestore()
  })

  it('keeps what they receive above Pagar on short phones', () => {
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 1 })
    updatePayState({ step: 'review', destination: HOLDER, quote: quote(), usdc: '20' })
    const { getByTestId, queryByTestId } = renderPay('60')
    expect(getByTestId('bridgeramppay-footer-receive')).toHaveTextContent(/80/)
    expect(queryByTestId('bridgeramppay-review-receive')).toBeNull()
    expect(getByTestId('bridgeramppay-review-cancel')).toHaveTextContent('cancel')
    dimensions.mockRestore()
  })

  it('leaves out the arrival row when the quote has no time window', () => {
    updatePayState({
      step: 'review',
      destination: HOLDER,
      quote: quote({ settlement_time: undefined }),
      usdc: '20',
    })
    const { queryByTestId } = renderPay('60')
    expect(queryByTestId('bridgeramppay-review-arrives')).toBeNull()
  })

  it('never shows the pay button with an expired quote', () => {
    jest.useFakeTimers()
    try {
      const created = Date.now()
      updatePayState({
        step: 'review',
        destination: HOLDER,
        quote: quote({
          created_at: new Date(created).toISOString(),
          expires_at: new Date(created + 1000).toISOString(),
        }),
        usdc: '20',
      })
      const { getByTestId, queryByTestId } = renderPay('60')
      expect(getByTestId('bridgeramppay-send')).toBeTruthy()
      void act(() => {
        jest.advanceTimersByTime(2000)
      })
      expect(getByTestId('bridgeramppay-expired')).toBeTruthy()
      expect(queryByTestId('bridgeramppay-send')).toBeNull()
      expect(getByTestId('bridgeramppay-requote')).toBeTruthy()
    } finally {
      jest.useRealTimers()
    }
  })

  it('cancels from the review', () => {
    updatePayState({ step: 'review', destination: HOLDER, quote: quote(), usdc: '20' })
    const { getByTestId, store } = renderPay('60')
    fireEvent.press(getByTestId('bridgeramppay-review-cancel'))
    expect(store.getActions().map((a: { type: string }) => a.type)).toContain(
      'bridgeRampPay/abandon'
    )
    expect(navigateBack).toHaveBeenCalled()
  })
})

describe('BridgeRampPayScreen pre-checks', () => {
  it('shows not available with Listo and fetches nothing when the gate is off', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const { getByTestId, queryByTestId } = renderPay('0')
    expect(getByTestId('bridgeramppay-unavailable')).toHaveTextContent(
      /bridgeRampPay\.unavailable\.title/
    )
    expect(queryByTestId('bridgeramppay-no-usdc')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-unavailable-done'))
    expect(navigateBack).toHaveBeenCalled()
  })

  it('keeps the end above the keyboard on the key step only, never on the identity form', () => {
    // The scroll gets onContentSizeChange only with keepEndInView.
    const keyStep = renderPay()
    expect(keyStep.getByTestId('bridgeramppay-recipient')).toBeTruthy()
    expect(keyStep.getByTestId('KeyboardAwareScrollView').props.onContentSizeChange).toBeInstanceOf(
      Function
    )
    keyStep.unmount()

    const identity = renderPay('0', [], {
      status: 'loaded',
      value: null,
      needsOnboarding: true,
      errorCode: null,
      onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
    } as RootState['bridgeramp']['party'])
    expect(identity.getByTestId('bridgeramppay-identity')).toBeTruthy()
    expect(
      identity.getByTestId('KeyboardAwareScrollView').props.onContentSizeChange
    ).toBeUndefined()
  })

  it('asks for identity first, before the dollars check, with no step', () => {
    const { getByTestId, queryByTestId } = renderPay('0', [], {
      status: 'loaded',
      value: null,
      needsOnboarding: true,
      errorCode: null,
      onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
    } as RootState['bridgeramp']['party'])
    expect(getByTestId('bridgeramppay-identity')).toHaveTextContent(
      /bridgeRampPay\.identity\.title/
    )
    expect(getByTestId('bridgeramppay-identity-steps/2')).toBeTruthy()
    expect(queryByTestId('StepProgress')).toBeNull()
    expect(queryByTestId('bridgeramppay-no-usdc')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-identity-start'))
    expect(queryByTestId('bridgeramppay-identity')).toBeNull()
  })

  it('leaves from the identity check with Ahora no', () => {
    const { getByTestId } = renderPay(undefined, [], {
      status: 'loaded',
      value: null,
      needsOnboarding: true,
      errorCode: null,
      onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
    } as RootState['bridgeramp']['party'])
    fireEvent.press(getByTestId('bridgeramppay-identity-later'))
    expect(navigateBack).toHaveBeenCalled()
  })

  it('sends a user with no Pesos nor Dolares to top up', () => {
    const { getByTestId, queryByTestId } = renderPay('0')
    expect(getByTestId('bridgeramppay-no-usdc')).toHaveTextContent(/bridgeRampPay\.noUsdc\.title/)
    expect(queryByTestId('StepProgress')).toBeNull()
    expect(queryByTestId('bridgeramppay-recipient')).toBeNull()
    // Nothing to change: no swap offered.
    expect(queryByTestId('bridgeramppay-no-usdc-swap')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-no-usdc-topup'))
    expect(navigateToDeposit).toHaveBeenCalled()
  })

  it('offers only to top up when Cambiar is off', () => {
    jest.mocked(getFeatureGate).mockImplementation((gate) => gate !== StatsigFeatureGates.SHOW_SWAP)
    const { getByTestId, queryByTestId } = renderPay('0')
    expect(queryByTestId('bridgeramppay-no-usdc-steps')).toBeNull()
    expect(queryByTestId('bridgeramppay-no-usdc-swap')).toBeNull()
    expect(getByTestId('bridgeramppay-no-usdc-topup')).toBeTruthy()
  })

  it('takes new payments with only its own switch on', () => {
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) => gate === StatsigFeatureGates.SHOW_BREB_PAYMENTS)
    const { getByTestId, queryByTestId } = renderPay('5')
    expect(queryByTestId('bridgeramppay-unavailable')).toBeNull()
    expect(getByTestId('bridgeramppay-recipient')).toBeTruthy()
  })

  it('goes straight to the key with USDC', () => {
    const { getByTestId, queryByTestId } = renderPay('5')
    expect(queryByTestId('bridgeramppay-no-usdc')).toBeNull()
    expect(getByTestId('bridgeramppay-recipient')).toBeTruthy()
  })

  it('never stops a payment on its way for the dollars check', () => {
    updatePayState({
      step: 'tracking',
      payment: { id: 'pay_1', status: 'processing' } as Payment,
    })
    const { queryByTestId, getByTestId } = renderPay('0')
    expect(queryByTestId('bridgeramppay-no-usdc')).toBeNull()
    expect(getByTestId('bridgeramppay-status-processing')).toBeTruthy()
  })
})

describe('BridgeRampPayScreen level limits', () => {
  const HALF = {
    level: 1,
    level_name: 'nuevo',
    manual: false,
    blocked: false,
    next_level: null,
    services: {
      pay: {
        currency: 'USDC',
        available: true,
        min_per_operation: '15',
        max_per_operation: '100',
        day: { limit: '300', used: '0', remaining: '300' },
        month: { limit: '1000', used: '0', remaining: '1000' },
        open_operations: { limit: 1, current: 0 },
      },
    },
  } as unknown as clientLimitsModule.ClientLimitsHalf

  function withLevels(limits: clientLimitsModule.ClientLimitsHalf | null) {
    jest
      .spyOn(clientLimitsModule, 'useClientLimitsState')
      .mockReturnValue({ limits, status: 'loaded' } as clientLimitsModule.ClientLimitsState)
  }

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('opens the level card from a limit line when levels are on', () => {
    withLevels(HALF)
    updatePayState({
      step: 'amount',
      destination: HOLDER,
      usdc: '3',
      error: { scope: 'quote', code: 'amount_below_minimum', limit: '5' },
    })
    const { getByTestId, queryByTestId } = renderPay('60')
    expect(queryByTestId('bridgeramppay-level')).toBeNull()
    fireEvent.press(getByTestId('bridgeramppay-view-limits'))
    expect(getByTestId('bridgeramppay-level')).toBeTruthy()
  })

  it('closes the level card when the amount changes', async () => {
    withLevels(HALF)
    const limitError = { scope: 'quote', code: 'amount_below_minimum', limit: '5' } as const
    updatePayState({ step: 'amount', destination: HOLDER, usdc: '3', error: limitError })
    const { getByTestId, queryByTestId } = renderPay('60')
    fireEvent.press(getByTestId('bridgeramppay-view-limits'))
    expect(getByTestId('bridgeramppay-level')).toBeTruthy()
    fireEvent.press(getByTestId('digit1'))
    expect(queryByTestId('bridgeramppay-level')).toBeNull()
    await act(async () => updatePayState({ error: limitError }))
    expect(getByTestId('bridgeramppay-view-limits')).toBeTruthy()
    expect(queryByTestId('bridgeramppay-level')).toBeNull()
  })

  it('offers no level link without client levels', () => {
    withLevels(null)
    updatePayState({
      step: 'amount',
      destination: HOLDER,
      usdc: '3',
      error: { scope: 'quote', code: 'amount_below_minimum', limit: '5' },
    })
    const { queryByTestId } = renderPay('60')
    expect(queryByTestId('bridgeramppay-view-limits')).toBeNull()
  })

  it('offers no level link before any limit is shown', () => {
    withLevels(HALF)
    updatePayState({ step: 'amount', destination: HOLDER })
    const { queryByTestId } = renderPay('60')
    expect(queryByTestId('bridgeramppay-view-limits')).toBeNull()
  })
})
