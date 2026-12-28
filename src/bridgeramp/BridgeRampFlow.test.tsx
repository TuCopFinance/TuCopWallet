import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { AppState } from 'react-native'
import { Provider } from 'react-redux'
import BridgeRampFlow from 'src/bridgeramp/BridgeRampFlow'
import { RetirarStartFailed } from 'src/bridgeramp/BridgeRampWithdraw'
import { getCopmOracleStatus } from 'src/bridgeramp/mentoOracle'
import { BRIDGE_RAMP_QUIET_RETRY_MS } from 'src/bridgeramp/useBridgeRampAvailability'
import {
  COPM_ADDRESS_CELO,
  MentoOracleUnavailableError,
  MentoQuote,
  USDC_ADDRESS_CELO,
  quoteMentoSwap,
} from 'src/bridgeramp/mentoRouter'
import { prepareBridgeRampCalls } from 'src/bridgeramp/prepare'
import {
  CopmSwapError,
  CopmToUsdcExactInPlan,
  quoteCopmToUsdcExactIn,
} from 'src/swap/copmToExactUsdc'
import { SwapLossNeedsAcceptanceError } from 'src/swap/quoteGuards'
import { forgetRampLosses } from 'src/bridgeramp/lossAcceptance'
import { encodeFunctionData, erc20Abi } from 'viem'
import {
  createBridgeRampParty,
  checkBridgeRampWithdrawSwap,
  executeBridgeRampSwap,
  finishBridgeRampWithdraw,
  refreshBridgeRampWithdrawQuote,
  fetchBridgeRampDestinations,
  fetchBridgeRampParty,
  openBridgeRampPartyLink,
  pollBridgeRampWithdrawal,
  registerBridgeRampDestination,
  startBridgeRampWithdraw,
} from 'src/bridgeramp/saga'
import { initialState as bridgerampInitialState, withdrawReset } from 'src/bridgeramp/slice'
import { DirectWithdrawPrefill } from 'src/fiatExchanges/withdrawDraft'
import {
  navigate,
  navigateBack,
  navigateHome,
  popToScreen,
  replace,
} from 'src/navigator/NavigationService'
import { navigateToURI } from 'src/utils/linking'
import { confirmEmailCode, isEmailVerified, sendEmailCode } from 'src/bridgeramp/party/emailCheck'
import { TucopRampError } from 'src/tucopramp/types'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { RootState } from 'src/redux/reducers'
import { NetworkId } from 'src/transactions/types'
import networkConfig, { COPM_TOKEN_ID_MAINNET } from 'src/web3/networkConfig'
import { RecursivePartial, createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockCeloTokenId, mockTokenBalances } from 'test/values'
import useMoneyFlowLeaving from 'src/navigator/useMoneyFlowLeaving'

jest.mock('src/bridgeramp/mentoOracle')
jest.mock('src/bridgeramp/party/emailCheck', () => ({
  ...jest.requireActual('src/bridgeramp/party/emailCheck'),
  sendEmailCode: jest.fn(),
  confirmEmailCode: jest.fn(),
  isEmailVerified: jest.fn(() => false),
}))
jest.mock('src/navigator/useMoneyFlowLeaving', () => {
  const actual = jest.requireActual('src/navigator/useMoneyFlowLeaving')
  return { __esModule: true, default: jest.fn(actual.default) }
})
jest.mock('src/statsig')
jest.mock('src/swap/swapQuoteRequest', () => ({
  ...jest.requireActual('src/swap/swapQuoteRequest'),
  canSendAcceptedLoss: () => true,
}))
jest.mock('src/utils/linking', () => ({ navigateToURI: jest.fn() }))
jest.mock('src/bridgeramp/mentoRouter', () => ({
  ...jest.requireActual('src/bridgeramp/mentoRouter'),
  quoteMentoSwap: jest.fn(),
}))
jest.mock('src/swap/copmToExactUsdc', () => ({
  ...jest.requireActual('src/swap/copmToExactUsdc'),
  quoteCopmToUsdcExactIn: jest.fn(),
}))
jest.mock('src/bridgeramp/prepare', () => ({
  ...jest.requireActual('src/bridgeramp/prepare'),
  prepareBridgeRampCalls: jest.fn(),
}))

const mockOracle = jest.mocked(getCopmOracleStatus)
const mockQuote = jest.mocked(quoteMentoSwap)
const mockPrepare = jest.mocked(prepareBridgeRampCalls)
const mockBackend = jest.mocked(quoteCopmToUsdcExactIn)
const SQUID_ROUTER_CELO = '0xce16F69375520ab01377ce7B88f5BA8C48F8D666'

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'
const LIQUIDATION = '0xe2d21f9bd38d4555c340395d31af39ee3b11a995'

const freshOracle = {
  fresh: true,
  lastReportAt: 1_791_579_364,
  ageSeconds: 60,
  expirySeconds: 360,
  copPerUsd: 3195,
}

const withdrawQuote: MentoQuote = {
  direction: 'copmToUsdc',
  amountIn: BigInt('800000000000000000000000'),
  amountOut: BigInt(247_338_318),
  amountInWhole: new BigNumber('800000'),
  amountOutWhole: new BigNumber('247.338318'),
  copPerUsd: new BigNumber('3234.44'),
  quotedAt: Math.floor(Date.now() / 1000),
}

const verifiedParty = {
  id: 'pty_1',
  type: 'individual' as const,
  status: { kyc: 'approved', tos: 'accepted', endorsements: [{ name: 'cop', status: 'approved' }] },
  restricted: false,
  created_at: '',
  updated_at: '',
}

const destination = {
  id: 'dst_1',
  ownership: 'first_party' as const,
  rail: 'bre_b' as const,
  status: 'verified' as const,
  key_masked: '****4567',
  owner_name: null,
  holder: { name: 'ANA PEREZ', bank: 'Bancolombia', document_last4: '4821' },
  rejection_reason: null,
  verified_at: '',
  confirmed_at: null,
  created_at: '',
  updated_at: '',
}

const tucopQuote = {
  id: 'qte_1',
  product: 'withdraw' as const,
  destination_id: 'dst_1',
  destination_amount: { amount: '790000.00', asset: 'COP' },
  source_amount: { amount: '246.101626', asset: 'USDC' },
  fees: { tucop: { amount: '2.461016', asset: 'USDC' } },
  rate: {
    value: '3210',
    base: 'USDC' as const,
    quote: 'COP' as const,
    source: 'bridge',
    observed_at: '',
  },
  rounding_mode: 'ceil' as const,
  expires_at: '',
  created_at: '',
}

const withdrawal = {
  id: 'wdr_1',
  product: 'withdraw' as const,
  status: 'active' as const,
  destination_id: 'dst_1',
  deposit: {
    address: LIQUIDATION as `0x${string}`,
    chain: 'eip155:42220' as const,
    asset: 'USDC' as const,
    token_contract: USDC_ADDRESS_CELO,
    minimum_destination_amount: { amount: '4000.00', asset: 'COP' },
  },
  fee_bps: 150,
  return_address: USER as `0x${string}`,
  payouts: [],
  created_at: '',
}

function readyState(overrides: RecursivePartial<RootState['bridgeramp']> = {}) {
  return {
    ...bridgerampInitialState,
    party: {
      status: 'loaded',
      value: verifiedParty,
      needsOnboarding: false,
      errorCode: null,
      onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
    },
    destinations: {
      status: 'loaded',
      items: [destination],
      errorCode: null,
      registering: { destinationId: null, status: 'idle' },
    },
    ...overrides,
  } as RootState['bridgeramp']
}

function renderFlow(
  direction: 'offramp' | 'onramp',
  bridgeramp: RootState['bridgeramp'] = bridgerampInitialState,
  prefill?: DirectWithdrawPrefill
) {
  const store = createMockStore({
    web3: { account: USER },
    bridgeramp,
    tokens: {
      tokenBalances: {
        [mockCeloTokenId]: mockTokenBalances[mockCeloTokenId],
        [COPM_TOKEN_ID_MAINNET]: {
          tokenId: COPM_TOKEN_ID_MAINNET,
          networkId: NetworkId['celo-mainnet'],
          address: '0x8a567e2ae79ca692bd748ab832081c45de4041ea',
          symbol: 'COPm',
          name: 'Peso digital',
          decimals: 18,
          imageUrl: '',
          balance: '1000000',
          priceUsd: '0.00031',
          priceFetchedAt: Date.now(),
          isFeeCurrency: true,
        },
        [networkConfig.usdcTokenId]: {
          tokenId: networkConfig.usdcTokenId,
          networkId: NetworkId['celo-mainnet'],
          address: networkConfig.usdcTokenId.split(':')[1],
          symbol: 'USDC',
          name: 'USDC',
          decimals: 6,
          imageUrl: '',
          balance: '0',
          priceUsd: '1',
          priceFetchedAt: Date.now(),
        },
      },
    },
  })
  const utils = render(
    <Provider store={store}>
      <BridgeRampFlow
        {...getMockStackScreenProps(Screens.BridgeRampFlow, { direction, prefill })}
      />
    </Provider>
  )
  return { ...utils, store }
}

async function typeAmount(getByTestId: (id: string) => any, amount: string) {
  fireEvent.changeText(getByTestId('bridgeramp-amount'), amount)
  await act(async () => {
    jest.advanceTimersByTime(500)
  })
}

const backendPlan = (): CopmToUsdcExactInPlan => {
  const copmIn = BigInt('800000000000000000000000')
  return {
    provider: 'squid',
    copmIn,
    usdcOut: BigInt(248_100_000),
    minUsdcOut: BigInt(246_860_000),
    allowanceTarget: SQUID_ROUTER_CELO,
    transactions: [
      {
        from: USER.toLowerCase(),
        to: COPM_ADDRESS_CELO,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [SQUID_ROUTER_CELO, copmIn],
        }),
        gas: BigInt(60_000),
        maxFeePerGas: BigInt(10),
        _baseFeePerGas: BigInt(5),
      },
      {
        from: USER.toLowerCase(),
        to: SQUID_ROUTER_CELO,
        data: '0x846a1bc6',
        value: BigInt(0),
        gas: BigInt(1_200_000),
        maxFeePerGas: BigInt(10),
        _baseFeePerGas: BigInt(5),
      },
    ] as CopmToUsdcExactInPlan['transactions'],
    feeCurrency: { ...mockTokenBalances[mockCeloTokenId], balance: new BigNumber(1) } as any,
    priceCost: {
      percent: '1.2',
      limitPercent: '0.7',
      measured: true,
      side: 'sell',
      amount: '9600',
    },
  }
}

