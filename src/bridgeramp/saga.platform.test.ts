import { combineReducers } from '@reduxjs/toolkit'
import { runSaga, stdChannel } from 'redux-saga'
import { call as rawCall } from 'redux-saga/effects'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { dynamic, throwError } from 'redux-saga-test-plan/providers'
import * as api from 'src/bridgeramp/api'
import { MentoOracleUnavailableError, MentoQuote, quoteMentoSwap } from 'src/bridgeramp/mentoRouter'
import { prepareBridgeRampCalls } from 'src/bridgeramp/prepare'
import { openWalletPartySession, revokePartySession } from 'src/bridgeramp/platformClient'
import { confirmEmailCode, forgetVerifiedEmails } from 'src/bridgeramp/party/emailCheck'
import {
  DEPOSIT_WINDOW_MS,
  SETTLE_GUARD_MS,
  checkBridgeRampDeposit,
  depositQueueSaga,
  depositWorkerSaga,
  checkDepositSaga,
  keepDepositInUsdcSaga,
  keepBridgeRampDepositInUsdc,
  fetchUsdcAllowanceOnChain,
  fetchUsdcBalanceOnChain,
  retryBridgeRampDepositConversion,
  convertBridgeDeposit,
  convertBridgeDepositSaga,
  retryDepositConversionSaga,
  startDepositSaga,
  createBridgeRampParty,
  createPartySaga,
  ensurePartySession,
  fetchPartySaga,
  openBridgeRampPartyLink,
  openPartyLinkSaga,
  onSwapConfirmedSaga,
  pollBridgeRampWithdrawal,
  pollWithdrawalSaga,
  withdrawalPollMaxAttempts,
  registerBridgeRampDestination,
  registerDestinationSaga,
  refreshBridgeRampWithdrawQuote,
  refreshWithdrawQuoteSaga,
  startBridgeRampWithdraw,
  startWithdrawSaga,
} from 'src/bridgeramp/saga'
import { revokeBridgeRampSessionSaga } from 'src/bridgeramp/revokeSession'
import reducer, {
  depositConverting,
  destinationRegisterFailed,
  destinationRegistering,
  destinationUpdated,
  initialState,
  onboardingFailed,
  onboardingSubmitting,
  partyLoaded,
  partyNeedsOnboarding,
  sessionCleared,
  sessionOpened,
  swapFailed,
  withdrawAwaitingPayout,
  withdrawCreating,
  withdrawFailed,
  withdrawPollTimedOut,
  withdrawReady,
  withdrawPayoutUpdated,
  withdrawQuoteRefreshed,
  withdrawQuoteRefreshFailed,
} from 'src/bridgeramp/slice'
import { TucopRampError } from 'src/tucopramp/types'
import { openUrl } from 'src/app/actions'
import { sentTransactionLogReducer } from 'src/viem/sentTransactionLog'
import { getKeychainAccounts } from 'src/web3/contracts'
import { walletAddressSelector } from 'src/web3/selectors'
import { findRecordByIndexSelector } from 'src/viem/sentTransactionLog'
import { unlockWallet } from 'src/tucopramp/unlock'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import networkConfig from 'src/web3/networkConfig'
import { mockCeloTokenBalance, mockCusdTokenBalance } from 'test/values'
import BigNumber from 'bignumber.js'
import {
  executeBridgeRampSwapSaga,
  executeBridgeRampSwap,
  withdrawQuoteCop,
} from 'src/bridgeramp/saga'
import Logger from 'src/utils/Logger'

jest.mock('src/swap/referencePrices', () => ({
  swapReferencePricesSelector: () => ({ goldPriceUsd: null, goldPriceFetchedAt: null }),
}))
jest.mock('src/utils/Logger')
jest.mock('src/sentry/captureBusinessError', () => ({ captureBusinessError: jest.fn() }))
jest.mock('src/bridgeramp/api')
jest.mock('src/bridgeramp/platformClient')
jest.mock('src/bridgeramp/mentoRouter', () => ({
  ...jest.requireActual('src/bridgeramp/mentoRouter'),
  quoteMentoSwap: jest.fn(),
}))
jest.mock('src/bridgeramp/prepare', () => ({
  ...jest.requireActual('src/bridgeramp/prepare'),
  prepareBridgeRampCalls: jest.fn(),
}))
jest.mock('src/web3/contracts', () => ({ getKeychainAccounts: jest.fn() }))
// No backend in these tests unless one says so: the deposit falls back to Mento.
jest.mock('src/swap/useSwapQuote', () => ({
  ...jest.requireActual('src/swap/useSwapQuote'),
  fetchSwapQuoteForExecution: jest.fn(() => Promise.reject(new Error('no backend in tests'))),
}))

const mockedApi = api as jest.Mocked<typeof api>
const mockedOpenSession = openWalletPartySession as jest.MockedFunction<
  typeof openWalletPartySession
>

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'
const LIQUIDATION = '0xe2d21f9bd38d4555c340395d31af39ee3b11a995'
const NOW = 1_791_600_000

const freshSession = { token: 'tps_live', expiresAt: NOW + 3000, partyId: 'pty_1' }
const party: api.Party = {
  id: 'pty_1',
  type: 'individual',
  status: { kyc: 'approved', tos: 'accepted', endorsements: [{ name: 'cop', status: 'approved' }] },
  restricted: false,
  created_at: '',
  updated_at: '',
}
const pendingDestination: api.Destination = {
  id: 'dst_1',
  ownership: 'first_party',
  rail: 'bre_b',
  status: 'pending',
  key_masked: '****4567',
  owner_name: null,
  holder: null,
  rejection_reason: null,
  verified_at: null,
  confirmed_at: null,
  created_at: '',
  updated_at: '',
}
const quote = {
  id: 'qte_1',
  product: 'withdraw',
  rate: { value: '3800.5', base: 'USDC', quote: 'COP', source: 'bridge', observed_at: '' },
} as api.WithdrawQuote
const oldPayout: api.WithdrawalPayout = {
  id: 'drn_old',
  status: 'completed',
  amount: { amount: '10.000000', asset: 'USDC' },
  destination_amount: { amount: '37000.00', asset: 'COP' },
  created_at: '',
  updated_at: '',
}
const withdrawal = {
  id: 'wd_1',
  product: 'withdraw',
  status: 'active',
  destination_id: 'dst_1',
  deposit: {
    address: LIQUIDATION,
    chain: 'eip155:42220',
    asset: 'USDC',
    token_contract: '0xcebA9300f2b948710d2653dD7B07f33A8B32118C',
    minimum_destination_amount: { amount: '4000.00', asset: 'COP' },
  },
  fee_bps: 150,
  return_address: USER,
  payouts: [oldPayout],
  created_at: '',
} as unknown as api.Withdrawal
function payout(id: string, status: string): api.WithdrawalPayout {
  return { ...oldPayout, id, status, destination_amount: { amount: '925000.00', asset: 'COP' } }
}

function rampError(code: string, httpStatus = 400) {
  return new TucopRampError({ httpStatus, code, message: code, envelope: { code } })
}

const rootReducer = combineReducers({
  bridgeramp: reducer,
  sentTransactionLog: sentTransactionLogReducer,
})
type SliceState = typeof initialState

function root(state: SliceState) {
  return { bridgeramp: state, sentTransactionLog: { byFlow: {} } }
}

function withSession(state = initialState) {
  return { ...state, session: freshSession }
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000)
  mockedOpenSession.mockResolvedValue({
    token: 'tps_new',
    method: 'wallet',
    expires_at: new Date((NOW + 3600) * 1000).toISOString(),
    party_id: null,
  })
})

describe('ensurePartySession', () => {
  it('reuses a session with time left', async () => {
    const { returnValue } = await expectSaga(ensurePartySession)
      .withReducer(rootReducer, root(withSession()))
      .run()
    expect(returnValue).toBe('tps_live')
    expect(mockedOpenSession).not.toHaveBeenCalled()
  })

  it('opens a new session when the old one is about to expire', async () => {
    const { returnValue } = await expectSaga(ensurePartySession)
      .withReducer(
        rootReducer,
        root({ ...initialState, session: { ...freshSession, expiresAt: NOW + 30 } })
      )
      .provide([
        [matchers.select(walletAddressSelector), USER],
        [matchers.call.fn(getKeychainAccounts), {}],
      ])
      .put(sessionOpened({ token: 'tps_new', expiresAt: NOW + 3600, partyId: null }))
      .run()
    expect(returnValue).toBe('tps_new')
    expect(mockedOpenSession).toHaveBeenCalledWith(USER, {})
  })

  it('throws without a wallet', async () => {
    await expect(
      expectSaga(ensurePartySession)
        .withReducer(rootReducer, root(initialState))
        .provide([[matchers.select(walletAddressSelector), null]])
        .run()
    ).rejects.toThrow('no_wallet')
  })
})

