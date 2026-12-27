import Clipboard from '@react-native-clipboard/clipboard'
import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import DepositKey from 'src/bridgeramp/DepositKey'
import { USDC_ADDRESS_CELO } from 'src/bridgeramp/mentoRouter'
import { checkBridgeRampDeposit, startBridgeRampDeposit } from 'src/bridgeramp/saga'
import { initialState as bridgerampInitialState, depositReceiveChosen } from 'src/bridgeramp/slice'
import { refreshAllBalances } from 'src/home/actions'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { useClientLimits } from 'src/tucopramp/clientLimits'
import { forgetIdentityLimit, rememberIdentityLimit } from 'src/tucopramp/identityLimit'
import { navigateToURI } from 'src/utils/linking'
import { createMockStore, getMockStackScreenProps, RecursivePartial } from 'test/utils'

jest.mock('src/utils/linking', () => ({ navigateToURI: jest.fn() }))
jest.mock('src/tucopramp/clientLimits', () => ({
  ...jest.requireActual('src/tucopramp/clientLimits'),
  useClientLimits: jest.fn(() => null),
}))

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'

const depositAccount = {
  id: 'dep_1',
  product: 'deposit' as const,
  status: 'active',
  deposit_instructions: {
    rail: 'bre_b' as const,
    currency: 'COP' as const,
    bre_b_key: '@U6X8YSHWJ',
    account_holder_name: 'TUCOP COLOMBIA',
    bank_name: 'Banco Ejemplo',
  },
  destination: {
    address: USER as `0x${string}`,
    chain: 'eip155:42220' as const,
    asset: 'USDC' as const,
    token_contract: USDC_ADDRESS_CELO,
  },
  fee_bps: 100,
  created_at: '',
}

function depositState(overrides: RecursivePartial<RootState['bridgeramp']['deposit']> = {}) {
  return {
    ...bridgerampInitialState,
    deposit: {
      ...bridgerampInitialState.deposit,
      status: 'ready',
      account: depositAccount,
      usdcBaseline: '0',
      instructionsShownAt: Date.now(),
      ...overrides,
    },
  } as RootState['bridgeramp']
}

function renderKey(
  receive: 'pesos' | 'dollars',
  bridgeramp: RootState['bridgeramp'],
  skippedChoice?: boolean
) {
  const props = getMockStackScreenProps(Screens.DepositKey, { receive, skippedChoice })
  const replace = jest.fn()
  const goBack = jest.fn()
  const navigation = { ...props.navigation, replace, goBack } as any
  const store = createMockStore({ web3: { account: USER }, bridgeramp })
  const utils = render(
    <Provider store={store}>
      <DepositKey {...props} navigation={navigation} />
    </Provider>
  )
  return { ...utils, store, navigation }
}

const typesOf = (store: { getActions: () => { type: string }[] }) =>
  store.getActions().map((action) => action.type)