describe('BridgeRampFlow', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockOracle.mockResolvedValue(freshOracle)
    jest.mocked(getFeatureGate).mockReturnValue(false)
    // The route with our fee has no quote unless a test gives one: the
    // on-chain market prices the withdraw.
    mockBackend.mockRejectedValue(new CopmSwapError('no_route', 'none'))
  })

  afterEach(() => {
    jest.useRealTimers()
    forgetRampLosses()
  })

  describe('dollars or digital pesos', () => {
    function enableUsdc(direction: 'offramp' | 'onramp') {
      const gate =
        direction === 'offramp'
          ? StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP
          : StatsigFeatureGates.SHOW_USDCRAMP_ONRAMP
      jest.mocked(getFeatureGate).mockImplementation((g) => g === gate)
    }

    it('has no currency switch while the dollars gate is off', () => {
      const { queryByTestId } = renderFlow('offramp', readyState())
      expect(queryByTestId('bridgeramp-source-usdc')).toBeNull()
    })

    it('starts on digital pesos and switches to the dollars withdraw', () => {
      enableUsdc('offramp')
      const { getByTestId, getByText, queryByTestId } = renderFlow('offramp', readyState())

      expect(getByText('rampProviders.bridgeramp.name')).toBeTruthy()
      expect(queryByTestId('usdcramp-amount')).toBeNull()

      fireEvent.press(getByTestId('bridgeramp-source-usdc'))

      expect(getByTestId('usdcramp-amount')).toBeTruthy()
    })

    it('locks the currency while a digital pesos withdrawal is under way', () => {
      enableUsdc('offramp')
      const { getByTestId } = renderFlow(
        'offramp',
        readyState({
          withdraw: { ...bridgerampInitialState.withdraw, status: 'awaiting_payout' },
        })
      )

      expect(getByTestId('bridgeramp-source-usdc')).toBeDisabled()
    })
  })

  describe('deposit entry', () => {
    function renderEntry(bridgeramp: RootState['bridgeramp']) {
      const props = getMockStackScreenProps(Screens.BridgeRampFlow, { direction: 'onramp' })
      const replace = jest.fn()
      const store = createMockStore({ web3: { account: USER }, bridgeramp })
      const utils = render(
        <Provider store={store}>
          <BridgeRampFlow {...props} navigation={{ ...props.navigation, replace } as any} />
        </Provider>
      )
      return { ...utils, store, replace }
    }

    it('checks the party and keeps the onboarding on screen until it can transact', () => {
      const { store, replace, getByText } = renderEntry(bridgerampInitialState)
      expect(store.getActions()).toEqual(expect.arrayContaining([fetchBridgeRampParty()]))
      expect(getByText('rampProviders.bridgeramp.name')).toBeTruthy()
      expect(replace).not.toHaveBeenCalled()
    })

    it('shows the account steps with their own badge instead of the service badge', () => {
      const { getByTestId, queryByTestId } = renderEntry(
        readyState({
          party: {
            status: 'loaded',
            value: null,
            needsOnboarding: true,
            errorCode: null,
            onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
          },
        })
      )
      expect(queryByTestId('ramp-step-badge')).toBeNull()
      expect(getByTestId('bridgeramp-onboarding-step')).toHaveTextContent(
        'registrationSteps, {"step":1,"totalSteps":4}'
      )
    })

    it('moves on to the receive choice once the party can transact', () => {
      const { replace, store } = renderEntry(readyState())
      expect(replace).toHaveBeenCalledWith(Screens.DepositReceiveChoice)
      // The account (a signed call) is only asked for on the key screen.
      expect(store.getActions().map((a: { type: string }) => a.type)).not.toContain(
        'bridgeramp/startDeposit'
      )
    })

    it('opens the arrived deposit when a payout is waiting for the user', () => {
      const { replace } = renderEntry(
        readyState({
          deposit: {
            ...bridgerampInitialState.deposit,
            pending: { usdcAmount: '20000000', flowId: 'dep-1' },
          },
        })
      )
      expect(replace).toHaveBeenCalledWith(Screens.DepositArrived)
    })
  })

  describe('withdraw: amount step', () => {
    const twoKeys = {
      destinations: {
        status: 'loaded' as const,
        items: [destination, { ...destination, id: 'dst_2', key_masked: '****9999' }],
        errorCode: null,
        registering: { destinationId: null, status: 'idle' as const },
      },
    }

    it('prepares the withdrawal chosen in Retirar at once, without asking again', async () => {
      mockQuote.mockResolvedValue(withdrawQuote)
      const prefill: DirectWithdrawPrefill = {
        currency: 'pesos',
        amount: '800000',
        destinationId: 'dst_1',
      }
      const { getByTestId, queryByTestId, getByText, store } = renderFlow(
        'offramp',
        readyState(twoKeys),
        prefill
      )
      expect(getByTestId('withdraw-preparing')).toBeTruthy()
      expect(queryByTestId('bridgeramp-amount')).toBeNull()
      expect(queryByTestId('bridgeramp-destination-dst_2')).toBeNull()
      expect(queryByTestId('bridgeramp-source-usdc')).toBeNull()
      // Retirar's last step, inside the service.
      expect(getByText('rampProviders.bridgeramp.name')).toBeTruthy()
      expect(getByTestId('ramp-step-badge-step')).toHaveTextContent(
        'registrationSteps, {"step":4,"totalSteps":4}'
      )
      await waitFor(() =>
        expect(store.getActions().map((a: { type: string }) => a.type)).toContain(
          startBridgeRampWithdraw.type
        )
      )
      const start = store
        .getActions()
        .find((a) => a.type === startBridgeRampWithdraw.type) as ReturnType<
        typeof startBridgeRampWithdraw
      >
      expect(start.payload).toMatchObject({ destinationId: 'dst_1', usdcMinOut: '246.101626' })
    })

    it('shows why the service did not open the withdrawal, with a way out to P2P', () => {
      jest
        .mocked(getFeatureGate)
        .mockImplementation((g) => g === StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP)
      const { getByTestId, queryByTestId, store } = renderFlow(
        'offramp',
        readyState({
          ...twoKeys,
          withdraw: {
            ...bridgerampInitialState.withdraw,
            status: 'start_failed',
            errorCode: 'service_unavailable',
            errorRequestId: 'req_7d1e',
          },
        }),
        { currency: 'pesos', amount: '800000', destinationId: 'dst_1' }
      )
      expect(getByTestId('withdraw-start-failed')).toHaveTextContent(
        'rampWithdraw.start.failedTitle'
      )
      expect(getByTestId('withdraw-start-failed-code')).toHaveTextContent(/req_7d1e/)
      fireEvent.press(getByTestId('withdraw-start-failed-p2p'))
      expect(navigateBack).toHaveBeenCalled()
      expect(store.getActions()).toContainEqual(withdrawReset())
      // Two actions at most: back already changes the amount.
      expect(queryByTestId('withdraw-start-failed-amount')).toBeNull()
    })

    it('puts Reintentar first and the amount as a link when P2P TuCOP is off', () => {
      jest.mocked(getFeatureGate).mockReturnValue(false)
      const onRetry = jest.fn()
      const { getByTestId, getByText } = render(
        <Provider store={createMockStore()}>
          <RetirarStartFailed reason="no" onRetry={onRetry} />
        </Provider>
      )
      fireEvent.press(getByTestId('withdraw-start-failed-retry'))
      expect(onRetry).toHaveBeenCalled()
      expect(getByText('rampWithdraw.method.changeAmount')).toBeTruthy()
      fireEvent.press(getByTestId('withdraw-start-failed-amount'))
      expect(popToScreen).toHaveBeenCalledWith(Screens.SelectRampProvider, {
        direction: 'offramp',
      })
    })

    it.each([false, true])(
      'offers Cambiar monto, not Reintentar, when the amount itself was refused (P2P shown: %s)',
      (p2p) => {
        jest.mocked(getFeatureGate).mockReturnValue(p2p)
        const { getByTestId, queryByTestId } = render(
          <Provider store={createMockStore()}>
            <RetirarStartFailed reason="too large" amountRefused />
          </Provider>
        )
        expect(queryByTestId('withdraw-start-failed-retry')).toBeNull()
        fireEvent.press(getByTestId('withdraw-start-failed-amount'))
        expect(popToScreen).toHaveBeenCalledWith(Screens.SelectRampProvider, {
          direction: 'offramp',
        })
      }
    )

    it('offers the amount as the way out when P2P TuCOP is off', () => {
      jest.mocked(getFeatureGate).mockReturnValue(false)
      const { getByTestId, queryByTestId } = renderFlow(
        'offramp',
        readyState({
          ...twoKeys,
          withdraw: {
            ...bridgerampInitialState.withdraw,
            status: 'start_failed',
            errorCode: 'service_unavailable',
          },
        }),
        { currency: 'pesos', amount: '800000', destinationId: 'dst_1' }
      )
      expect(queryByTestId('withdraw-start-failed-p2p')).toBeNull()
      fireEvent.press(getByTestId('withdraw-start-failed-amount'))
      expect(popToScreen).toHaveBeenCalledWith(Screens.SelectRampProvider, {
        direction: 'offramp',
      })
    })

    it('checks the key typed in Retirar with one tap instead of a new form', () => {
      const { getByTestId, queryByTestId, store } = renderFlow('offramp', readyState(twoKeys), {
        currency: 'pesos',
        amount: '800000',
        destinationId: '',
        breBKey: '@juanaperez',
      })
      expect(queryByTestId('bridgeramp-amount')).toBeNull()
      expect(queryByTestId('bridgeramp-destination-input')).toBeNull()
      fireEvent.press(getByTestId('withdraw-key-check-verify'))
      const register = store
        .getActions()
        .find((a) => a.type === registerBridgeRampDestination.type) as ReturnType<
        typeof registerBridgeRampDestination
      >
      expect(register.payload.breBKey).toBe('@juanaperez')
    })

    it('counts from step 1 when opened on its own', () => {
      const { getByTestId } = renderFlow('offramp', readyState(twoKeys))
      expect(getByTestId('ramp-step-badge-step')).toHaveTextContent(
        'registrationSteps, {"step":1,"totalSteps":4}'
      )
    })

    it('opens the dollars withdraw chosen in Retirar and says why it cannot start', () => {
      jest
        .mocked(getFeatureGate)
        .mockImplementation((g) => g === StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)
      // The test wallet holds no dollars.
      const { getByTestId, queryByTestId, store } = renderFlow('offramp', readyState(), {
        currency: 'dollars',
        amount: '60',
        destinationId: 'dst_1',
      })
      expect(queryByTestId('usdcramp-amount-input')).toBeNull()
      expect(queryByTestId('bridgeramp-source-usdc')).toBeNull()
      expect(getByTestId('withdraw-start-failed-reason')).toHaveTextContent(
        'usdcRamp.exceedsBalance'
      )
      expect(store.getActions().map((a: { type: string }) => a.type)).not.toContain(
        startBridgeRampWithdraw.type
      )
    })

    it('opens a dollars withdrawal already under way in the dollars panel', () => {
      jest
        .mocked(getFeatureGate)
        .mockImplementation((g) => g === StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP)
      const { getByTestId } = renderFlow(
        'offramp',
        readyState({
          withdraw: {
            ...bridgerampInitialState.withdraw,
            status: 'awaiting_payout',
            currency: 'dollars',
          },
        })
      )
      expect(getByTestId('bridgeramp-source-usdc')).toHaveProp('accessibilityState', {
        selected: true,
        disabled: true,
      })
    })

    it('keeps a dollars withdrawal under way in its panel with the dollars gate off', () => {
      jest.mocked(getFeatureGate).mockReturnValue(false)
      const { getByTestId, queryByTestId } = renderFlow(
        'offramp',
        readyState({
          withdraw: {
            ...bridgerampInitialState.withdraw,
            status: 'awaiting_payout',
            currency: 'dollars',
          },
        })
      )
      expect(getByTestId('usdcramp-progress-paying')).toBeTruthy()
      expect(queryByTestId('bridgeramp-source-usdc')).toBeNull()
    })

    it('loads the party on mount and leaves destinations until the party is ready', () => {
      const { store } = renderFlow('offramp')
      expect(store.getActions()).toEqual(expect.arrayContaining([fetchBridgeRampParty()]))
      // Before onboarding TuCOPRamp answers party_required for destinations.
      expect(store.getActions()).not.toEqual(
        expect.arrayContaining([fetchBridgeRampDestinations()])
      )
    })

    it('loads the destinations once the party can transact', () => {
      const { store } = renderFlow('offramp', readyState())
      expect(store.getActions()).toEqual(
        expect.arrayContaining([fetchBridgeRampParty(), fetchBridgeRampDestinations()])
      )
    })

    it('offers a retry when the destinations could not be loaded', () => {
      const { getByTestId, store } = renderFlow(
        'offramp',
        readyState({
          destinations: {
            status: 'error',
            items: [],
            errorCode: 'provider_unavailable',
            registering: { destinationId: null, status: 'idle' },
          },
        })
      )
      const before = store
        .getActions()
        .filter((a) => a.type === fetchBridgeRampDestinations.type).length
      fireEvent.press(getByTestId('bridgeramp-destinations-error/bridgeramp.retry'))
      expect(
        store.getActions().filter((a) => a.type === fetchBridgeRampDestinations.type)
      ).toHaveLength(before + 1)
    })

    it('explains a destination error code instead of showing it raw', () => {
      const { getByTestId } = renderFlow(
        'offramp',
        readyState({
          destinations: {
            status: 'loaded',
            items: [destination],
            errorCode: 'verification_timeout',
            registering: { destinationId: null, status: 'error' },
          },
        })
      )
      expect(getByTestId('bridgeramp-destination-failed')).toHaveTextContent(
        'bridgeramp.destination.rejected.verification_timeout'
      )
    })

    it('marks the selected destination for accessibility', () => {
      const { getByTestId } = renderFlow('offramp', readyState())
      expect(getByTestId('bridgeramp-destination-dst_1')).toHaveAccessibilityState({
        selected: true,
      })
    })

    it('keeps a failed start on the amount step with its message and support code', () => {
      const { getByTestId, queryByTestId } = renderFlow(
        'offramp',
        readyState({
          withdraw: {
            ...bridgerampInitialState.withdraw,
            status: 'start_failed',
            errorCode: 'quote_failed',
            errorRequestId: 'req_7',
          },
        })
      )
      expect(queryByTestId('bridgeramp-progress-paying')).toBeNull()
      expect(getByTestId('bridgeramp-amount')).toBeTruthy()
      expect(getByTestId('bridgeramp-start-failed')).toHaveTextContent(
        /bridgeramp.withdraw.startError.quote_failed/
      )
      expect(getByTestId('bridgeramp-start-failed')).toHaveTextContent(/req_7/)
    })

    it('shows the minimum in dollars the API answered for a withdraw under it', () => {
      const { getByTestId } = renderFlow(
        'offramp',
        readyState({
          withdraw: {
            ...bridgerampInitialState.withdraw,
            status: 'start_failed',
            errorCode: 'amount_below_minimum',
            errorMinimumUsd: '75.00',
          },
        })
      )
      expect(getByTestId('bridgeramp-start-failed')).toHaveTextContent(
        /bridgeramp.withdraw.startError.amount_below_minimum_usd/
      )
      expect(getByTestId('bridgeramp-start-failed')).toHaveTextContent(/75,00/)
    })

    const onboardingParty = {
      party: {
        status: 'loaded' as const,
        value: null,
        needsOnboarding: true,
        errorCode: null,
        onboarding: { status: 'idle' as const, errorCode: null, errorRequestId: null },
      },
    }

    it('asks for the names first, one question per screen', () => {
      const { getByTestId, queryByTestId } = renderFlow('offramp', readyState(onboardingParty))
      expect(getByTestId('bridgeramp-party-onboarding')).toBeTruthy()
      expect(getByTestId('bridgeramp-onboarding-step-name')).toBeTruthy()
      expect(queryByTestId('bridgeramp-onboarding-document')).toBeNull()
      expect(queryByTestId('bridgeramp-onboarding-email')).toBeNull()
      expect(getByTestId('bridgeramp-onboarding-next')).toBeDisabled()
      // The sign-up is the whole screen: no currency tabs, level card or amount, one badge.
      expect(queryByTestId('bridgeramp-continue')).toBeNull()
      expect(queryByTestId('bridgeramp-source-copm')).toBeNull()
      expect(queryByTestId('client-level-card')).toBeNull()
      expect(queryByTestId('ramp-step-badge')).toBeNull()
    })

    it('refuses numbers and symbols in the names as they are typed', () => {
      const { getByTestId, queryByTestId } = renderFlow('offramp', readyState(onboardingParty))
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-first-names'), 'Ana2')
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-last-names'), 'Pérez')
      expect(getByTestId('bridgeramp-onboarding-first-names-error')).toHaveTextContent(
        'bridgeramp.onboarding.nameInvalid'
      )
      expect(queryByTestId('bridgeramp-onboarding-last-names-error')).toBeNull()
      expect(getByTestId('bridgeramp-onboarding-next')).toBeDisabled()
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-first-names'), "Ana María O'Neil")
      expect(queryByTestId('bridgeramp-onboarding-first-names-error')).toBeNull()
      expect(getByTestId('bridgeramp-onboarding-next')).toBeEnabled()
    })

    it('shows the document rule before typing and the foreigner hint under the type', () => {
      const { getByTestId } = renderFlow('offramp', readyState(onboardingParty))
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-first-names'), 'Ana')
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-last-names'), 'Perez')
      fireEvent.press(getByTestId('bridgeramp-onboarding-next'))
      expect(getByTestId('bridgeramp-onboarding-step-document')).toHaveTextContent(
        'bridgeramp.onboarding.foreignerHint'
      )
      expect(getByTestId('bridgeramp-onboarding-document-rule')).toHaveTextContent(
        'tucopramp.documentInvalid.CC'
      )
      expect(getByTestId('bridgeramp-onboarding-next')).toBeDisabled()
    })

    it('goes back a step keeping what was typed', () => {
      const { getByTestId } = renderFlow('offramp', readyState(onboardingParty))
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-first-names'), 'Ana')
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-last-names'), 'Perez')
      fireEvent.press(getByTestId('bridgeramp-onboarding-next'))
      fireEvent.press(getByTestId('bridgeramp-onboarding-back'))
      expect(getByTestId('bridgeramp-onboarding-first-names')).toHaveProp('value', 'Ana')
    })

    const sendCode = jest.mocked(sendEmailCode)
    const confirmCode = jest.mocked(confirmEmailCode)
    const rampError = (httpStatus: number, code: string, extra: object = {}) =>
      new TucopRampError({
        httpStatus,
        code,
        message: code,
        envelope: { code, status: httpStatus, ...extra } as any,
        ...extra,
      })

    function toEmailStep(getByTestId: (id: string) => any, document = '1.017.123.456') {
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-first-names'), 'Ana  Maria ')
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-last-names'), 'Perez Gomez')
      fireEvent.press(getByTestId('bridgeramp-onboarding-next'))
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-document'), document)
      fireEvent.press(getByTestId('bridgeramp-onboarding-next'))
    }

    function createdRequest(store: any) {
      const create = store.getActions().find((a: any) => a.type === createBridgeRampParty.type) as
        | ReturnType<typeof createBridgeRampParty>
        | undefined
      return create?.payload.request
    }

    beforeEach(() => {
      sendCode.mockReset().mockResolvedValue({ expires_at: '2026-12-28T16:30:00.000Z' })
      confirmCode.mockReset().mockResolvedValue(undefined)
      jest.mocked(isEmailVerified).mockReturnValue(false)
    })

    it('sends a code to the email and creates the party only once the code is right', async () => {
      const { getByTestId, store } = renderFlow('offramp', readyState(onboardingParty))
      toEmailStep(getByTestId)
      expect(getByTestId('bridgeramp-onboarding-step')).toHaveTextContent(
        'registrationSteps, {"step":3,"totalSteps":4}'
      )
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), ' ana@example.com ')
      expect(getByTestId('bridgeramp-onboarding-consent')).toHaveAccessibilityState({
        checked: false,
      })
      expect(getByTestId('bridgeramp-onboarding-submit')).toBeDisabled()
      fireEvent.press(getByTestId('bridgeramp-onboarding-consent'))
      expect(getByTestId('bridgeramp-onboarding-submit')).toBeEnabled()
      expect(getByTestId('bridgeramp-onboarding-submit')).toHaveTextContent(
        'bridgeramp.onboarding.sendCode'
      )

      fireEvent.press(getByTestId('bridgeramp-onboarding-submit'))
      await waitFor(() => expect(getByTestId('bridgeramp-onboarding-step-code')).toBeTruthy())
      expect(sendCode).toHaveBeenCalledWith('ana@example.com')
      expect(getByTestId('bridgeramp-onboarding-code-body')).toHaveTextContent(
        /bridgeramp.onboarding.codeBody/
      )
      // Nothing is created until the code is checked.
      expect(createdRequest(store)).toBeUndefined()

      fireEvent.changeText(getByTestId('bridgeramp-onboarding-code'), '49302')
      expect(confirmCode).not.toHaveBeenCalled()
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-code'), '493027')
      await waitFor(() => expect(createdRequest(store)).toBeDefined())
      expect(confirmCode).toHaveBeenCalledWith('ana@example.com', '493027')
      expect(createdRequest(store)).toMatchObject({
        type: 'individual',
        first_names: 'Ana Maria',
        last_names: 'Perez Gomez',
        nationality: 'COL',
        document_type: 'CC',
        document_number: '1017123456',
        email: 'ana@example.com',
        consent: { version: '2026-10-10', accepted_at: expect.any(String) },
        redirect_url: 'https://tucop.xyz/ramp/verificacion-lista',
      })
    })

    it('clears a wrong code and creates nothing', async () => {
      confirmCode.mockRejectedValue(rampError(401, 'invalid_code'))
      const { getByTestId, store } = renderFlow('offramp', readyState(onboardingParty))
      toEmailStep(getByTestId)
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), 'ana@example.com')
      fireEvent.press(getByTestId('bridgeramp-onboarding-consent'))
      fireEvent.press(getByTestId('bridgeramp-onboarding-submit'))
      await waitFor(() => expect(getByTestId('bridgeramp-onboarding-step-code')).toBeTruthy())
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-code'), '111111')
      await waitFor(() =>
        expect(getByTestId('bridgeramp-onboarding-code-error')).toHaveTextContent(
          'bridgeramp.onboarding.codeError.wrong'
        )
      )
      expect(getByTestId('bridgeramp-onboarding-code')).toHaveProp('value', '')
      expect(createdRequest(store)).toBeUndefined()
    })

    it('waits out too many tries with the code and resend off', async () => {
      confirmCode.mockRejectedValue(
        rampError(429, 'rate_limited_email', { retryAfterSeconds: 130 })
      )
      const { getByTestId } = renderFlow('offramp', readyState(onboardingParty))
      toEmailStep(getByTestId)
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), 'ana@example.com')
      fireEvent.press(getByTestId('bridgeramp-onboarding-consent'))
      fireEvent.press(getByTestId('bridgeramp-onboarding-submit'))
      await waitFor(() => expect(getByTestId('bridgeramp-onboarding-step-code')).toBeTruthy())
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-code'), '111111')
      await waitFor(() =>
        expect(getByTestId('bridgeramp-onboarding-code-error')).toHaveTextContent(
          'bridgeramp.onboarding.codeError.tooMany, {"minutes":3}'
        )
      )
      expect(getByTestId('bridgeramp-onboarding-code')).toHaveProp('editable', false)
      expect(getByTestId('bridgeramp-onboarding-resend')).toBeDisabled()
    })

    it('keeps a refused email on the email step and sends nothing until it changes', async () => {
      sendCode.mockRejectedValue(rampError(422, 'email_not_allowed'))
      const { getByTestId, queryByTestId } = renderFlow('offramp', readyState(onboardingParty))
      toEmailStep(getByTestId)
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), 'ana@mailinator.com')
      fireEvent.press(getByTestId('bridgeramp-onboarding-consent'))
      fireEvent.press(getByTestId('bridgeramp-onboarding-submit'))
      await waitFor(() =>
        expect(getByTestId('bridgeramp-onboarding-email-refused')).toHaveTextContent(
          'bridgeramp.onboarding.emailNotAllowed'
        )
      )
      expect(queryByTestId('bridgeramp-onboarding-step-code')).toBeNull()
      expect(getByTestId('bridgeramp-onboarding-submit')).toBeDisabled()
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), 'ana@gmail.com')
      expect(queryByTestId('bridgeramp-onboarding-email-refused')).toBeNull()
      expect(getByTestId('bridgeramp-onboarding-submit')).toBeEnabled()
    })

    it('says when codes can be sent again after the daily limit', async () => {
      sendCode.mockRejectedValue(
        rampError(429, 'new_email_daily_limit', { retry_at: '2026-12-29T00:00:00.000Z' })
      )
      const { getByTestId } = renderFlow('offramp', readyState(onboardingParty))
      toEmailStep(getByTestId)
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), 'ana@example.com')
      fireEvent.press(getByTestId('bridgeramp-onboarding-consent'))
      fireEvent.press(getByTestId('bridgeramp-onboarding-submit'))
      await waitFor(() =>
        expect(getByTestId('bridgeramp-onboarding-send-error')).toHaveTextContent(
          /bridgeramp.onboarding.codeError.dailyLimit, \{"time":/
        )
      )
    })

    it('goes back to the email with Cambiar correo and sends a new code to the new one', async () => {
      const { getByTestId, store } = renderFlow('offramp', readyState(onboardingParty))
      toEmailStep(getByTestId)
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), 'ana@gmial.com')
      fireEvent.press(getByTestId('bridgeramp-onboarding-consent'))
      fireEvent.press(getByTestId('bridgeramp-onboarding-submit'))
      await waitFor(() => expect(getByTestId('bridgeramp-onboarding-step-code')).toBeTruthy())
      fireEvent.press(getByTestId('bridgeramp-onboarding-change-email'))
      expect(getByTestId('bridgeramp-onboarding-email')).toHaveProp('value', 'ana@gmial.com')
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), 'ana@gmail.com')
      fireEvent.press(getByTestId('bridgeramp-onboarding-submit'))
      await waitFor(() => expect(getByTestId('bridgeramp-onboarding-step-code')).toBeTruthy())
      expect(sendCode).toHaveBeenLastCalledWith('ana@gmail.com')
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-code'), '493027')
      await waitFor(() => expect(createdRequest(store)).toBeDefined())
      expect(confirmCode).toHaveBeenCalledWith('ana@gmail.com', '493027')
      expect(createdRequest(store)).toMatchObject({ email: 'ana@gmail.com' })
    })

    async function toCodeStep(getByTestId: (id: string) => any, email = 'ana@example.com') {
      toEmailStep(getByTestId)
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), email)
      fireEvent.press(getByTestId('bridgeramp-onboarding-consent'))
      fireEvent.press(getByTestId('bridgeramp-onboarding-submit'))
      await waitFor(() => expect(getByTestId('bridgeramp-onboarding-step-code')).toBeTruthy())
    }

    it('retries the account with Crear cuenta after a right code, without a new code', async () => {
      const { getByTestId, queryByTestId, store } = renderFlow(
        'offramp',
        readyState(onboardingParty)
      )
      await toCodeStep(getByTestId)
      expect(queryByTestId('bridgeramp-onboarding-create')).toBeNull()
      expect(getByTestId('bridgeramp-onboarding-code-spam')).toBeTruthy()
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-code'), '493027')
      await waitFor(() => expect(getByTestId('bridgeramp-onboarding-create')).toBeTruthy())
      expect(getByTestId('bridgeramp-onboarding-email-confirmed')).toHaveTextContent(
        'bridgeramp.onboarding.emailConfirmed'
      )
      expect(queryByTestId('bridgeramp-onboarding-code-spam')).toBeNull()
      // PIN cancelled or the create failed: the spent code is not asked again.
      expect(getByTestId('bridgeramp-onboarding-code')).toHaveProp('editable', false)
      expect(queryByTestId('bridgeramp-onboarding-resend')).toBeNull()
      fireEvent.press(getByTestId('bridgeramp-onboarding-create'))
      const creates = store.getActions().filter((a: any) => a.type === createBridgeRampParty.type)
      expect(creates).toHaveLength(2)
      expect(creates[1].payload.request).toMatchObject({ email: 'ana@example.com' })
      // Same body, so a create whose answer was lost goes out again with its
      // first key; a new key per tap so a stored refusal is not replayed.
      expect(creates[1].payload.request).toEqual(creates[0].payload.request)
      expect(creates[1].payload.idempotencyKey).not.toBe(creates[0].payload.idempotencyKey)
      expect(confirmCode).toHaveBeenCalledTimes(1)
      expect(sendCode).toHaveBeenCalledTimes(1)
    })

    it('hides Cambiar correo while the code is checked', async () => {
      let answer: () => void = () => undefined
      confirmCode.mockReturnValue(new Promise<void>((resolve) => (answer = resolve)))
      const { getByTestId, queryByTestId, store } = renderFlow(
        'offramp',
        readyState(onboardingParty)
      )
      await toCodeStep(getByTestId)
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-code'), '493027')
      expect(queryByTestId('bridgeramp-onboarding-change-email')).toBeNull()
      await act(async () => {
        answer()
      })
      expect(createdRequest(store)).toMatchObject({ email: 'ana@example.com' })
    })

    it('says the code could not be checked on a network failure, with normal boxes', async () => {
      confirmCode.mockRejectedValue(new Error('offline'))
      const { getByTestId } = renderFlow('offramp', readyState(onboardingParty))
      await toCodeStep(getByTestId)
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-code'), '493027')
      await waitFor(() =>
        expect(getByTestId('bridgeramp-onboarding-code-error')).toHaveTextContent(
          'bridgeramp.onboarding.codeError.notChecked'
        )
      )
      expect(getByTestId('bridgeramp-onboarding-code')).toHaveProp('editable', true)
    })

    it('opens resend at once after a code that could not be sent', async () => {
      const { getByTestId } = renderFlow('offramp', readyState(onboardingParty))
      await toCodeStep(getByTestId)
      expect(getByTestId('bridgeramp-onboarding-resend')).toBeDisabled()
      sendCode.mockRejectedValueOnce(rampError(502, 'email_not_sent'))
      // Resend is off for 60 s; once it fails it opens again at once.
      await act(async () => {
        jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-onboarding-resend')).toBeEnabled())
      fireEvent.press(getByTestId('bridgeramp-onboarding-resend'))
      await waitFor(() =>
        expect(getByTestId('bridgeramp-onboarding-code-error')).toHaveTextContent(
          'bridgeramp.onboarding.codeError.notSent'
        )
      )
      expect(getByTestId('bridgeramp-onboarding-resend')).toBeEnabled()
      jest.mocked(Date.now).mockRestore()
    })

    it('keeps a refused email only under the field', async () => {
      sendCode.mockRejectedValue(rampError(400, 'email_domain_not_allowed'))
      const { getByTestId, queryByTestId } = renderFlow('offramp', readyState(onboardingParty))
      toEmailStep(getByTestId)
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), 'ana@mailinator.com')
      fireEvent.press(getByTestId('bridgeramp-onboarding-consent'))
      fireEvent.press(getByTestId('bridgeramp-onboarding-submit'))
      await waitFor(() => expect(getByTestId('bridgeramp-onboarding-email-refused')).toBeTruthy())
      expect(queryByTestId('bridgeramp-onboarding-send-error')).toBeNull()
    })

    it('leaves the nationality out for a foreigner document and never offers TI', async () => {
      jest.mocked(isEmailVerified).mockReturnValue(true)
      const { getByTestId, queryByTestId, store } = renderFlow(
        'offramp',
        readyState(onboardingParty)
      )
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-first-names'), 'Maria')
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-last-names'), 'Rodriguez')
      fireEvent.press(getByTestId('bridgeramp-onboarding-next'))
      fireEvent.press(getByTestId('bridgeramp-onboarding-doctype'))
      expect(queryByTestId('bridgeramp-onboarding-doctype-option-TI')).toBeNull()
      fireEvent.press(getByTestId('bridgeramp-onboarding-doctype-option-PAS'))
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-document'), 'AB123456')
      fireEvent.press(getByTestId('bridgeramp-onboarding-next'))
      fireEvent.changeText(getByTestId('bridgeramp-onboarding-email'), 'maria@example.com')
      fireEvent.press(getByTestId('bridgeramp-onboarding-consent'))
      // An email already proven on this device spends no new code.
      fireEvent.press(getByTestId('bridgeramp-onboarding-submit'))
      await waitFor(() => expect(createdRequest(store)).toBeDefined())
      expect(sendCode).not.toHaveBeenCalled()
      expect(createdRequest(store)).toMatchObject({
        document_type: 'PAS',
        last_names: 'Rodriguez',
      })
      expect(createdRequest(store)).not.toHaveProperty('nationality')
    })

    it.each(['invalid_document', 'party_identity_not_proven'])(
      'sends the user back to the document step on %s',
      (errorCode) => {
        const { getByTestId } = renderFlow(
          'offramp',
          readyState({
            party: {
              ...onboardingParty.party,
              onboarding: {
                status: 'error',
                errorCode,
                errorRequestId: 'req_7',
              },
            },
          })
        )
        // The form starts on step 1; walk to the last step to see the refusal.
        fireEvent.changeText(getByTestId('bridgeramp-onboarding-first-names'), 'Ana')
        fireEvent.changeText(getByTestId('bridgeramp-onboarding-last-names'), 'Perez')
        fireEvent.press(getByTestId('bridgeramp-onboarding-next'))
        fireEvent.changeText(getByTestId('bridgeramp-onboarding-document'), '1017123456')
        fireEvent.press(getByTestId('bridgeramp-onboarding-next'))
        expect(getByTestId('bridgeramp-onboarding-error')).toHaveTextContent(
          `bridgeramp.onboarding.error.${errorCode}`
        )
        expect(getByTestId('bridgeramp-onboarding-error')).toHaveTextContent(/req_7/)
        fireEvent.press(
          getByTestId('bridgeramp-onboarding-error/bridgeramp.onboarding.fixDocument')
        )
        expect(getByTestId('bridgeramp-onboarding-step-document')).toBeTruthy()
        expect(getByTestId('bridgeramp-onboarding-document')).toHaveProp('value', '1017123456')
      }
    )

    it('shows the pending verification with the KYC link once the party exists', () => {
      const { getByTestId, queryByTestId, store } = renderFlow(
        'offramp',
        readyState({
          party: {
            status: 'loaded',
            value: {
              ...verifiedParty,
              status: { kyc: 'not_started', tos: 'pending', endorsements: [] },
              links: { kyc: 'https://verify.example/kyc/1', tos: 'https://verify.example/tos/1' },
            },
            needsOnboarding: false,
            errorCode: null,
            onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
          },
        })
      )
      expect(getByTestId('bridgeramp-party-pending')).toHaveTextContent(
        'bridgeramp.party.state.kyc_incomplete.title'
      )
      // No raw statuses in the copy.
      expect(getByTestId('bridgeramp-party-pending')).not.toHaveTextContent(/not_started/)
      // With the link on hand there is no "check again" next to it.
      expect(queryByTestId('bridgeramp-party-pending/bridgeramp.party.refresh')).toBeNull()
      fireEvent.press(getByTestId('bridgeramp-party-pending/bridgeramp.party.openKyc'))
      expect(store.getActions()).toEqual(
        expect.arrayContaining([openBridgeRampPartyLink({ link: 'kyc' })])
      )
      expect(store.getActions()).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ type: 'APP/OPEN_URL' })])
      )
      // The pending card stands alone: no currency tabs, level card or amount.
      expect(queryByTestId('bridgeramp-continue')).toBeNull()
      expect(queryByTestId('bridgeramp-source-copm')).toBeNull()
      expect(queryByTestId('client-level-card')).toBeNull()
      expect(getByTestId('ramp-step-badge')).toBeTruthy()
    })

    it('offers the terms link once KYC is approved and only the TOS is pending', () => {
      const { getByTestId, queryByTestId, store } = renderFlow(
        'offramp',
        readyState({
          party: {
            status: 'loaded',
            value: {
              ...verifiedParty,
              status: { kyc: 'approved', tos: 'pending', endorsements: [] },
              links: { kyc: 'https://verify.example/kyc/1', tos: 'https://verify.example/tos/1' },
            },
            needsOnboarding: false,
            errorCode: null,
            onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
          },
        })
      )
      expect(getByTestId('bridgeramp-party-pending')).toHaveTextContent(
        'bridgeramp.party.state.tos_pending.title'
      )
      expect(queryByTestId('bridgeramp-party-pending/bridgeramp.party.openKyc')).toBeNull()
      fireEvent.press(getByTestId('bridgeramp-party-pending/bridgeramp.party.openTos'))
      expect(store.getActions()).toEqual(
        expect.arrayContaining([openBridgeRampPartyLink({ link: 'tos' })])
      )
    })

    const BLOCKERS = {
      rejected: { status: { kyc: 'rejected', tos: 'accepted' }, restricted: false },
      suspended: { status: { kyc: 'suspended', tos: 'accepted' }, restricted: false },
      restricted: { status: { kyc: 'approved', tos: 'accepted' }, restricted: true },
      under_review: { status: { kyc: 'under_review', tos: 'pending' }, restricted: false },
    } as const

    function renderBlocked(blocker: keyof typeof BLOCKERS) {
      const { status, restricted } = BLOCKERS[blocker]
      return renderFlow(
        'offramp',
        readyState({
          party: {
            status: 'loaded',
            value: {
              ...verifiedParty,
              restricted,
              status: { ...status, endorsements: [] },
              links: { kyc: 'https://verify.example/kyc/1' },
            },
            needsOnboarding: false,
            errorCode: null,
            onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
          },
        })
      )
    }

    it.each(Object.keys(BLOCKERS) as (keyof typeof BLOCKERS)[])(
      'shows its own message for a %s party',
      (blocker) => {
        const { getByTestId, queryByTestId } = renderBlocked(blocker)
        expect(getByTestId('bridgeramp-party-pending')).toHaveTextContent(
          `bridgeramp.party.state.${blocker}.title`
        )
        expect(getByTestId('bridgeramp-party-pending')).toHaveTextContent(
          `bridgeramp.party.state.${blocker}.body`
        )
        expect(queryByTestId('bridgeramp-party-pending/bridgeramp.party.openKyc')).toBeNull()
      }
    )

    it('lets a party under review leave and check again later', () => {
      const { getByTestId } = renderBlocked('under_review')
      fireEvent.press(getByTestId('bridgeramp-party-pending/done'))
      expect(navigateHome).toHaveBeenCalled()
      expect(getByTestId('bridgeramp-party-pending/bridgeramp.party.refresh')).toBeTruthy()
    })

    it.each(['rejected', 'suspended', 'restricted'] as const)(
      'sends a %s party to support or home, with no check again',
      (blocker) => {
        const { getByTestId, queryByTestId } = renderBlocked(blocker)
        // Only support can lift it: no "check again" that would get the same answer.
        expect(queryByTestId('bridgeramp-party-pending/bridgeramp.party.refresh')).toBeNull()
        fireEvent.press(getByTestId('bridgeramp-party-pending/support'))
        expect(navigateToURI).toHaveBeenCalledWith('mailto:support@tucop.org')
        fireEvent.press(getByTestId('bridgeramp-party-pending/home'))
        expect(navigateHome).toHaveBeenCalled()
      }
    )

    it('offers to check again, never a dead end, when the terms have no link yet', () => {
      const { getByTestId, queryByTestId, store } = renderFlow(
        'offramp',
        readyState({
          party: {
            status: 'loaded',
            value: {
              ...verifiedParty,
              status: { kyc: 'approved', tos: 'pending', endorsements: [] },
              links: {},
            },
            needsOnboarding: false,
            errorCode: null,
            onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
          },
        })
      )
      expect(queryByTestId('bridgeramp-party-pending/bridgeramp.party.openTos')).toBeNull()
      const before = store.getActions().filter((a) => a.type === fetchBridgeRampParty.type).length
      fireEvent.press(getByTestId('bridgeramp-party-pending/bridgeramp.party.refresh'))
      expect(store.getActions().filter((a) => a.type === fetchBridgeRampParty.type)).toHaveLength(
        before + 1
      )
      fireEvent.press(getByTestId('bridgeramp-party-pending/notNow'))
      expect(navigateHome).toHaveBeenCalled()
    })

    it('re-checks the party when the app comes back to the foreground with verification pending', async () => {
      const listeners: Array<(status: string) => void> = []
      jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
        listeners.push(handler as (status: string) => void)
        return { remove: jest.fn() } as any
      })
      const { store } = renderFlow(
        'offramp',
        readyState({
          party: {
            status: 'loaded',
            value: {
              ...verifiedParty,
              status: { kyc: 'pending', tos: 'accepted', endorsements: [] },
            },
            needsOnboarding: false,
            errorCode: null,
            onboarding: { status: 'idle', errorCode: null, errorRequestId: null },
          },
        })
      )
      const before = store.getActions().filter((a) => a.type === fetchBridgeRampParty.type).length
      expect(listeners).toHaveLength(1)
      await act(async () => {
        listeners[0]('active')
      })
      const after = store.getActions().filter((a) => a.type === fetchBridgeRampParty.type).length
      expect(after).toBe(before + 1)
    })

    it('quotes the typed amount and starts the withdraw for the guaranteed USDC', async () => {
      mockQuote.mockResolvedValue(withdrawQuote)
      const { getByTestId, store } = renderFlow('offramp', readyState())
      expect(getByTestId('bridgeramp-destination-dst_1')).toHaveTextContent('****4567')

      await typeAmount(getByTestId, '800000')
      await waitFor(() => expect(getByTestId('bridgeramp-quote')).toBeTruthy())
      expect(mockQuote).toHaveBeenCalledWith('copmToUsdc', withdrawQuote.amountIn)
      expect(getByTestId('bridgeramp-quote')).toHaveTextContent(/247,34/)
      expect(getByTestId('bridgeramp-quote')).not.toHaveTextContent(/USDC/)
      expect(getByTestId('bridgeramp-continue')).toBeEnabled()

      fireEvent.press(getByTestId('bridgeramp-continue'))
      const start = store
        .getActions()
        .find((a) => a.type === startBridgeRampWithdraw.type) as ReturnType<
        typeof startBridgeRampWithdraw
      >
      expect(start.payload).toMatchObject({
        destinationId: 'dst_1',
        copmAmountIn: '800000000000000000000000',
        // 247.338318 less 50 bps, floored to 6 decimals
        usdcMinOut: '246.101626',
      })
      expect(start.payload.idempotencyKey).toEqual(expect.any(String))
    })

    it('blocks amounts whose dollars fall under the 50 dollar minimum', async () => {
      mockQuote.mockResolvedValue({
        ...withdrawQuote,
        amountIn: BigInt('100000000000000000000000'),
        amountOut: BigInt(30_917_000),
        amountInWhole: new BigNumber('100000'),
        amountOutWhole: new BigNumber('30.917'),
      })
      const { getByTestId } = renderFlow('offramp', readyState())
      await typeAmount(getByTestId, '100000')
      await waitFor(() => expect(getByTestId('bridgeramp-out-of-range')).toBeTruthy())
      // Bounds in dollars, with the pesos at the quoted rate.
      expect(getByTestId('bridgeramp-out-of-range')).toHaveTextContent(
        /bridgeramp.amountOutOfRangeUsd.*50,00.*2\.000,00.*161\.722.*6\.468\.880/
      )
      expect(getByTestId('bridgeramp-continue')).toBeDisabled()
    })

    it('blocks amounts whose dollars go over the 2,000 dollar maximum', async () => {
      mockQuote.mockResolvedValue({
        ...withdrawQuote,
        amountOut: BigInt(2_500_000_000),
        amountOutWhole: new BigNumber('2500'),
      })
      const { getByTestId } = renderFlow('offramp', readyState())
      await typeAmount(getByTestId, '800000')
      await waitFor(() => expect(getByTestId('bridgeramp-out-of-range')).toBeTruthy())
      expect(getByTestId('bridgeramp-continue')).toBeDisabled()
    })

    it('blocks amounts above the COPm balance', async () => {
      mockQuote.mockResolvedValue(withdrawQuote)
      const { getByTestId } = renderFlow('offramp', readyState())
      await typeAmount(getByTestId, '2000000')
      await waitFor(() => expect(getByTestId('bridgeramp-insufficient')).toBeTruthy())
      expect(getByTestId('bridgeramp-continue')).toBeDisabled()
    })
  })

  describe('withdraw: review step', () => {
    const reviewState = () =>
      readyState({
        withdraw: {
          status: 'review',
          copmAmountIn: '800000000000000000000000',
          quote: tucopQuote,
          withdrawal,
          estimatedCop: '778136',
          attemptId: 'attempt-1',
          swapTxHash: null,
          knownPayoutIds: [],
          payout: null,
          errorCode: null,
          errorRequestId: null,
        },
      })

    const possiblePrepare = () => ({
      type: 'possible' as const,
      transactions: [
        {
          from: USER,
          to: '0x1',
          data: '0x01',
          gas: BigInt(50_000),
          maxFeePerGas: BigInt(10),
          _baseFeePerGas: BigInt(5),
        },
        {
          from: USER,
          to: '0x2',
          data: '0x02',
          gas: BigInt(900_000),
          maxFeePerGas: BigInt(10),
          _baseFeePerGas: BigInt(5),
          _estimatedGasUse: BigInt(650_000),
        },
      ] as any[],
      feeCurrency: { ...mockTokenBalances[mockCeloTokenId], balance: new BigNumber(1) } as any,
    })

    it('re-quotes, prices the calls and signs with the deposit address as recipient', async () => {
      mockQuote.mockResolvedValue(withdrawQuote)
      mockPrepare.mockResolvedValue({
        type: 'possible',
        transactions: [
          {
            from: USER,
            to: '0x1',
            data: '0x01',
            gas: BigInt(50_000),
            maxFeePerGas: BigInt(10),
            _baseFeePerGas: BigInt(5),
          },
          {
            from: USER,
            to: '0x2',
            data: '0x02',
            gas: BigInt(900_000),
            maxFeePerGas: BigInt(10),
            _baseFeePerGas: BigInt(5),
            _estimatedGasUse: BigInt(650_000),
          },
        ],
        feeCurrency: { ...mockTokenBalances[mockCeloTokenId], balance: new BigNumber(1) } as any,
      })
      const { getByTestId, store } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-confirm')).toBeEnabled())

      // 246.101626 USDC guaranteed x 3210 COP/USDC, less 1.5 percent, floored
      expect(getByTestId('bridgeramp-review')).toHaveTextContent(/778\.136/)
      expect(getByTestId('bridgeramp-review')).toHaveTextContent(
        'rampWithdraw.review.receiveApprox'
      )
      // The Rampa Externa costs are one tap away, under "Ver detalle".
      fireEvent.press(getByTestId('bridgeramp-review-details/Toggle'))
      expect(getByTestId('LineItemRow/bridgeramp-review-costs')).toHaveTextContent(
        /rampCommon\.feePercent.*1,5/
      )
      expect(getByTestId('bridgeramp-review-rate')).toHaveTextContent(/3\.210/)
      const prepareArgs = mockPrepare.mock.calls[0][0]
      expect(prepareArgs.spendTokenAmount).toBe(withdrawQuote.amountIn)
      expect(prepareArgs.calls[1].to).toBe('0x4861840C2EfB2b98312B0aE34d86fD73E8f9B6f6')

      fireEvent.press(getByTestId('bridgeramp-confirm'))
      const exec = store
        .getActions()
        .find((a) => a.type === executeBridgeRampSwap.type) as ReturnType<
        typeof executeBridgeRampSwap
      >
      expect(exec.payload).toMatchObject({
        // Unique per attempt: the address id alone is reused by every
        // withdrawal to the same key.
        flowId: 'wdr_1:attempt-1',
        direction: 'copmToUsdc',
        amountIn: '800000000000000000000000',
        quotedAmountOut: '247338318',
        route: 'mento',
        // The swap pays the wallet; exactly the guaranteed USDC goes on.
        recipient: USER.toLowerCase(),
        transferUsdc: '246101626',
      })
      expect(exec.payload.serializablePreparedTransactions).toHaveLength(2)
    })

    it('signs the backend route first when it quotes, priced by the backend', async () => {
      mockBackend.mockImplementation(async () => backendPlan())
      const { getByTestId, queryByTestId, store } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-confirm')).toBeEnabled())
      expect(mockQuote).not.toHaveBeenCalled()
      expect(mockPrepare).not.toHaveBeenCalled()
      expect(getByTestId('bridgeramp-review-price-cost')).toHaveTextContent(
        /swapFlow\.review\.loss.*swapFlow\.review\.lossValue.*"percent":"1,2"/
      )
      // The loss is a percent only, never in money (user, 2026-12-27).
      fireEvent.press(getByTestId('bridgeramp-review-details/Toggle'))
      expect(queryByTestId('LineItemRow/bridgeramp-review-loss-amount')).toBeNull()
      // No provider name on screen.
      expect(getByTestId('bridgeramp-review')).not.toHaveTextContent(/squid|mento/i)

      fireEvent.press(getByTestId('bridgeramp-confirm'))
      const exec = store
        .getActions()
        .find((a) => a.type === executeBridgeRampSwap.type) as ReturnType<
        typeof executeBridgeRampSwap
      >
      expect(exec.payload).toMatchObject({
        route: 'backend',
        provider: 'squid',
        amountIn: '800000000000000000000000',
        recipient: USER.toLowerCase(),
        transferUsdc: '246860000',
      })
      expect(
        exec.payload.serializablePreparedTransactions.map((tx) => tx.to?.toLowerCase())
      ).toEqual([COPM_ADDRESS_CELO.toLowerCase(), SQUID_ROUTER_CELO.toLowerCase()])
    })

    it('signs nothing when the route fails and the on-chain market is closed', async () => {
      mockBackend.mockRejectedValue(new Error('backend unreachable'))
      mockQuote.mockRejectedValue(new MentoOracleUnavailableError())
      const { getByTestId, store } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-review-market-closed')).toBeTruthy())
      expect(getByTestId('bridgeramp-confirm')).toBeDisabled()
      fireEvent.press(getByTestId('bridgeramp-confirm'))
      expect(mockPrepare).not.toHaveBeenCalled()
      expect(store.getActions().some((a) => a.type === executeBridgeRampSwap.type)).toBe(false)
    })

    it('offers to finish a withdrawal that stopped between the swap and the transfer', async () => {
      mockPrepare.mockRejectedValue(new Error('insufficient balance'))
      const { getByTestId, store } = renderFlow(
        'offramp',
        readyState({
          ...reviewState(),
          withdraw: {
            ...reviewState().withdraw,
            swapTxHash: '0xswap',
            transferUsdc: '246101626',
            transferTxHash: null,
          },
        })
      )
      // The automatic check on open only waits; it never signs.
      expect(store.getActions()).toEqual(expect.arrayContaining([checkBridgeRampWithdrawSwap()]))
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      expect(getByTestId('bridgeramp-withdraw-finish')).toHaveTextContent(
        'bridgeramp.review.finishBody'
      )
      expect(getByTestId('bridgeramp-confirm')).toHaveTextContent('bridgeramp.review.finishCta')
      expect(getByTestId('bridgeramp-cancel')).toBeDisabled()
      fireEvent.press(getByTestId('bridgeramp-confirm'))
      expect(store.getActions()).toEqual(expect.arrayContaining([finishBridgeRampWithdraw()]))
      expect(store.getActions().some((a) => a.type === executeBridgeRampSwap.type)).toBe(false)
    })

    it('blocks signing once the value expired and refreshes it with the fresh guaranteed USDC', async () => {
      mockQuote.mockResolvedValue(withdrawQuote)
      mockPrepare.mockResolvedValue(possiblePrepare())
      const state: any = reviewState()
      state.withdraw.quote = {
        ...tucopQuote,
        created_at: '2020-01-01T00:00:00Z',
        expires_at: '2020-01-01T00:01:00Z',
      }
      const { getByTestId, queryByTestId, store } = renderFlow('offramp', state)
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-confirm')).toBeEnabled())
      expect(getByTestId('bridgeramp-review-countdown')).toBeTruthy()
      await act(async () => {
        jest.advanceTimersByTime(61_000)
      })
      expect(getByTestId('bridgeramp-review-expired')).toBeTruthy()
      expect(queryByTestId('bridgeramp-confirm')).toBeNull()
      fireEvent.press(getByTestId('bridgeramp-requote'))
      const refresh = store.getActions().find((a) => a.type === refreshBridgeRampWithdrawQuote.type)
      expect(refresh?.payload.usdcMinOut).toBe('246.101626')
      expect(store.getActions().map((a) => a.type)).not.toContain(executeBridgeRampSwap.type)
    })

    it('offers to check the status instead of confirming again when the receipt was unknown', async () => {
      mockQuote.mockResolvedValue(withdrawQuote)
      mockPrepare.mockResolvedValue(possiblePrepare())
      const { getByTestId, queryByTestId } = renderFlow(
        'offramp',
        readyState({
          ...reviewState(),
          swap: {
            ...bridgerampInitialState.swap,
            status: 'failed',
            flowId: 'wdr_1:attempt-1',
            errorCode: 'receipt_unknown',
          },
        })
      )
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      expect(getByTestId('bridgeramp-swap-unconfirmed')).toHaveTextContent(
        'bridgeramp.swapError.receipt_unknown'
      )
      expect(queryByTestId('bridgeramp-swap-failed')).toBeNull()
      expect(getByTestId('bridgeramp-confirm')).toHaveTextContent(
        'bridgeramp.review.checkStatusCta'
      )
    })

    it('checks the unconfirmed swap without a new quote and cannot be cancelled meanwhile', async () => {
      // The swap landed and the COPm left: pricing a new one fails.
      mockQuote.mockResolvedValue(withdrawQuote)
      mockPrepare.mockRejectedValue(new Error('insufficient balance'))
      const { getByTestId, queryByTestId, store } = renderFlow(
        'offramp',
        readyState({
          ...reviewState(),
          withdraw: { ...reviewState().withdraw, swapTxHash: '0xswap' },
          swap: {
            ...bridgerampInitialState.swap,
            status: 'failed',
            flowId: 'wdr_1:attempt-1',
            errorCode: 'receipt_unknown',
          },
        })
      )
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      // Pricing fails once the COPm left: still shown as in progress only.
      expect(getByTestId('bridgeramp-swap-unconfirmed')).toBeTruthy()
      expect(queryByTestId('bridgeramp-swap-failed')).toBeNull()
      expect(queryByTestId('bridgeramp-review-prepare-error')).toBeNull()
      expect(getByTestId('bridgeramp-confirm')).toBeEnabled()
      expect(getByTestId('bridgeramp-cancel')).toBeDisabled()
      fireEvent.press(getByTestId('bridgeramp-confirm'))
      expect(store.getActions()).toEqual(expect.arrayContaining([checkBridgeRampWithdrawSwap()]))
      expect(store.getActions().some((a) => a.type === executeBridgeRampSwap.type)).toBe(false)
    })

    it('checks a broadcast swap again after a restart', async () => {
      mockQuote.mockResolvedValue(withdrawQuote)
      mockPrepare.mockResolvedValue(possiblePrepare())
      const { getByTestId, store } = renderFlow(
        'offramp',
        readyState({
          ...reviewState(),
          // Rehydrated: the swap slice is fresh, only the withdraw knows the hash.
          withdraw: { ...reviewState().withdraw, swapTxHash: '0xswap' },
        })
      )
      expect(store.getActions()).toEqual(expect.arrayContaining([checkBridgeRampWithdrawSwap()]))
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      expect(getByTestId('bridgeramp-swap-unconfirmed')).toHaveTextContent(
        'bridgeramp.swapError.receipt_unknown'
      )
      expect(getByTestId('bridgeramp-confirm')).toHaveTextContent(
        'bridgeramp.review.checkStatusCta'
      )
      expect(getByTestId('bridgeramp-cancel')).toBeDisabled()
    })

    it('does not confirm while a refresh is pricing new calldata', async () => {
      mockQuote.mockImplementation(async () => ({
        ...withdrawQuote,
        quotedAt: Math.floor(Date.now() / 1000),
      }))
      mockPrepare
        .mockResolvedValueOnce(possiblePrepare())
        .mockImplementation(() => new Promise(() => undefined))
      const { getByTestId } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-confirm')).toBeEnabled())
      // The quote refreshes every minute; the new pricing never finishes here.
      await act(async () => {
        jest.advanceTimersByTime(60_000)
      })
      await waitFor(() => expect(mockPrepare).toHaveBeenCalledTimes(2))
      expect(getByTestId('bridgeramp-confirm')).toBeDisabled()
    })

    it('shows a retry when Mento cannot quote the review', async () => {
      mockQuote.mockRejectedValueOnce(new MentoOracleUnavailableError())
      const { getByTestId, queryByTestId } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-review-market-closed')).toBeTruthy())
      mockQuote.mockResolvedValue(withdrawQuote)
      mockPrepare.mockResolvedValue(possiblePrepare())
      fireEvent.press(getByTestId('bridgeramp-review-market-closed/bridgeramp.retry'))
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-confirm')).toBeEnabled())
      expect(mockQuote).toHaveBeenCalledTimes(2)
      // The on-chain market has no market reference: no cost is made up.
      expect(queryByTestId('bridgeramp-review-price-cost')).toBeNull()
    })

    it('says why the review price was refused and offers to start over', async () => {
      mockBackend.mockRejectedValue(
        new Error('{"code":"swap_unavailable","reason_detail":"loss_too_large"}')
      )
      mockQuote.mockResolvedValue(withdrawQuote)
      const { getByTestId, queryByTestId, store } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() =>
        expect(getByTestId('bridgeramp-review-price-refused')).toHaveTextContent(
          /swapFlow\.amount\.lossTooLarge/
        )
      )
      expect(queryByTestId('bridgeramp-review-market-closed')).toBeNull()
      expect(mockQuote).not.toHaveBeenCalled()
      expect(mockPrepare).not.toHaveBeenCalled()
      expect(getByTestId('bridgeramp-confirm')).toBeDisabled()
      fireEvent.press(getByTestId('bridgeramp-review-price-refused/bridgeramp.review.startOver'))
      expect(store.getActions()).toContainEqual(withdrawReset())
    })

    it('hides the receive row when the offer has no guaranteed amount', async () => {
      const offer = {
        totalBps: 720,
        percent: '7.2',
        side: 'sell' as const,
        amount: '57600',
        receive: null,
      }
      mockBackend.mockRejectedValue(new SwapLossNeedsAcceptanceError(offer, 'squid', 'cost 7.2%'))
      mockQuote.mockResolvedValue(withdrawQuote)
      const { getByTestId, queryByTestId } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('withdraw-loss-notice')).toBeTruthy())
      expect(getByTestId('bridgeramp-review-price-cost')).toBeTruthy()
      expect(queryByTestId('bridgeramp-review-receive')).toBeNull()
      expect(getByTestId('bridgeramp-confirm')).toBeDisabled()
    })

    it('lets the person accept a loss over 5% on the review and signs only that quote', async () => {
      const offer = {
        totalBps: 720,
        percent: '7.2',
        side: 'sell' as const,
        amount: '57600',
        receive: '230',
      }
      mockBackend.mockImplementation(async (args) => {
        if (args.acceptedLossBps === undefined) {
          throw new SwapLossNeedsAcceptanceError(offer, 'squid', 'cost 7.2%')
        }
        return {
          ...backendPlan(),
          priceCost: {
            percent: '7.1',
            limitPercent: '6.6',
            measured: true,
            side: 'sell',
            amount: '56800',
          },
        }
      })
      mockQuote.mockResolvedValue(withdrawQuote)
      const { getByTestId, queryByTestId } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('withdraw-loss-notice')).toBeTruthy())
      // Before deciding, the person sees what they withdraw, what it costs and about what arrives.
      expect(getByTestId('bridgeramp-review-price-cost')).toHaveTextContent(
        /swapFlow\.review\.lossValue.*"percent":"7,2"/
      )
      expect(getByTestId('bridgeramp-review-receive')).not.toHaveTextContent(/COP\$0$/)
      expect(getByTestId('bridgeramp-review-rows')).toHaveTextContent(/rampWithdraw\.youWithdraw/)
      // The generic refusal and the on-chain market are not shown or asked.
      expect(queryByTestId('bridgeramp-review-price-refused')).toBeNull()
      expect(mockQuote).not.toHaveBeenCalled()
      expect(getByTestId('bridgeramp-confirm')).toBeDisabled()

      fireEvent.press(getByTestId('withdraw-loss/Accept'))
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-confirm')).toBeEnabled())
      expect(mockBackend).toHaveBeenLastCalledWith(
        expect.objectContaining({ acceptedLossBps: 720 })
      )
      expect(getByTestId('withdraw-loss/Check').props.accessibilityState).toEqual({
        checked: true,
      })
      expect(queryByTestId('withdraw-loss-notice')).toBeNull()
    })

    it('drops the ticked box when the accepted quote is back at 5% or less', async () => {
      const offer = {
        totalBps: 720,
        percent: '7.2',
        side: 'sell' as const,
        amount: '57600',
        receive: '230',
      }
      mockBackend.mockImplementation(async (args) => {
        if (args.acceptedLossBps === undefined) {
          throw new SwapLossNeedsAcceptanceError(offer, 'squid')
        }
        return backendPlan()
      })
      const { getByTestId, queryByTestId } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('withdraw-loss-notice')).toBeTruthy())
      fireEvent.press(getByTestId('withdraw-loss/Accept'))
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-confirm')).toBeEnabled())
      expect(queryByTestId('withdraw-loss/Check')).toBeNull()
    })

    it('asks again on the review when nothing was accepted in this session', async () => {
      const offer = {
        totalBps: 720,
        percent: '7.2',
        side: 'sell' as const,
        amount: '57600',
        receive: '230',
      }
      mockBackend.mockRejectedValue(new SwapLossNeedsAcceptanceError(offer, 'squid'))
      const { getByTestId } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('withdraw-loss-notice')).toBeTruthy())
      expect(mockBackend).toHaveBeenCalledWith(
        expect.objectContaining({ acceptedLossBps: undefined })
      )
      expect(getByTestId('withdraw-loss/Check').props.accessibilityState).toEqual({
        checked: false,
      })
      expect(getByTestId('bridgeramp-confirm')).toBeDisabled()
    })

    it('shows a retry when pricing the transaction fails', async () => {
      mockQuote.mockResolvedValue(withdrawQuote)
      mockPrepare.mockRejectedValueOnce(new Error('estimateGas failed'))
      const { getByTestId } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-review-prepare-error')).toBeTruthy())
      mockPrepare.mockResolvedValue(possiblePrepare())
      fireEvent.press(getByTestId('bridgeramp-review-prepare-error/bridgeramp.retry'))
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-confirm')).toBeEnabled())
    })

    it('refuses to sign when the fresh quote falls under the payout floor', async () => {
      mockQuote.mockResolvedValue({
        ...withdrawQuote,
        amountOut: BigInt(1_000_000),
        amountOutWhole: new BigNumber('1'),
      })
      const { getByTestId } = renderFlow('offramp', reviewState())
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      await waitFor(() => expect(getByTestId('bridgeramp-rate-moved')).toBeTruthy())
      expect(getByTestId('bridgeramp-rate-moved')).toHaveTextContent(/"min":"COP\$4\.000"/)
      expect(mockPrepare).not.toHaveBeenCalled()
      expect(getByTestId('bridgeramp-confirm')).toBeDisabled()
    })

    it('refuses a deposit that is not USDC on Celo', async () => {
      mockQuote.mockResolvedValue(withdrawQuote)
      const { getByTestId } = renderFlow(
        'offramp',
        readyState({
          withdraw: {
            status: 'review',
            copmAmountIn: '800000000000000000000000',
            quote: tucopQuote,
            withdrawal: {
              ...withdrawal,
              deposit: { ...withdrawal.deposit, token_contract: USER as `0x${string}` },
            },
            estimatedCop: '778136',
            knownPayoutIds: [],
            payout: null,
            errorCode: null,
            errorRequestId: null,
          },
        })
      )
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      expect(getByTestId('bridgeramp-bad-deposit')).toBeTruthy()
      await waitFor(() => expect(getByTestId('bridgeramp-confirm')).toBeDisabled())
      expect(mockPrepare).not.toHaveBeenCalled()
    })
  })

  describe('withdraw: progress step', () => {
    const payoutProcessed = {
      id: 'drn_1',
      status: 'completed',
      amount: { amount: '246.20', asset: 'USDC' },
      destination_amount: { amount: '790000.00', asset: 'COP' },
      created_at: '',
      updated_at: '',
    }
    const progressState = (overrides: Record<string, unknown> = {}) =>
      readyState({
        withdraw: {
          status: 'completed',
          copmAmountIn: '800000000000000000000000',
          quote: tucopQuote,
          withdrawal,
          estimatedCop: '778136',
          attemptId: 'attempt-1',
          swapTxHash: null,
          knownPayoutIds: [],
          payout: payoutProcessed,
          errorCode: null,
          errorRequestId: null,
          ...overrides,
        },
      })

    it('shows the payout result with the full swap hash and the payout id', () => {
      const { getByTestId } = renderFlow('offramp', {
        ...progressState(),
        swap: {
          ...bridgerampInitialState.swap,
          status: 'confirmed',
          swapTxHash: '0x4f6b7608c83f8de10f4fabbb4c4708efa55fdf73f599de6c4d8f9d995710d16a',
        },
      })
      expect(getByTestId('bridgeramp-terminal')).toHaveTextContent('rampWithdraw.done.title')
      expect(getByTestId('bridgeramp-terminal')).toHaveTextContent('800.000')
      expect(getByTestId('bridgeramp-progress-completed')).toHaveTextContent('790.000')
      fireEvent.press(getByTestId('bridgeramp-swap-hash-toggle'))
      expect(getByTestId('bridgeramp-swap-hash')).toHaveTextContent(
        '0x4f6b7608c83f8de10f4fabbb4c4708efa55fdf73f599de6c4d8f9d995710d16a'
      )
      expect(getByTestId('bridgeramp-operation-id')).toHaveTextContent('drn_1')
      expect(getByTestId('bridgeramp-progress-completed')).not.toHaveTextContent('wdr_1')
      expect(getByTestId('bridgeramp-done')).toBeTruthy()
    })

    it('quotes the settlement window TuCOPRamp reported for the address', () => {
      const { getByTestId } = renderFlow(
        'offramp',
        progressState({
          status: 'awaiting_payout',
          payout: null,
          withdrawal: { ...withdrawal, settlement_time: { min_minutes: 15, max_minutes: 30 } },
        })
      )
      expect(getByTestId('bridgeramp-status-heading')).toHaveTextContent(
        'rampWithdraw.progress.title'
      )
      expect(getByTestId('bridgeramp-status-body')).toHaveTextContent(
        'rampWithdraw.progress.bodyPesosToDollars'
      )
      expect(getByTestId('bridgeramp-timeline')).toHaveTextContent('rampWithdraw.review.window')
      expect(getByTestId('bridgeramp-timeline')).toHaveTextContent('15')
      expect(getByTestId('bridgeramp-timeline')).toHaveTextContent('30')
      expect(getByTestId('bridgeramp-timeline/0/done')).toHaveTextContent('800.000')
      expect(getByTestId('bridgeramp-timeline/1/current')).toBeTruthy()
      expect(getByTestId('bridgeramp-timeline/3/pending')).toHaveTextContent('778.136')
    })

    it('moves the timeline to paying once the dollars reached TuCOP', () => {
      const { getByTestId } = renderFlow(
        'offramp',
        progressState({
          status: 'awaiting_payout',
          payout: { ...payoutProcessed, status: 'processing', destination_amount: null },
        })
      )
      expect(getByTestId('bridgeramp-timeline/1/done')).toBeTruthy()
      expect(getByTestId('bridgeramp-timeline/2/current')).toBeTruthy()
    })

    it('falls back to the vaguer line when the address carries no window', () => {
      const { getByTestId } = renderFlow(
        'offramp',
        progressState({ status: 'awaiting_payout', payout: null })
      )
      expect(getByTestId('bridgeramp-timeline')).not.toHaveTextContent('rampWithdraw.review.window')
    })

    it('polls again when the user taps refresh', () => {
      const { getByTestId, store } = renderFlow(
        'offramp',
        progressState({ status: 'awaiting_payout', payout: null })
      )
      store.clearActions()
      fireEvent.press(getByTestId('bridgeramp-progress-refresh'))
      expect(store.getActions()).toEqual([pollBridgeRampWithdrawal({ withdrawalId: 'wdr_1' })])
    })

    it('restarts polling and shows the stored swap hash after a restart', () => {
      const hash = '0x9a1b7608c83f8de10f4fabbb4c4708efa55fdf73f599de6c4d8f9d995710d16a'
      const { getByTestId, store } = renderFlow(
        'offramp',
        // The swap slice resets on a cold start; the hash lives with the withdrawal.
        progressState({ status: 'awaiting_payout', payout: null, swapTxHash: hash })
      )
      expect(store.getActions()).toEqual(
        expect.arrayContaining([pollBridgeRampWithdrawal({ withdrawalId: 'wdr_1' })])
      )
      fireEvent.press(getByTestId('bridgeramp-swap-hash-toggle'))
      expect(getByTestId('bridgeramp-swap-hash')).toHaveTextContent(hash)
    })

    it.each(['awaiting_payout', 'completed', 'failed'] as const)(
      'treats %s as money moved, so back leaves the flow',
      (status) => {
        renderFlow('offramp', progressState({ status, payout: null }))
        const calls = jest.mocked(useMoneyFlowLeaving).mock.calls
        expect(calls[calls.length - 1][0]).toEqual({ sending: false, moved: true })
      }
    )

    it('says the dollars went back to the wallet when Bridge refunded the payout', () => {
      const { getByTestId } = renderFlow(
        'offramp',
        progressState({
          status: 'failed',
          errorCode: 'payout_refunded',
          payout: { ...payoutProcessed, status: 'refunded' },
        })
      )
      expect(getByTestId('bridgeramp-terminal')).toHaveTextContent('rampWithdraw.failed.title')
      expect(getByTestId('bridgeramp-terminal')).toHaveTextContent(
        'rampWithdraw.failed.bodyDollars'
      )
      expect(getByTestId('bridgeramp-terminal')).toHaveTextContent('246,20')
    })

    it('offers a new withdrawal and help after a failed payout', () => {
      const { getByTestId, store } = renderFlow(
        'offramp',
        progressState({
          status: 'failed',
          errorCode: 'payout_refunded',
          payout: { ...payoutProcessed, status: 'refunded' },
        })
      )
      fireEvent.press(getByTestId('bridgeramp-help'))
      expect(navigate).toHaveBeenCalledWith(Screens.SupportContact, {
        prefilledText: expect.stringContaining('drn_1'),
      })
      store.clearActions()
      fireEvent.press(getByTestId('bridgeramp-retry'))
      expect(store.getActions()).toEqual([withdrawReset()])
      // Opened from the home card, with no draft: the new withdrawal starts at Retirar.
      expect(replace).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'offramp' })
    })

    it('opens Movimientos from a finished withdrawal', () => {
      const { getByTestId } = renderFlow('offramp', progressState())
      fireEvent.press(getByTestId('bridgeramp-view-activity'))
      expect(navigate).toHaveBeenCalledWith(Screens.TabActivity)
    })

    it('drops the amount when the payout carries none and no key is known', () => {
      const { getByTestId } = renderFlow(
        'offramp',
        progressState({
          estimatedCop: null,
          payout: { ...payoutProcessed, destination_amount: null },
        })
      )
      expect(getByTestId('bridgeramp-terminal')).not.toHaveTextContent(/\$0(?![\d,.])/)
      expect(getByTestId('bridgeramp-terminal')).not.toHaveTextContent(
        'bridgeramp.progress.completedBody'
      )
    })

    it('keeps the support copy and only offers help or leaving when the payout failed without a refund', () => {
      const { getByTestId, queryByTestId, store } = renderFlow(
        'offramp',
        progressState({
          status: 'failed',
          errorCode: 'payout_failed',
          payout: { ...payoutProcessed, status: 'failed' },
        })
      )
      expect(getByTestId('bridgeramp-terminal')).toHaveTextContent('bridgeramp.payoutError.generic')
      expect(getByTestId('bridgeramp-terminal')).not.toHaveTextContent(
        'rampWithdraw.failed.bodyDollars'
      )
      expect(queryByTestId('bridgeramp-retry')).toBeNull()
      fireEvent.press(getByTestId('bridgeramp-help'))
      expect(navigate).toHaveBeenCalledWith(Screens.SupportContact, {
        prefilledText: expect.stringContaining('drn_1'),
      })
      store.clearActions()
      fireEvent.press(getByTestId('bridgeramp-failed-done'))
      expect(store.getActions()).toEqual(expect.arrayContaining([withdrawReset()]))
      expect(navigateHome).toHaveBeenCalled()
    })

    it('resets the withdrawal when the user is done or leaves the result', () => {
      const { getByTestId, store, unmount } = renderFlow('offramp', progressState())
      fireEvent.press(getByTestId('bridgeramp-done'))
      expect(store.getActions()).toEqual(expect.arrayContaining([withdrawReset()]))
      store.clearActions()
      unmount()
      expect(store.getActions()).toEqual([withdrawReset()])
    })
  })

  describe('availability', () => {
    it('says the check failed instead of "outside banking hours" when the oracle is unreachable', async () => {
      mockOracle.mockRejectedValue(new Error('offline'))
      mockBackend.mockRejectedValue(new Error('backend unreachable'))
      mockQuote.mockRejectedValue(new Error('rpc down'))
      const { getByTestId } = renderFlow('offramp', readyState())
      await typeAmount(getByTestId, '800000')
      // After the availability check's one quiet retry.
      await waitFor(
        () =>
          expect(getByTestId('bridgeramp-oracle-stale')).toHaveTextContent(
            'rampProviders.bridgeramp.unreachable'
          ),
        { timeout: BRIDGE_RAMP_QUIET_RETRY_MS + 3000 }
      )
    })

    it('says nothing about market hours when the primary route prices the pesos', async () => {
      mockOracle.mockResolvedValue({ ...freshOracle, fresh: false })
      mockBackend.mockImplementation(async () => backendPlan())
      const { getByTestId, queryByTestId } = renderFlow('offramp', readyState())
      await typeAmount(getByTestId, '800000')
      await waitFor(() => expect(getByTestId('bridgeramp-quote')).toBeTruthy())
      expect(queryByTestId('bridgeramp-oracle-stale')).toBeNull()
    })

    it('shows the service name on the top-up entry', () => {
      const { getByText } = renderFlow('onramp')
      expect(getByText('rampProviders.bridgeramp.name')).toBeTruthy()
    })
  })
})