describe('revokeBridgeRampSessionSaga', () => {
  it('drops the session and revokes it on TuCOPRamp', async () => {
    const { storeState } = await expectSaga(revokeBridgeRampSessionSaga)
      .withReducer(rootReducer, root(withSession()))
      .provide([[matchers.call.fn(revokePartySession), undefined]])
      .call(revokePartySession, freshSession.token)
      .run()
    expect(storeState.bridgeramp.session).toBeNull()
  })

  it('does not fail when the revoke call fails', async () => {
    const { storeState } = await expectSaga(revokeBridgeRampSessionSaga)
      .withReducer(rootReducer, root(withSession()))
      .provide([[matchers.call.fn(revokePartySession), throwError(new Error('offline'))]])
      .run()
    expect(storeState.bridgeramp.session).toBeNull()
  })

  it('does nothing without a session', async () => {
    await expectSaga(revokeBridgeRampSessionSaga)
      .withReducer(rootReducer, root(initialState))
      .not.call.fn(revokePartySession)
      .run()
  })
})

describe('openPartyLinkSaga', () => {
  it('reads the party again and opens the link it has now', async () => {
    mockedApi.getParty.mockResolvedValue({
      ...party,
      links: { kyc: 'https://verify.example/kyc/fresh' },
    })
    await expectSaga(openPartyLinkSaga, openBridgeRampPartyLink({ link: 'kyc' }))
      .withReducer(rootReducer, root(withSession()))
      .put(openUrl('https://verify.example/kyc/fresh', true))
      .run()
    expect(mockedApi.getParty).toHaveBeenCalledTimes(1)
  })

  it('opens nothing and leaves the retry when the read fails', async () => {
    mockedApi.getParty.mockRejectedValue(rampError('internal_error', 500))
    const { storeState } = await expectSaga(
      openPartyLinkSaga,
      openBridgeRampPartyLink({ link: 'kyc' })
    )
      .withReducer(rootReducer, root(withSession()))
      .not.put.like({ action: { type: openUrl('', true).type } })
      .run()
    expect(storeState.bridgeramp.party.status).toBe('error')
  })
})

describe('fetchPartySaga', () => {
  it('loads the party', async () => {
    mockedApi.getParty.mockResolvedValue(party)
    await expectSaga(fetchPartySaga)
      .withReducer(rootReducer, root(withSession()))
      .put(partyLoaded(party))
      .run()
    expect(mockedApi.getParty).toHaveBeenCalledWith('tps_live')
  })

  it('maps party_required to onboarding', async () => {
    mockedApi.getParty.mockRejectedValue(rampError('party_required', 403))
    await expectSaga(fetchPartySaga)
      .withReducer(rootReducer, root(withSession()))
      .put(partyNeedsOnboarding())
      .run()
  })

  it('reopens the session once on party_session_invalid and retries', async () => {
    mockedApi.getParty
      .mockRejectedValueOnce(rampError('party_session_invalid', 401))
      .mockResolvedValueOnce(party)
    await expectSaga(fetchPartySaga)
      .withReducer(rootReducer, root(withSession()))
      .provide([
        [matchers.select(walletAddressSelector), USER],
        [matchers.call.fn(getKeychainAccounts), {}],
      ])
      .put(sessionCleared())
      .put(sessionOpened({ token: 'tps_new', expiresAt: NOW + 3600, partyId: null }))
      .put(partyLoaded(party))
      .run()
    expect(mockedApi.getParty).toHaveBeenNthCalledWith(1, 'tps_live')
    expect(mockedApi.getParty).toHaveBeenNthCalledWith(2, 'tps_new')
  })
})

describe('createPartySaga', () => {
  const request: api.CreatePartyRequest = {
    type: 'individual',
    first_names: 'Ana Maria',
    last_names: 'Perez Gomez',
    nationality: 'COL',
    document_type: 'CC',
    document_number: '1017123456',
    email: 'ana@example.com',
    consent: { version: '2026-10-10', accepted_at: '2026-10-10T18:00:00Z' },
    redirect_url: 'https://tucop.xyz/ramp/verificacion-lista',
  }

  beforeEach(async () => {
    mockedApi.verifyEmailCode.mockResolvedValue({
      token: 'tps_email',
      method: 'email_otp',
      expires_at: '2026-12-28T17:00:00Z',
      party_id: null,
    } as any)
    jest.mocked(revokePartySession).mockResolvedValue(undefined as any)
    await confirmEmailCode(' Ana@Example.com', '493027')
  })

  afterEach(() => {
    forgetVerifiedEmails()
  })

  it('never creates a party with an email that was not proven with a code', async () => {
    forgetVerifiedEmails()
    await expectSaga(createPartySaga, createBridgeRampParty({ request, idempotencyKey: 'idem' }))
      .withReducer(rootReducer, root(withSession()))
      .put(onboardingFailed({ code: 'email_not_verified_here' }))
      .not.put(onboardingSubmitting())
      .run()
    expect(mockedApi.createParty).not.toHaveBeenCalled()
  })

  it('creates the party and stores it with its verification links', async () => {
    const created = { ...party, links: { kyc: 'https://verify/kyc', tos: 'https://verify/tos' } }
    mockedApi.createParty.mockResolvedValue({ party: created })
    await expectSaga(createPartySaga, createBridgeRampParty({ request, idempotencyKey: 'idem' }))
      .withReducer(rootReducer, root(withSession()))
      .put(onboardingSubmitting())
      .put(partyLoaded(created))
      .run()
    expect(mockedApi.createParty).toHaveBeenCalledWith('tps_live', request, 'idem')
  })

  it('keeps the form with the server code when refused', async () => {
    mockedApi.createParty.mockRejectedValue(rampError('email_required', 422))
    const { storeState } = await expectSaga(
      createPartySaga,
      createBridgeRampParty({ request, idempotencyKey: 'idem' })
    )
      .withReducer(
        rootReducer,
        root({
          ...withSession(),
          party: { ...initialState.party, needsOnboarding: true, status: 'loaded' },
        })
      )
      .put(onboardingFailed({ code: 'email_required', requestId: undefined }))
      .run()
    expect(storeState.bridgeramp.party.needsOnboarding).toBe(true)
    expect(storeState.bridgeramp.party.value).toBeNull()
  })

  it('keeps the request id so support can trace a refused identity proof', async () => {
    mockedApi.createParty.mockRejectedValue(
      new TucopRampError({
        httpStatus: 403,
        code: 'party_identity_not_proven',
        message: 'party_identity_not_proven',
        request_id: 'req_123',
        envelope: { code: 'party_identity_not_proven' },
      } as any)
    )
    const { storeState } = await expectSaga(
      createPartySaga,
      createBridgeRampParty({ request, idempotencyKey: 'idem' })
    )
      .withReducer(rootReducer, root(withSession()))
      .run()
    expect(storeState.bridgeramp.party.onboarding).toEqual({
      status: 'error',
      errorCode: 'party_identity_not_proven',
      errorRequestId: 'req_123',
    })
  })
})

describe('registerDestinationSaga', () => {
  it('registers the key and polls until the directory answers', async () => {
    mockedApi.createFirstPartyDestination.mockResolvedValue(pendingDestination)
    const verified = { ...pendingDestination, status: 'verified' as const }
    mockedApi.getDestination
      .mockResolvedValueOnce(pendingDestination)
      .mockResolvedValueOnce(verified)
    await expectSaga(
      registerDestinationSaga,
      registerBridgeRampDestination({ breBKey: '3001234567', idempotencyKey: 'idem' })
    )
      .withReducer(rootReducer, root(withSession()))
      .provide({ call: provideDelays })
      .put(destinationRegistering())
      .put(destinationUpdated(pendingDestination))
      .put(destinationUpdated(verified))
      .run()
    expect(mockedApi.createFirstPartyDestination).toHaveBeenCalledWith(
      'tps_live',
      '3001234567',
      'idem'
    )
    expect(mockedApi.getDestination).toHaveBeenCalledTimes(2)
  })

  it('surfaces the server code when registration is refused', async () => {
    mockedApi.createFirstPartyDestination.mockRejectedValue(rampError('invalid_bre_b_key'))
    await expectSaga(
      registerDestinationSaga,
      registerBridgeRampDestination({ breBKey: 'x', idempotencyKey: 'idem' })
    )
      .withReducer(rootReducer, root(withSession()))
      .put(destinationRegisterFailed({ code: 'invalid_bre_b_key' }))
      .run()
    expect(mockedApi.getDestination).not.toHaveBeenCalled()
  })
})