describe('DepositKey', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('asks for the deposit account when there is none yet', () => {
    const { store, getByTestId } = renderKey('pesos', bridgerampInitialState)
    expect(store.getActions()).toContainEqual(startBridgeRampDeposit())
    expect(getByTestId('deposit-key-loading')).toBeTruthy()
  })

  it('shows the key, holder, bank, fee, what the user receives and the 2 hour window', () => {
    const { getByTestId, getByText, queryByTestId } = renderKey('pesos', depositState())

    expect(getByTestId('deposit-key-key/Value')).toHaveTextContent('@U6X8YSHWJ')
    expect(getByText('TUCOP COLOMBIA')).toBeTruthy()
    expect(getByText('Banco Ejemplo')).toBeTruthy()
    expect(getByText('usdcRamp.percent, {"value":"1"}')).toBeTruthy()
    expect(getByText('bridgeramp.v5.key.subtitlePesos')).toBeTruthy()
    expect(getByTestId('deposit-key-window')).toHaveTextContent('bridgeramp.v5.key.window')
    expect(getByTestId('ramp-step-badge-step')).toHaveTextContent(
      'registrationSteps, {"step":2,"totalSteps":3}'
    )
    // Copying lives in the key field; the one button is "Ya transferi".
    expect(queryByTestId('deposit-key-copy')).toBeNull()
  })

  it('counts the key as step 1 of 2 when the receive choice was skipped', () => {
    const { getByTestId } = renderKey('pesos', depositState(), true)
    expect(getByTestId('ramp-step-badge-step')).toHaveTextContent(
      'registrationSteps, {"step":1,"totalSteps":2}'
    )
    fireEvent.press(getByTestId('deposit-key-transferred'))
    expect(getByTestId('ramp-step-badge-step')).toHaveTextContent(
      'registrationSteps, {"step":2,"totalSteps":2}'
    )
  })

  it('copies the key from the key field', () => {
    const { getByTestId } = renderKey('pesos', depositState())
    fireEvent.press(getByTestId('deposit-key-key/Copy'))
    expect(Clipboard.setString).toHaveBeenCalledWith('@U6X8YSHWJ')
  })

  it('offers to ask for the PIN again when it was closed, instead of a spinner', () => {
    const { getByTestId, queryByTestId, store, navigation } = renderKey(
      'pesos',
      depositState({ status: 'failed', account: null, errorCode: 'pin_cancelled' })
    )
    expect(queryByTestId('deposit-key-loading')).toBeNull()
    expect(getByTestId('deposit-key-pin-cancelled')).toHaveTextContent('bridgeramp.v5.key.pinTitle')
    const before = typesOf(store).filter((type) => type === startBridgeRampDeposit.type).length
    fireEvent.press(getByTestId('deposit-key-pin-cancelled/Retry'))
    expect(typesOf(store).filter((type) => type === startBridgeRampDeposit.type)).toHaveLength(
      before + 1
    )
    fireEvent.press(getByTestId('deposit-key-pin-cancelled/Back'))
    expect(navigation.goBack).toHaveBeenCalled()
  })

  it('waits for the transfer and looks for the payout every 15 seconds (Pesos)', async () => {
    const { getByTestId, store } = renderKey('pesos', depositState())

    fireEvent.press(getByTestId('deposit-key-transferred'))
    expect(getByTestId('deposit-key-waiting')).toBeTruthy()
    expect(getByTestId('deposit-key-timeline/0/current')).toBeTruthy()
    expect(getByTestId('deposit-key-timeline/2/pending')).toBeTruthy()
    expect(store.getActions()).toContainEqual(checkBridgeRampDeposit())

    await act(async () => {
      jest.advanceTimersByTime(15_000)
    })
    expect(store.getActions()).toContainEqual(refreshAllBalances())
    expect(typesOf(store).filter((type) => type === checkBridgeRampDeposit.type)).toHaveLength(2)

    fireEvent.press(getByTestId('deposit-key-view-key'))
    expect(getByTestId('deposit-key-instructions')).toBeTruthy()
  })

  it('goes home from the wait', () => {
    const { getByTestId } = renderKey('pesos', depositState())
    fireEvent.press(getByTestId('deposit-key-transferred'))
    fireEvent.press(getByTestId('deposit-key-waiting/Done'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('stores the Dolares choice and still watches for the dollars to arrive', async () => {
    const { getByTestId, store, getByText } = renderKey('dollars', depositState())

    expect(store.getActions()).toContainEqual(depositReceiveChosen({ receive: 'dollars' }))
    expect(getByText('bridgeramp.v5.key.subtitleDollars')).toBeTruthy()
    fireEvent.press(getByTestId('deposit-key-transferred'))
    expect(getByTestId('deposit-key-timeline/1/pending')).toBeTruthy()
    await act(async () => {
      jest.advanceTimersByTime(15_000)
    })
    expect(store.getActions()).toContainEqual(refreshAllBalances())
    expect(typesOf(store).filter((type) => type === checkBridgeRampDeposit.type)).toHaveLength(2)
  })

  it('opens the arrived screen once the dollars arrived (Dolares)', () => {
    const { navigation } = renderKey(
      'dollars',
      depositState({
        receive: 'dollars',
        done: {
          kind: 'dollars',
          usdcAmount: '20000000',
          copmAmount: null,
          txHash: null,
          arrivedAt: 1,
          at: 1,
        },
      })
    )
    expect(navigation.replace).toHaveBeenCalledWith(Screens.DepositArrived)
  })

  it('opens the arrived screen once the payout is detected (Pesos)', () => {
    const { navigation } = renderKey(
      'pesos',
      depositState({ pending: { usdcAmount: '20000000', flowId: 'dep-1' } })
    )
    expect(navigation.replace).toHaveBeenCalledWith(Screens.DepositArrived)
  })

  it('shows the error with a support code, retry and cancel', () => {
    const { getByTestId, store, navigation } = renderKey(
      'pesos',
      depositState({
        status: 'failed',
        account: null,
        errorCode: 'create_failed',
        errorRequestId: 'req_123',
      })
    )

    expect(getByTestId('deposit-key-error')).toHaveTextContent('bridgeramp.v5.key.errorTitle')
    expect(getByTestId('deposit-key-error')).toHaveTextContent('rampCommon.moneyNotMoved')
    expect(getByTestId('deposit-key-error-code/Value')).toHaveTextContent('req_123')

    const before = typesOf(store).filter((type) => type === startBridgeRampDeposit.type).length
    fireEvent.press(getByTestId('deposit-key-error/Retry'))
    expect(typesOf(store).filter((type) => type === startBridgeRampDeposit.type)).toHaveLength(
      before + 1
    )
    fireEvent.press(getByTestId('deposit-key-error/Cancel'))
    expect(navigation.goBack).toHaveBeenCalled()
  })

  it('keeps retry disabled on identity_rate_limited until Retry-After, with no time shown', () => {
    forgetIdentityLimit()
    rememberIdentityLimit('identity_rate_limited', 60, 'direct')
    const { getByTestId, store } = renderKey(
      'pesos',
      depositState({
        status: 'failed',
        account: null,
        errorCode: 'identity_rate_limited',
        errorRequestId: null,
      })
    )
    expect(getByTestId('deposit-key-error')).toHaveTextContent(
      'rampCommon.serviceErrors.identityLimited'
    )
    const before = typesOf(store).filter((type) => type === startBridgeRampDeposit.type).length
    fireEvent.press(getByTestId('deposit-key-error/Retry'))
    expect(typesOf(store).filter((type) => type === startBridgeRampDeposit.type)).toHaveLength(
      before
    )
    void act(() => {
      jest.advanceTimersByTime(60_000)
    })
    fireEvent.press(getByTestId('deposit-key-error/Retry'))
    expect(typesOf(store).filter((type) => type === startBridgeRampDeposit.type)).toHaveLength(
      before + 1
    )
  })

  it('says top-up is not available right now, with no retry', () => {
    const { getByTestId, queryByTestId, store, navigation } = renderKey(
      'pesos',
      depositState({
        status: 'failed',
        account: null,
        errorCode: 'deposit_use_required',
        errorRequestId: null,
      })
    )
    expect(getByTestId('deposit-key-error')).toHaveTextContent('bridgeramp.v5.key.unavailableTitle')
    expect(getByTestId('deposit-key-error')).toHaveTextContent('bridgeramp.v5.key.unavailableBody')
    expect(queryByTestId('deposit-key-error/Retry')).toBeNull()
    expect(queryByTestId('deposit-key-error/Cancel')).toBeNull()
    const before = typesOf(store).filter((type) => type === startBridgeRampDeposit.type).length
    fireEvent.press(getByTestId('deposit-key-error/Back'))
    expect(navigation.goBack).toHaveBeenCalled()
    expect(typesOf(store).filter((type) => type === startBridgeRampDeposit.type)).toHaveLength(
      before
    )
  })

  it('sends a key TuCOP turned off to support, with no retry', () => {
    const { getByTestId, queryByTestId, store } = renderKey(
      'pesos',
      depositState({
        status: 'failed',
        account: null,
        errorCode: 'deposit_locked_by_admin',
        errorRequestId: 'req_9',
      })
    )
    expect(getByTestId('deposit-key-error')).toHaveTextContent('bridgeramp.v5.key.lockedByTucop')
    expect(queryByTestId('deposit-key-error/Retry')).toBeNull()
    const before = typesOf(store).filter((type) => type === startBridgeRampDeposit.type).length
    fireEvent.press(getByTestId('deposit-key-error/Support'))
    expect(navigateToURI).toHaveBeenCalledWith('mailto:support@tucop.org')
    expect(typesOf(store).filter((type) => type === startBridgeRampDeposit.type)).toHaveLength(
      before
    )
  })

  it('never shows a key that pays another wallet', () => {
    const { getByTestId, queryByTestId } = renderKey(
      'pesos',
      depositState({
        account: {
          ...depositAccount,
          destination: {
            ...depositAccount.destination,
            address: '0x0000000000000000000000000000000000000001',
          },
        },
      })
    )
    expect(getByTestId('deposit-key-wrong-wallet')).toBeTruthy()
    expect(queryByTestId('deposit-key-key')).toBeNull()
    fireEvent.press(getByTestId('deposit-key-wrong-wallet/Support'))
    expect(navigateToURI).toHaveBeenCalledWith('mailto:support@tucop.org')
    fireEvent.press(getByTestId('deposit-key-wrong-wallet/Home'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('hides the key while deposits are paused', () => {
    jest.mocked(useClientLimits).mockReturnValue({
      services: { deposit: { paused_until: '2099-01-01T00:00:00Z' } },
    } as any)
    const { getByTestId, queryByTestId } = renderKey('pesos', depositState())
    expect(getByTestId('deposit-key-paused')).toHaveTextContent('bridgeramp.v5.key.pausedTitle')
    expect(queryByTestId('deposit-key-key')).toBeNull()
    fireEvent.press(getByTestId('deposit-key-paused/Level'))
    expect(navigate).toHaveBeenCalledWith(Screens.RampLevelScreen)
    fireEvent.press(getByTestId('deposit-key-paused/Home'))
    expect(navigateHome).toHaveBeenCalled()
  })
})