describe('startWithdrawSaga', () => {
  const action = startBridgeRampWithdraw({
    destinationId: 'dst_1',
    copmAmountIn: '800000000000000000000000',
    usdcMinOut: '246.101626',
    idempotencyKey: 'idem',
  })

  it('gets the address, notes its payouts and estimates the COP for the swap', async () => {
    mockedApi.createWithdrawal.mockResolvedValue({ ...withdrawal, payouts: undefined })
    mockedApi.getWithdrawal.mockResolvedValue(withdrawal)
    mockedApi.createWithdrawQuote.mockResolvedValue(quote)
    await expectSaga(startWithdrawSaga, action)
      .withReducer(rootReducer, root(withSession()))
      .provide([[matchers.select(walletAddressSelector), USER]])
      .put(withdrawCreating({ copmAmountIn: '800000000000000000000000' }))
      .put(
        withdrawReady({
          quote,
          withdrawal,
          // 246.101626 USDC x 3800.5 x 0.985, rounded down.
          estimatedCop: '921279',
          knownPayoutIds: ['drn_old'],
          attemptId: 'idem',
        })
      )
      .run()
    expect(mockedApi.createWithdrawal).toHaveBeenCalledWith(
      'tps_live',
      { destination_id: 'dst_1' },
      'idem-address'
    )
    // Priced at 100 dollars (twice the 50 minimum) at the swap's 800,000 / 246.101626 pesos per
    // dollar, rounded up: the API refuses a withdraw quote under the minimum.
    expect(mockedApi.createWithdrawQuote).toHaveBeenCalledWith(
      'tps_live',
      { destination_id: 'dst_1', destination_amount: { amount: '325069.00', asset: 'COP' } },
      'idem-quote'
    )
  })

  it('keeps the minimum in dollars when the API refuses the quote under it', async () => {
    const belowMinimum = { minimum: { amount: '75.00', asset: 'USDC' } }
    mockedApi.createWithdrawal.mockResolvedValue(withdrawal)
    mockedApi.getWithdrawal.mockResolvedValue(withdrawal)
    mockedApi.createWithdrawQuote.mockRejectedValue(
      new TucopRampError({
        httpStatus: 422,
        code: 'amount_below_minimum',
        message: 'below',
        request_id: 'req_9',
        envelope: { code: 'amount_below_minimum', ...belowMinimum },
      })
    )
    const { storeState } = await expectSaga(startWithdrawSaga, action)
      .withReducer(rootReducer, root(withSession()))
      .provide([[matchers.select(walletAddressSelector), USER]])
      .put(
        withdrawFailed({ code: 'amount_below_minimum', requestId: 'req_9', minimumUsd: '75.00' })
      )
      .run()
    expect(storeState.bridgeramp.withdraw.errorMinimumUsd).toBe('75.00')
  })

  it('does not take a minimum in pesos for dollars', async () => {
    mockedApi.createWithdrawal.mockResolvedValue(withdrawal)
    mockedApi.getWithdrawal.mockResolvedValue(withdrawal)
    const floorInPesos = { minimum: { amount: '4000.00', asset: 'COP' } }
    mockedApi.createWithdrawQuote.mockRejectedValue(
      new TucopRampError({
        httpStatus: 422,
        code: 'amount_below_minimum',
        message: 'below',
        envelope: { code: 'amount_below_minimum', ...floorInPesos },
      })
    )
    const { storeState } = await expectSaga(startWithdrawSaga, action)
      .withReducer(rootReducer, root(withSession()))
      .provide([[matchers.select(walletAddressSelector), USER]])
      .put(withdrawFailed({ code: 'amount_below_minimum', requestId: undefined }))
      .run()
    expect(storeState.bridgeramp.withdraw.errorMinimumUsd).toBeNull()
  })

  it('refuses a swap that would pay out below the address floor', async () => {
    const highFloor = {
      ...withdrawal,
      deposit: {
        ...withdrawal.deposit,
        minimum_destination_amount: { amount: '500000.00', asset: 'COP' },
      },
    }
    mockedApi.createWithdrawal.mockResolvedValue(highFloor)
    mockedApi.getWithdrawal.mockResolvedValue(highFloor)
    mockedApi.createWithdrawQuote.mockResolvedValue(quote)
    await expectSaga(
      startWithdrawSaga,
      startBridgeRampWithdraw({
        destinationId: 'dst_1',
        copmAmountIn: '1',
        usdcMinOut: '60.000000',
        idempotencyKey: 'idem',
      })
    )
      .withReducer(rootReducer, root(withSession()))
      .provide([[matchers.select(walletAddressSelector), USER]])
      .put(withdrawFailed({ code: 'amount_below_minimum' }))
      .run()
  })

  it.each(['49.999999', '2000.000001'])(
    'refuses %s dollars before opening anything: bounds are 50 to 2,000 per operation',
    async (usdcMinOut) => {
      await expectSaga(
        startWithdrawSaga,
        startBridgeRampWithdraw({
          destinationId: 'dst_1',
          copmAmountIn: '1',
          usdcMinOut,
          idempotencyKey: 'idem',
        })
      )
        .withReducer(rootReducer, root(withSession()))
        .provide([[matchers.select(walletAddressSelector), USER]])
        .put(withdrawFailed({ code: 'amount_limit_exceeded' }))
        .run()
      expect(mockedApi.createWithdrawal).not.toHaveBeenCalled()
    }
  )

  it('prices the rate at the swap rate when the address reports no floor', async () => {
    // The type says the floor is always there; the saga still copes without it.
    const noFloor = {
      ...withdrawal,
      deposit: { ...withdrawal.deposit, minimum_destination_amount: undefined },
    } as unknown as api.Withdrawal
    mockedApi.createWithdrawal.mockResolvedValue(noFloor)
    mockedApi.getWithdrawal.mockResolvedValue(noFloor)
    mockedApi.createWithdrawQuote.mockResolvedValue(quote)
    await expectSaga(startWithdrawSaga, action)
      .withReducer(rootReducer, root(withSession()))
      .provide([[matchers.select(walletAddressSelector), USER]])
      .put.like({ action: { type: withdrawReady.type } })
      .run()
    expect(mockedApi.createWithdrawQuote).toHaveBeenCalledWith(
      'tps_live',
      { destination_id: 'dst_1', destination_amount: { amount: '325069.00', asset: 'COP' } },
      'idem-quote'
    )
  })

  it('fails with the server code when the address is refused', async () => {
    mockedApi.createWithdrawal.mockRejectedValue(rampError('destination_not_verified', 409))
    await expectSaga(startWithdrawSaga, action)
      .withReducer(rootReducer, root(withSession()))
      .provide([[matchers.select(walletAddressSelector), USER]])
      .put(withdrawFailed({ code: 'destination_not_verified', requestId: undefined }))
      .run()
    expect(mockedApi.createWithdrawQuote).not.toHaveBeenCalled()
  })

  it('fails without a wallet before calling TuCOPRamp', async () => {
    await expectSaga(startWithdrawSaga, action)
      .withReducer(rootReducer, root(withSession()))
      .provide([[matchers.select(walletAddressSelector), null]])
      .put(withdrawFailed({ code: 'no_wallet' }))
      .run()
    expect(mockedApi.createWithdrawal).not.toHaveBeenCalled()
  })
})

describe('refreshWithdrawQuoteSaga', () => {
  const onReview = () =>
    withSession({
      ...initialState,
      withdraw: {
        ...initialState.withdraw,
        status: 'review',
        copmAmountIn: '800000000000000000000000',
        quote: { ...quote, id: 'qte_old' },
        withdrawal,
        estimatedCop: '900000',
        attemptId: 'attempt-1',
      },
    })
  const action = refreshBridgeRampWithdrawQuote({
    usdcMinOut: '246.101626',
    idempotencyKey: 'idem2',
  })

  it('re-prices the withdrawal on review and keeps the address and attempt', async () => {
    mockedApi.createWithdrawQuote.mockResolvedValue(quote)
    const { storeState } = await expectSaga(refreshWithdrawQuoteSaga, action)
      .withReducer(rootReducer, root(onReview()))
      .put(withdrawQuoteRefreshed({ quote, estimatedCop: '921279' }))
      .run()
    expect(mockedApi.createWithdrawQuote).toHaveBeenCalledWith(
      'tps_live',
      { destination_id: 'dst_1', destination_amount: { amount: '325069.00', asset: 'COP' } },
      'idem2-quote'
    )
    expect(mockedApi.createWithdrawal).not.toHaveBeenCalled()
    expect(storeState.bridgeramp.withdraw.quote.id).toBe('qte_1')
    expect(storeState.bridgeramp.withdraw.attemptId).toBe('attempt-1')
    expect(storeState.bridgeramp.withdraw.status).toBe('review')
  })

  it('does nothing outside the review step', async () => {
    await expectSaga(refreshWithdrawQuoteSaga, action)
      .withReducer(rootReducer, root(withSession()))
      .not.put.like({ action: { type: withdrawQuoteRefreshed.type } })
      .run()
    expect(mockedApi.createWithdrawQuote).not.toHaveBeenCalled()
  })

  it('keeps the review with a retry when the refresh fails', async () => {
    mockedApi.createWithdrawQuote.mockRejectedValue(rampError('quote_failed', 502))
    const { storeState } = await expectSaga(refreshWithdrawQuoteSaga, action)
      .withReducer(rootReducer, root(onReview()))
      .put.like({
        action: { type: withdrawQuoteRefreshFailed.type, payload: { code: 'quote_failed' } },
      })
      .not.put.like({ action: { type: withdrawFailed.type } })
      .run()
    expect(storeState.bridgeramp.withdraw.status).toBe('review')
    expect(storeState.bridgeramp.withdraw.errorCode).toBe('quote_failed')
  })

  it('ends the withdrawal when a limit refuses the new quote', async () => {
    mockedApi.createWithdrawQuote.mockRejectedValue(rampError('client_limit_exceeded', 409))
    await expectSaga(refreshWithdrawQuoteSaga, action)
      .withReducer(rootReducer, root(onReview()))
      .put.like({ action: { type: withdrawFailed.type } })
      .run()
  })
})

describe('pollWithdrawalSaga', () => {
  const awaiting = {
    ...withSession(),
    withdraw: {
      ...initialState.withdraw,
      status: 'awaiting_payout' as const,
      withdrawal,
      knownPayoutIds: ['drn_old'],
    },
  }

  it('follows the new payout until Bridge processes it, ignoring older ones', async () => {
    const submitted = payout('drn_new', 'processing')
    const processed = payout('drn_new', 'completed')
    mockedApi.getWithdrawal
      .mockResolvedValueOnce(withdrawal)
      .mockResolvedValueOnce({ ...withdrawal, payouts: [submitted, oldPayout] })
      .mockResolvedValueOnce({ ...withdrawal, payouts: [processed, oldPayout] })
    const { storeState } = await expectSaga(
      pollWithdrawalSaga,
      pollBridgeRampWithdrawal({ withdrawalId: 'wd_1' })
    )
      .withReducer(rootReducer, root(awaiting))
      .provide({ call: provideDelays })
      .put(withdrawPayoutUpdated(submitted))
      .put(withdrawPayoutUpdated(processed))
      .run()
    expect(storeState.bridgeramp.withdraw.status).toBe('completed')
    expect(storeState.bridgeramp.withdraw.payout?.destination_amount?.amount).toBe('925000.00')
    expect(mockedApi.getWithdrawal).toHaveBeenCalledTimes(3)
  })

  it('marks the withdraw failed when Bridge cannot deliver', async () => {
    mockedApi.getWithdrawal.mockResolvedValue({
      ...withdrawal,
      payouts: [payout('drn_new', 'failed'), oldPayout],
    })
    const { storeState } = await expectSaga(
      pollWithdrawalSaga,
      pollBridgeRampWithdrawal({ withdrawalId: 'wd_1' })
    )
      .withReducer(rootReducer, root(awaiting))
      .run()
    expect(storeState.bridgeramp.withdraw.status).toBe('failed')
    expect(storeState.bridgeramp.withdraw.errorCode).toBe('payout_failed')
  })

  it('gives up without failing the operation', async () => {
    mockedApi.getWithdrawal.mockResolvedValue(withdrawal)
    const { storeState } = await expectSaga(
      pollWithdrawalSaga,
      pollBridgeRampWithdrawal({ withdrawalId: 'wd_1' })
    )
      .withReducer(
        rootReducer,
        root({
          ...withSession(),
          withdraw: {
            ...initialState.withdraw,
            status: 'awaiting_payout',
            withdrawal,
            knownPayoutIds: ['drn_old'],
          },
        })
      )
      .provide({ call: provideDelays })
      .put(withdrawPollTimedOut())
      .run({ timeout: 10_000 })
    expect(storeState.bridgeramp.withdraw.status).toBe('awaiting_payout')
    // 210 = the 35-minute floor at one poll every 10 s (the fixture carries
    // no settlement_time, so the floor applies). The saga's own run timeout
    // is 10 s, so the test needs more than jest's 5 s default when the
    // suite runs in parallel with the rest of the repo.
    expect(mockedApi.getWithdrawal).toHaveBeenCalledTimes(210)
  }, 15_000)
})

describe('onSwapConfirmedSaga', () => {
  const reviewState = {
    ...withSession(),
    withdraw: { ...initialState.withdraw, status: 'review' as const, withdrawal, quote },
  }

  it('moves the withdraw to awaiting payout when the swap paid the deposit address', async () => {
    await expectSaga(onSwapConfirmedSaga)
      .withReducer(
        rootReducer,
        root({
          ...reviewState,
          swap: { ...initialState.swap, status: 'confirmed', recipient: LIQUIDATION.toUpperCase() },
        })
      )
      .put(withdrawAwaitingPayout())
      // Through the action, so takeLatest keeps one poll (the screen also
      // dispatches it on mount after a restart).
      .put(pollBridgeRampWithdrawal({ withdrawalId: 'wd_1' }))
      .run()
  })

  it('ignores swaps that went elsewhere', async () => {
    await expectSaga(onSwapConfirmedSaga)
      .withReducer(
        rootReducer,
        root({
          ...reviewState,
          swap: { ...initialState.swap, status: 'confirmed', recipient: USER },
        })
      )
      .not.put(withdrawAwaitingPayout())
      .run()
    expect(mockedApi.getWithdrawal).not.toHaveBeenCalled()
  })
})

// Skip real delays so polling loops run instantly.
function provideDelays(effect: any, next: () => any) {
  if (effect.fn && effect.fn.name === 'delayP') {
    return undefined
  }
  return next()
}

describe('convertBridgeDepositSaga', () => {
  const depositQuote: MentoQuote = {
    direction: 'usdcToCopm',
    amountIn: BigInt(100_000_000),
    amountOut: BigInt('319000000000000000000000'),
    amountInWhole: new BigNumber('100'),
    amountOutWhole: new BigNumber('319000'),
    copPerUsd: new BigNumber('3190'),
    quotedAt: NOW,
  }
  const usdcToken = { ...mockCusdTokenBalance, tokenId: networkConfig.usdcTokenId }
  const prepared = {
    type: 'possible' as const,
    transactions: [
      { from: USER, to: '0x1', data: '0x01', gas: BigInt(1), maxFeePerGas: BigInt(1) },
      { from: USER, to: '0x2', data: '0x02', gas: BigInt(2), maxFeePerGas: BigInt(1) },
    ] as any[],
    feeCurrency: mockCeloTokenBalance,
  }
  const copmToken = { ...mockCusdTokenBalance, tokenId: networkConfig.copmTokenId }
  const providers = [
    [matchers.select(walletAddressSelector), USER],
    [
      matchers.select.selector(tokensByIdSelector),
      { [networkConfig.usdcTokenId]: usdcToken, [networkConfig.copmTokenId]: copmToken },
    ],
    [matchers.select.selector(feeCurrenciesSelector), [mockCeloTokenBalance]],
    [matchers.call.fn(fetchUsdcBalanceOnChain), BigInt(100_000_000)],
  ] as any[]

  it('quotes, prices and executes the swap back into the wallet', async () => {
    jest.mocked(quoteMentoSwap).mockResolvedValue(depositQuote)
    jest.mocked(prepareBridgeRampCalls).mockResolvedValue(prepared)
    const executed = jest.fn()
    await expectSaga(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
    )
      .withReducer(rootReducer, root(initialState))
      .provide([
        ...providers,
        [
          matchers.call.fn(executeBridgeRampSwapSaga),
          dynamic(({ args }: { args: any[] }) => {
            executed(args[0])
          }),
        ],
      ])
      .run()

    expect(jest.mocked(quoteMentoSwap)).toHaveBeenCalledWith('usdcToCopm', BigInt(100_000_000))
    const prepareArgs = jest.mocked(prepareBridgeRampCalls).mock.calls[0][0]
    expect(prepareArgs.spendToken).toBe(usdcToken)
    expect(prepareArgs.spendTokenAmount).toBe(BigInt(100_000_000))
    expect(executed).toHaveBeenCalledWith(
      executeBridgeRampSwap({
        flowId: 'dep_1',
        direction: 'usdcToCopm',
        amountIn: '100000000',
        quotedAmountOut: '319000000000000000000000',
        quotedAt: NOW,
        recipient: USER,
        serializablePreparedTransactions: expect.any(Array),
        route: 'mento',
        provider: undefined,
        minReceived: undefined,
      })
    )
  })

  it('converts only the deposit, never USDC the user already had', async () => {
    jest
      .mocked(quoteMentoSwap)
      .mockImplementation(async (_d, amountIn) => ({ ...depositQuote, amountIn }))
    jest.mocked(prepareBridgeRampCalls).mockResolvedValue(prepared)
    const executed = jest.fn()
    await expectSaga(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
    )
      .withReducer(rootReducer, {
        ...root(initialState),
        bridgeramp: {
          ...initialState,
          deposit: {
            ...initialState.deposit,
            usdcBaseline: '30000000',
            pending: { usdcAmount: '100000000', flowId: 'dep_1' },
          },
        },
      })
      .provide([
        [matchers.call.fn(fetchUsdcBalanceOnChain), BigInt(110_000_000)],
        ...providers,
        [
          matchers.call.fn(executeBridgeRampSwapSaga),
          dynamic(({ args }: { args: any[] }) => {
            executed(args[0])
          }),
        ],
      ])
      .run()
    // 110 on chain, 30 were there before: 80 of the deposit are left.
    expect(jest.mocked(quoteMentoSwap)).toHaveBeenCalledWith('usdcToCopm', BigInt(80_000_000))
    expect(executed.mock.calls[0][0].payload.amountIn).toBe('80000000')
  })

  it('signs nothing when the USDC balance cannot be read', async () => {
    await expectSaga(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
    )
      .withReducer(rootReducer, root(initialState))
      .provide([[matchers.call.fn(fetchUsdcBalanceOnChain), null], ...providers])
      .put(swapFailed({ code: 'broadcast_failed', flowId: 'dep_1' }))
      .not.call.fn(executeBridgeRampSwapSaga)
      .run()
    expect(jest.mocked(quoteMentoSwap)).not.toHaveBeenCalled()
  })

  it('clears an earlier approve that does not cover the new router', async () => {
    jest.mocked(quoteMentoSwap).mockResolvedValue(depositQuote)
    jest.mocked(prepareBridgeRampCalls).mockResolvedValue(prepared)
    const approveOnly = {
      byFlow: {
        'bridgeramp-dep_1': [
          {
            flowId: 'bridgeramp-dep_1',
            index: 0,
            nonce: 3,
            hash: '0xa',
            status: 'confirmed' as const,
          },
        ],
      },
    }
    const run = (allowance: bigint) =>
      expectSaga(
        convertBridgeDepositSaga,
        convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
      )
        .withReducer(rootReducer, { ...root(initialState), sentTransactionLog: approveOnly })
        .provide([
          ...providers,
          [matchers.call.fn(fetchUsdcAllowanceOnChain), allowance],
          [matchers.call.fn(executeBridgeRampSwapSaga), undefined],
        ])
        .run()
    const reused = await run(BigInt(100_000_000))
    expect(reused.storeState.sentTransactionLog.byFlow['bridgeramp-dep_1']).toHaveLength(1)
    const cleared = await run(BigInt(0))
    expect(cleared.storeState.sentTransactionLog.byFlow['bridgeramp-dep_1']).toBeUndefined()
  })

  it('keeps an approve whose swap may still land, even with the allowance spent', async () => {
    // The swap left and only its receipt wait failed: if it landed it spent the
    // approve, so clearing here would let the retry swap a second time.
    jest.mocked(quoteMentoSwap).mockResolvedValue(depositQuote)
    jest.mocked(prepareBridgeRampCalls).mockResolvedValue(prepared)
    const records = [
      { flowId: 'bridgeramp-dep_1', index: 0, nonce: 3, hash: '0xa', status: 'confirmed' as const },
      { flowId: 'bridgeramp-dep_1', index: 1, nonce: 4, hash: '0xb', status: 'failed' as const },
    ]
    const { storeState } = await expectSaga(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
    )
      .withReducer(rootReducer, {
        ...root(initialState),
        sentTransactionLog: { byFlow: { 'bridgeramp-dep_1': records } },
      })
      .provide([
        ...providers,
        [matchers.call.fn(fetchUsdcAllowanceOnChain), BigInt(0)],
        [matchers.call.fn(executeBridgeRampSwapSaga), undefined],
      ])
      .call.fn(executeBridgeRampSwapSaga)
      .run()
    expect(storeState.sentTransactionLog.byFlow['bridgeramp-dep_1']).toEqual(records)
  })

  it('fails closed when gas cannot be paid', async () => {
    jest.mocked(quoteMentoSwap).mockResolvedValue(depositQuote)
    jest.mocked(prepareBridgeRampCalls).mockResolvedValue({
      type: 'not-enough-balance-for-gas',
      feeCurrencies: [mockCeloTokenBalance],
    })
    await expectSaga(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
    )
      .withReducer(rootReducer, root(initialState))
      .provide(providers)
      .put(swapFailed({ code: 'insufficient_gas', flowId: 'dep_1' }))
      .not.call.fn(executeBridgeRampSwapSaga)
      .run()
  })

  it('converts what is left after gas when USDC is the only fee currency', async () => {
    jest
      .mocked(quoteMentoSwap)
      .mockImplementation(async (_d, amountIn) => ({ ...depositQuote, amountIn }))
    jest
      .mocked(prepareBridgeRampCalls)
      .mockResolvedValueOnce({
        type: 'need-decrease-spend-amount-for-gas',
        feeCurrency: usdcToken,
        maxGasFeeInDecimal: new BigNumber('0.05'),
        estimatedGasFeeInDecimal: new BigNumber('0.04'),
        // Whole USDC: the balance less the fee.
        decreasedSpendAmount: new BigNumber('99.95'),
      })
      .mockResolvedValueOnce(prepared)
    const executed = jest.fn()
    const { storeState } = await expectSaga(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
    )
      .withReducer(rootReducer, {
        ...root(initialState),
        bridgeramp: {
          ...initialState,
          deposit: {
            ...initialState.deposit,
            pending: { usdcAmount: '100000000', flowId: 'dep_1' },
          },
        },
      })
      .provide([
        ...providers,
        [
          matchers.call.fn(executeBridgeRampSwapSaga),
          dynamic(({ args }: { args: any[] }) => {
            executed(args[0])
          }),
        ],
      ])
      .run()
    expect(jest.mocked(quoteMentoSwap)).toHaveBeenLastCalledWith('usdcToCopm', BigInt(99_950_000))
    expect(jest.mocked(prepareBridgeRampCalls).mock.calls[1][0].spendTokenAmount).toBe(
      BigInt(99_950_000)
    )
    expect(executed.mock.calls[0][0].payload.amountIn).toBe('99950000')
    expect(storeState.bridgeramp.deposit.pending?.convertAmount).toBe('99950000')
  })

  it('says gas cannot be paid when even the smaller amount does not fit', async () => {
    const needDecrease = {
      type: 'need-decrease-spend-amount-for-gas' as const,
      feeCurrency: usdcToken,
      maxGasFeeInDecimal: new BigNumber('0.05'),
      estimatedGasFeeInDecimal: new BigNumber('0.04'),
      decreasedSpendAmount: new BigNumber('99.95'),
    }
    jest.mocked(quoteMentoSwap).mockResolvedValue(depositQuote)
    jest.mocked(prepareBridgeRampCalls).mockResolvedValue(needDecrease)
    await expectSaga(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
    )
      .withReducer(rootReducer, root(initialState))
      .provide(providers)
      .put(swapFailed({ code: 'insufficient_gas', flowId: 'dep_1' }))
      .not.call.fn(executeBridgeRampSwapSaga)
      .run()
    // One retry with the smaller amount, never a loop.
    expect(jest.mocked(prepareBridgeRampCalls)).toHaveBeenCalledTimes(2)
  })

  it('waits for the market when the oracle cannot quote', async () => {
    jest.mocked(quoteMentoSwap).mockRejectedValue(new MentoOracleUnavailableError())
    await expectSaga(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
    )
      .withReducer(rootReducer, root(initialState))
      .provide(providers)
      .put(swapFailed({ code: 'market_closed', flowId: 'dep_1' }))
      .run()
    expect(jest.mocked(prepareBridgeRampCalls)).not.toHaveBeenCalled()
  })

  it('only waits for a conversion that was already broadcast', async () => {
    const executed = jest.fn()
    await expectSaga(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
    )
      .withReducer(rootReducer, {
        ...root(initialState),
        sentTransactionLog: {
          byFlow: {
            'bridgeramp-dep_1': [
              {
                flowId: 'bridgeramp-dep_1',
                index: 1,
                nonce: 3,
                hash: '0xb',
                status: 'pending' as const,
              },
            ],
          },
        },
      })
      .provide([
        ...providers,
        [
          matchers.call.fn(executeBridgeRampSwapSaga),
          dynamic(({ args }: { args: any[] }) => {
            executed(args[0])
          }),
        ],
      ])
      .run()
    expect(jest.mocked(quoteMentoSwap)).not.toHaveBeenCalled()
    expect(executed).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ flowId: 'dep_1', direction: 'usdcToCopm' }),
      })
    )
  })

  it('fails closed when quoting throws for another reason', async () => {
    jest.mocked(quoteMentoSwap).mockRejectedValue(new Error('rpc down'))
    await expectSaga(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: '100000000', flowId: 'dep_1' })
    )
      .withReducer(rootReducer, root(initialState))
      .provide(providers)
      .put(swapFailed({ code: 'broadcast_failed', flowId: 'dep_1' }))
      .run()
    expect(jest.mocked(prepareBridgeRampCalls)).not.toHaveBeenCalled()
  })
})

describe('deposit sagas', () => {
  const account = {
    id: 'dep_1',
    product: 'deposit',
    status: 'active',
    wallet: USER,
    deposit_instructions: {
      rail: 'bre_b',
      currency: 'COP',
      bre_b_key: '@U6X8YSHWJ',
      account_holder_name: 'X',
      bank_name: null,
    },
    destination: { address: USER, chain: 'eip155:42220', asset: 'USDC', token_contract: '0x0' },
    created_at: '',
    updated_at: '',
  } as unknown as api.DepositAccount

  // On-chain USDC balance in base units (6 decimals), or null when unknown.
  function usdcOnChain(whole: string | null) {
    return [
      matchers.call.fn(fetchUsdcBalanceOnChain),
      whole === null ? null : BigInt(new BigNumber(whole).shiftedBy(6).toFixed(0)),
    ] as any
  }
  const wallet = [matchers.select(walletAddressSelector), USER] as any

  function readyDeposit(overrides: Partial<SliceState['deposit']> = {}): SliceState {
    return {
      ...withSession(),
      deposit: {
        ...initialState.deposit,
        status: 'ready',
        account,
        usdcBaseline: '5000000',
        // The instructions were on screen a minute ago.
        instructionsShownAt: NOW * 1000 - 60_000,
        ...overrides,
      },
    }
  }

  function confirmedSwap(flowId: string, amountIn = '100000000') {
    return { ...initialState.swap, status: 'confirmed' as const, flowId, amountIn }
  }

  it('creates the deposit account with a fresh key and records the on-chain baseline', async () => {
    mockedApi.createDepositAccount.mockResolvedValue(account)
    const { storeState } = await expectSaga(startDepositSaga)
      .withReducer(rootReducer, root(withSession()))
      .provide([wallet, usdcOnChain('5')])
      .run()
    expect(mockedApi.createDepositAccount).toHaveBeenCalledWith(
      'tps_live',
      { wallet_address: USER },
      expect.stringMatching(/^[0-9a-f-]{36}$/)
    )
    expect(storeState.bridgeramp.deposit).toMatchObject({
      status: 'ready',
      account,
      usdcBaseline: '5000000',
      instructionsShownAt: NOW * 1000,
    })
  })

  it('records the server error code when the account cannot be created', async () => {
    mockedApi.createDepositAccount.mockRejectedValue(rampError('product_not_enabled', 403))
    const { storeState } = await expectSaga(startDepositSaga)
      .withReducer(rootReducer, root(withSession()))
      .provide([wallet, usdcOnChain('0')])
      .run()
    expect(storeState.bridgeramp.deposit).toMatchObject({
      status: 'failed',
      errorCode: 'product_not_enabled',
    })
  })

  it('reports a top-up that is not open now with its code only', async () => {
    const { captureBusinessError } = jest.requireMock('src/sentry/captureBusinessError')
    jest.mocked(captureBusinessError).mockClear()
    jest.mocked(Logger.warn).mockClear()
    mockedApi.createDepositAccount.mockRejectedValue(
      new TucopRampError({
        httpStatus: 409,
        code: 'deposit_use_required',
        message: 'server detail text',
        envelope: { code: 'deposit_use_required' },
      })
    )
    const { storeState } = await expectSaga(startDepositSaga)
      .withReducer(rootReducer, root(withSession()))
      .provide([wallet, usdcOnChain('0')])
      .run()
    expect(storeState.bridgeramp.deposit).toMatchObject({
      status: 'failed',
      errorCode: 'deposit_use_required',
    })
    expect(captureBusinessError).toHaveBeenCalledTimes(1)
    const [error, context] = jest.mocked(captureBusinessError).mock.calls[0]
    expect((error as Error).message).toBe('deposit_use_required')
    expect(context).toMatchObject({ errorCode: 'deposit_use_required' })
    expect(JSON.stringify(jest.mocked(Logger.warn).mock.calls)).not.toContain('server detail text')
    expect(mockedApi.createDepositAccount).toHaveBeenCalledTimes(1)
  })

  it('reads the USDC balance on-chain, not from the token store', async () => {
    await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(readyDeposit()))
      .provide([wallet, usdcOnChain('5')])
      .call(fetchUsdcBalanceOnChain, USER)
      .not.select.selector(tokensByIdSelector)
      .run()
  })

  it('does nothing while the balance has not moved', async () => {
    await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(readyDeposit()))
      .provide([wallet, usdcOnChain('5')])
      .not.call.fn(convertBridgeDepositSaga)
      .run()
  })

  it('marks the USDC above the baseline as pending and never converts it on its own', async () => {
    const { storeState } = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(readyDeposit()))
      .provide([wallet, usdcOnChain('105')])
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    expect(storeState.bridgeramp.deposit.pending).toEqual({
      usdcAmount: '100000000',
      flowId: `dep-dep_1-${NOW * 1000}`,
      detectedAt: NOW * 1000,
    })
    expect(storeState.bridgeramp.deposit.converting).toBe(false)
  })

  it('never converts the same deposit twice when a lagging read still shows the spent USDC', async () => {
    const flowId = 'dep-dep_1-1'
    // The conversion confirms; the node read right after still shows the
    // 100 USDC it spent.
    const settled = await expectSaga(retryDepositConversionSaga)
      .withReducer(
        rootReducer,
        root({
          ...readyDeposit({ pending: { usdcAmount: '100000000', flowId } }),
          swap: confirmedSwap(flowId),
        })
      )
      .provide([
        wallet,
        usdcOnChain('105'),
        [matchers.call.fn(convertBridgeDepositSaga), undefined],
      ])
      .run()
    const afterSettle = settled.storeState.bridgeramp
    expect(afterSettle.deposit).toMatchObject({
      pending: null,
      usdcBaseline: '5000000',
      settledAt: NOW * 1000,
    })

    // Next tick: still the stale 105. Nothing is detected or signed.
    const tick = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(afterSettle))
      .provide([wallet, usdcOnChain('105')])
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    expect(tick.storeState.bridgeramp.deposit.pending).toBeNull()

    // The node catches up (5 USDC): the guard lifts...
    const caughtUp = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(tick.storeState.bridgeramp))
      .provide([wallet, usdcOnChain('5')])
      .run()
    expect(caughtUp.storeState.bridgeramp.deposit.settledAt).toBeNull()

    // ...and the next real deposit is detected again.
    const next = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(caughtUp.storeState.bridgeramp))
      .provide([wallet, usdcOnChain('25'), [matchers.call.fn(convertBridgeDepositSaga), undefined]])
      .run()
    expect(next.storeState.bridgeramp.deposit.pending?.usdcAmount).toBe('20000000')
  })

  it('stops ignoring increases once the settle guard times out', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000 + SETTLE_GUARD_MS + 1)
    const { storeState } = await expectSaga(checkDepositSaga)
      .withReducer(
        rootReducer,
        root(readyDeposit({ settledAt: NOW * 1000, instructionsShownAt: NOW * 1000 }))
      )
      .provide([wallet, usdcOnChain('25'), [matchers.call.fn(convertBridgeDepositSaga), undefined]])
      .run()
    expect(storeState.bridgeramp.deposit.pending?.usdcAmount).toBe('20000000')
  })

  it('moves the baseline after a confirmed conversion', async () => {
    const flowId = 'dep-dep_1-1'
    const { storeState } = await expectSaga(retryDepositConversionSaga)
      .withReducer(
        rootReducer,
        root({
          ...readyDeposit({ pending: { usdcAmount: '100000000', flowId } }),
          swap: confirmedSwap(flowId),
        })
      )
      .provide([
        wallet,
        [matchers.call.fn(convertBridgeDepositSaga), undefined],
        // Dust left after the swap.
        usdcOnChain('5.000001'),
      ])
      .run()
    // The swap spent exactly the pending USDC: the baseline stays where it
    // was, and the extra base unit is left for the next check to see.
    expect(storeState.bridgeramp.deposit.pending).toBeNull()
    expect(storeState.bridgeramp.deposit.usdcBaseline).toBe('5000000')
  })

  it('lowers the baseline after the conversion paid gas in USDC', async () => {
    const flowId = 'dep-dep_1-1'
    const { storeState } = await expectSaga(retryDepositConversionSaga)
      .withReducer(
        rootReducer,
        root({
          ...readyDeposit({ pending: { usdcAmount: '100000000', flowId } }),
          swap: confirmedSwap(flowId),
        })
      )
      .provide([
        wallet,
        [matchers.call.fn(convertBridgeDepositSaga), undefined],
        usdcOnChain('4.99'),
      ])
      .run()
    expect(storeState.bridgeramp.deposit.usdcBaseline).toBe('4990000')
  })

  it('keeps the part of a deposit that paid for gas in the baseline', async () => {
    const flowId = 'dep-dep_1-1'
    const { storeState } = await expectSaga(retryDepositConversionSaga)
      .withReducer(
        rootReducer,
        root({
          ...readyDeposit({
            pending: { usdcAmount: '100000000', flowId, convertAmount: '99950000' },
          }),
          swap: confirmedSwap(flowId, '99950000'),
        })
      )
      .provide([
        wallet,
        [matchers.call.fn(convertBridgeDepositSaga), undefined],
        // Lagging node: still the full deposit.
        usdcOnChain('105'),
      ])
      .run()
    expect(storeState.bridgeramp.deposit.usdcBaseline).toBe('5050000')
  })

  it('follows the balance down when USDC leaves the wallet', async () => {
    const { storeState } = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(readyDeposit()))
      .provide([wallet, usdcOnChain('2')])
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    expect(storeState.bridgeramp.deposit.usdcBaseline).toBe('2000000')
  })

  it('then measures the next deposit from the lowered baseline', async () => {
    const { storeState } = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(readyDeposit({ usdcBaseline: '2000000' })))
      .provide([wallet, usdcOnChain('52'), [matchers.call.fn(convertBridgeDepositSaga), undefined]])
      .run()
    expect(storeState.bridgeramp.deposit.pending?.usdcAmount).toBe('50000000')
  })

  it('ignores dust above the baseline', async () => {
    await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(readyDeposit()))
      .provide([wallet, usdcOnChain('5.000001')])
      .not.call.fn(convertBridgeDepositSaga)
      .run()
  })

  it('does not set a baseline of 0 while the USDC balance is unknown', async () => {
    mockedApi.createDepositAccount.mockResolvedValue(account)
    const { storeState } = await expectSaga(startDepositSaga)
      .withReducer(rootReducer, root(withSession()))
      .provide([wallet, usdcOnChain(null)])
      .run()
    expect(storeState.bridgeramp.deposit).toMatchObject({ status: 'ready', usdcBaseline: null })
  })

  it('sets the baseline on the first check once the balance is known, without converting', async () => {
    const { storeState } = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(readyDeposit({ usdcBaseline: null })))
      .provide([wallet, usdcOnChain('42')])
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    expect(storeState.bridgeramp.deposit.usdcBaseline).toBe('42000000')
    expect(storeState.bridgeramp.deposit.pending).toBeNull()
  })

  it('detects a payout that arrived while the app was closed, within the window', async () => {
    const { storeState } = await expectSaga(checkDepositSaga)
      .withReducer(
        rootReducer,
        root(readyDeposit({ instructionsShownAt: NOW * 1000 - DEPOSIT_WINDOW_MS + 60_000 }))
      )
      .provide([wallet, usdcOnChain('105')])
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    expect(storeState.bridgeramp.deposit.pending?.usdcAmount).toBe('100000000')
  })

  it('records when the payout was seen', async () => {
    const { storeState } = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(readyDeposit({ instructionsShownAt: NOW * 1000 - 60_000 })))
      .provide([wallet, usdcOnChain('105')])
      .run()
    expect(storeState.bridgeramp.deposit.pending?.detectedAt).toBe(Date.now())
  })

  it('records dollars that arrived for a Dolares choice as done, with nothing to convert', async () => {
    const { storeState } = await expectSaga(checkDepositSaga)
      .withReducer(
        rootReducer,
        root(readyDeposit({ instructionsShownAt: NOW * 1000 - 60_000, receive: 'dollars' }))
      )
      .provide([wallet, usdcOnChain('105')])
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    expect(storeState.bridgeramp.deposit.pending).toBeNull()
    expect(storeState.bridgeramp.deposit.usdcBaseline).toBe('105000000')
    expect(storeState.bridgeramp.deposit.done).toMatchObject({
      kind: 'dollars',
      usdcAmount: '100000000',
      copmAmount: null,
      arrivedAt: Date.now(),
    })
  })

  it('re-baselines instead of converting USDC that arrived long after the instructions', async () => {
    const { storeState } = await expectSaga(checkDepositSaga)
      .withReducer(
        rootReducer,
        root(readyDeposit({ instructionsShownAt: NOW * 1000 - DEPOSIT_WINDOW_MS - 1 }))
      )
      .provide([wallet, usdcOnChain('105')])
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    expect(storeState.bridgeramp.deposit).toMatchObject({
      pending: null,
      usdcBaseline: '105000000',
      instructionsShownAt: NOW * 1000,
    })
  })

  it('keeps the window open while the instructions are on screen', async () => {
    const { storeState } = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(readyDeposit()))
      .provide([wallet, usdcOnChain('5')])
      .run()
    expect(storeState.bridgeramp.deposit.instructionsShownAt).toBe(NOW * 1000)
  })

  it('never retries a conversion on its own, even one that waited for the market', async () => {
    const flowId = 'dep-dep_1-1'
    await expectSaga(checkDepositSaga)
      .withReducer(
        rootReducer,
        root({
          ...readyDeposit({ pending: { usdcAmount: '100000000', flowId } }),
          swap: { ...initialState.swap, status: 'failed', flowId, errorCode: 'market_closed' },
        })
      )
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    await expectSaga(checkDepositSaga)
      .withReducer(
        rootReducer,
        root(readyDeposit({ pending: { usdcAmount: '100000000', flowId } }))
      )
      .not.call.fn(convertBridgeDepositSaga)
      .run()
  })

  it('finishes a conversion that was already broadcast, which only waits for the receipt', async () => {
    const flowId = 'dep-dep_1-1'
    await expectSaga(checkDepositSaga)
      .withReducer(
        rootReducer,
        root(readyDeposit({ pending: { usdcAmount: '100000000', flowId } }))
      )
      .provide([
        [matchers.select.selector(findRecordByIndexSelector), { status: 'pending', hash: '0xabc' }],
        [matchers.call.fn(convertBridgeDepositSaga), undefined],
      ])
      .call.fn(convertBridgeDepositSaga)
      .run()
  })

  it('asks for the PIN before converting on the user tap and keeps the deposit when cancelled', async () => {
    const flowId = 'dep-dep_1-1'
    const pending = root(readyDeposit({ pending: { usdcAmount: '100000000', flowId } }))
    const cancelled = await expectSaga(depositWorkerSaga, retryBridgeRampDepositConversion())
      .withReducer(rootReducer, pending)
      .provide([wallet, [matchers.call.fn(unlockWallet), false]])
      .call(unlockWallet, USER, 'pinReason.convert, {"amount":"US$100,00"}')
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    expect(cancelled.storeState.bridgeramp.deposit.pending?.flowId).toBe(flowId)

    await expectSaga(depositWorkerSaga, retryBridgeRampDepositConversion())
      .withReducer(rootReducer, pending)
      .provide([
        wallet,
        [matchers.call.fn(unlockWallet), true],
        [matchers.call.fn(convertBridgeDepositSaga), undefined],
      ])
      .call.fn(convertBridgeDepositSaga)
      .run()
  })

  it('arrival checks never ask for the PIN', async () => {
    await expectSaga(depositWorkerSaga, checkBridgeRampDeposit())
      .withReducer(rootReducer, root(readyDeposit()))
      .provide([wallet, usdcOnChain('105')])
      .not.call.fn(unlockWallet)
      .not.call.fn(convertBridgeDepositSaga)
      .run()
  })

  it('keeps a deposit in USDC and still detects a second one that landed meanwhile', async () => {
    const flowId = 'dep-dep_1-1'
    // 100 USDC pending over a 5 USDC baseline; a second 20 USDC deposit landed.
    const kept = await expectSaga(depositWorkerSaga, keepBridgeRampDepositInUsdc())
      .withReducer(
        rootReducer,
        root(readyDeposit({ pending: { usdcAmount: '100000000', flowId } }))
      )
      .provide([wallet, usdcOnChain('125')])
      .not.call.fn(unlockWallet)
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    expect(kept.storeState.bridgeramp.deposit).toMatchObject({
      pending: null,
      usdcBaseline: '105000000',
    })

    const next = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(kept.storeState.bridgeramp))
      .provide([wallet, usdcOnChain('125')])
      .run()
    expect(next.storeState.bridgeramp.deposit.pending?.usdcAmount).toBe('20000000')
  })

  it('keeps the baseline at the real balance when USDC left the wallet meanwhile', async () => {
    const flowId = 'dep-dep_1-1'
    const { storeState } = await expectSaga(depositWorkerSaga, keepBridgeRampDepositInUsdc())
      .withReducer(
        rootReducer,
        root(readyDeposit({ pending: { usdcAmount: '100000000', flowId } }))
      )
      .provide([wallet, usdcOnChain('50')])
      .run()
    expect(storeState.bridgeramp.deposit).toMatchObject({ pending: null, usdcBaseline: '50000000' })
  })

  it('does not keep a deposit while its conversion runs', async () => {
    const flowId = 'dep-dep_1-1'
    const { storeState } = await expectSaga(depositWorkerSaga, keepBridgeRampDepositInUsdc())
      .withReducer(
        rootReducer,
        root(readyDeposit({ pending: { usdcAmount: '100000000', flowId }, converting: true }))
      )
      .provide([wallet, usdcOnChain('105')])
      .run()
    expect(storeState.bridgeramp.deposit.pending?.flowId).toBe(flowId)
  })

  it('detects a second deposit after the first one is converted', async () => {
    const flowId = 'dep-dep_1-1'
    // 99 of the 100 USDC were converted (1 paid gas); a second 20 USDC landed.
    const settled = await expectSaga(retryDepositConversionSaga)
      .withReducer(
        rootReducer,
        root({
          ...readyDeposit({
            pending: { usdcAmount: '100000000', flowId, convertAmount: '99000000' },
          }),
          swap: confirmedSwap(flowId),
        })
      )
      .provide([wallet, usdcOnChain('26'), [matchers.call.fn(convertBridgeDepositSaga), undefined]])
      .run()
    // before + usdcAmount - converted = 5 + 100 - 99
    expect(settled.storeState.bridgeramp.deposit.usdcBaseline).toBe('6000000')
    // The result is stored so the done screen survives a restart.
    expect(settled.storeState.bridgeramp.deposit.done).toMatchObject({
      kind: 'pesos',
      usdcAmount: '99000000',
      copmAmount: confirmedSwap(flowId).quotedAmountOut,
      txHash: confirmedSwap(flowId).swapTxHash,
    })

    jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000 + SETTLE_GUARD_MS + 1)
    const next = await expectSaga(checkDepositSaga)
      .withReducer(rootReducer, root(settled.storeState.bridgeramp))
      .provide([wallet, usdcOnChain('26')])
      .run()
    expect(next.storeState.bridgeramp.deposit.pending?.usdcAmount).toBe('20000000')
  })

  it('leaves a failed conversion for the user to retry', async () => {
    const flowId = 'dep-dep_1-1'
    await expectSaga(checkDepositSaga)
      .withReducer(
        rootReducer,
        root({
          ...readyDeposit({ pending: { usdcAmount: '100000000', flowId } }),
          swap: { ...initialState.swap, status: 'failed', flowId },
        })
      )
      .not.call.fn(convertBridgeDepositSaga)
      .run()
  })

  it('marks the conversion as running while it quotes, so retry cannot start a second one', async () => {
    const flowId = 'dep-dep_1-1'
    const seen: boolean[] = []
    await expectSaga(retryDepositConversionSaga)
      .withReducer(
        rootReducer,
        root({
          ...readyDeposit({ pending: { usdcAmount: '100000000', flowId } }),
          swap: { ...initialState.swap, status: 'failed', flowId, errorCode: 'market_closed' },
        })
      )
      .provide([
        [
          matchers.call.fn(convertBridgeDepositSaga),
          dynamic(() => {
            seen.push(true)
            return undefined
          }),
        ],
      ])
      .put(depositConverting({ converting: true }))
      .put(depositConverting({ converting: false }))
      .run()
    expect(seen).toHaveLength(1)
  })

  it('does not start a conversion while another one is running', async () => {
    const flowId = 'dep-dep_1-1'
    const running = readyDeposit({ pending: { usdcAmount: '100000000', flowId }, converting: true })
    await expectSaga(retryDepositConversionSaga)
      .withReducer(rootReducer, root(running))
      .not.call.fn(convertBridgeDepositSaga)
      .run()
    await expectSaga(checkDepositSaga)
      .withReducer(
        rootReducer,
        root({
          ...running,
          swap: { ...initialState.swap, status: 'failed', flowId, errorCode: 'market_closed' },
        })
      )
      .not.call.fn(convertBridgeDepositSaga)
      .run()
  })

  it('runs arrival checks and retries through one worker', async () => {
    // A real channel: an action that arrives while the worker is busy is
    // dropped, as on the device (expectSaga would queue it instead).
    const flowId = 'dep-dep_1-1'
    let state: any = root({
      ...readyDeposit({ pending: { usdcAmount: '100000000', flowId } }),
      swap: { ...initialState.swap, status: 'failed', flowId, errorCode: 'market_closed' },
    })
    const channel = stdChannel()
    let converts = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const task = runSaga(
      {
        channel,
        dispatch: (action: any) => {
          state = rootReducer(state, action)
          channel.put(action)
        },
        getState: () => state,
        effectMiddlewares: [
          (next: (effect: any) => void) => (effect: any) => {
            // The convert tap asks for the PIN: the wallet is there and unlocked.
            if (effect?.type === 'SELECT' && effect.payload.selector === walletAddressSelector) {
              return next(USER as any)
            }
            if (effect?.type === 'CALL' && effect.payload.fn === unlockWallet) {
              return next(true as any)
            }
            if (effect?.type === 'CALL' && effect.payload.fn === convertBridgeDepositSaga) {
              converts++
              return next(rawCall(() => gate))
            }
            return next(effect)
          },
        ],
      },
      depositQueueSaga
    )
    channel.put(retryBridgeRampDepositConversion())
    // The user taps again and the next tick fires while the first conversion
    // is still quoting.
    channel.put(retryBridgeRampDepositConversion())
    channel.put(checkBridgeRampDeposit())
    expect(state.bridgeramp.deposit.converting).toBe(true)
    release()
    await gate
    await Promise.resolve()
    task.cancel()
    expect(converts).toBe(1)
  })

  it('runs a keep tap that lands during an arrival check once the check ends', async () => {
    let state: any = root(readyDeposit({ pending: { usdcAmount: '100000000', flowId: 'f' } }))
    const channel = stdChannel()
    const order: string[] = []
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const task = runSaga(
      {
        channel,
        dispatch: (action: any) => {
          state = rootReducer(state, action)
          channel.put(action)
        },
        getState: () => state,
        effectMiddlewares: [
          (next: (effect: any) => void) => (effect: any) => {
            if (effect?.type === 'CALL' && effect.payload.fn === checkDepositSaga) {
              order.push('check')
              return next(rawCall(() => gate.then(() => order.push('check done'))))
            }
            if (effect?.type === 'CALL' && effect.payload.fn === keepDepositInUsdcSaga) {
              order.push('keep')
              return next(rawCall(() => undefined))
            }
            return next(effect)
          },
        ],
      },
      depositQueueSaga
    )
    channel.put(checkBridgeRampDeposit())
    channel.put(keepBridgeRampDepositInUsdc())
    // A double tap and a tick while the first tap waits are dropped.
    channel.put(keepBridgeRampDepositInUsdc())
    channel.put(checkBridgeRampDeposit())
    expect(order).toEqual(['check'])
    release()
    await gate
    for (let i = 0; i < 5; i++) await Promise.resolve()
    task.cancel()
    expect(order).toEqual(['check', 'check done', 'keep'])
  })
})

describe('withdrawalPollMaxAttempts', () => {
  it('falls back to the hardcoded floor when the server sends no window', () => {
    expect(withdrawalPollMaxAttempts(undefined)).toBe(210)
    expect(withdrawalPollMaxAttempts(0)).toBe(210)
    expect(withdrawalPollMaxAttempts(Number.NaN)).toBe(210)
  })

  it('stretches past the floor when the advertised window is longer', () => {
    // 60-minute window + 5-minute cushion at one poll every 10 s.
    expect(withdrawalPollMaxAttempts(60)).toBe(390)
  })

  it('never shrinks below the floor for a short window', () => {
    // 15-minute window would be 120 attempts; the 35-minute floor wins.
    expect(withdrawalPollMaxAttempts(15)).toBe(210)
  })
})

describe('withdrawQuoteCop', () => {
  const range = { min: 50, max: 2_000 }
  const copm = (pesos: number) => new BigNumber(pesos).shiftedBy(18).toFixed(0)

  it('prices twice the minimum at the swap rate, rounded up to whole pesos', () => {
    // 4,000 pesos per dollar: 100 dollars.
    expect(withdrawQuoteCop(copm(400_000), '100', new BigNumber(4000), range).toFixed()).toBe(
      '400000'
    )
  })

  it('stays at the middle of a narrow range', () => {
    expect(withdrawQuoteCop(copm(400_000), '100', null, { min: 50, max: 60 }).toFixed()).toBe(
      '220000'
    )
  })

  it('never goes under the address floor', () => {
    expect(withdrawQuoteCop(copm(400_000), '100', new BigNumber(500_000), range).toFixed()).toBe(
      '500000'
    )
  })

  it('falls back to a fixed amount without a usable rate', () => {
    expect(withdrawQuoteCop(null, '100', new BigNumber(4000), range).toFixed()).toBe('400000')
    expect(withdrawQuoteCop(copm(400_000), '0', null, range).toFixed()).toBe('400000')
  })
})
