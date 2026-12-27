import BigNumber from 'bignumber.js'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Linking } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SubsidiesEvents } from 'src/analytics/Events'
import { Provider } from 'react-redux'
import { goToActivity } from 'src/earn/resultNavigation'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { Screens } from 'src/navigator/Screens'
import Colors from 'src/styles/colors'
import ReFiColombiaSubsidiesScreen from 'src/subsidies/ReFiColombiaSubsidiesScreen'
import { unlockWallet } from 'src/tucopramp/unlock'
import useBackHandler from 'src/utils/useBackHandler'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

const mockGetUBIStatus = jest.fn()
const mockPrepare = jest.fn()
const mockClaim = jest.fn()
jest.mock('src/subsidies/ReFiColombiaSubsidiesContract', () => ({
  __esModule: true,
  default: {
    getUBIStatus: (...args: unknown[]) => mockGetUBIStatus(...args),
    prepareClaimTransaction: (...args: unknown[]) => mockPrepare(...args),
    claimSubsidy: (...args: unknown[]) => mockClaim(...args),
    recordClaim: jest.fn(),
  },
}))
jest.mock('src/tucopramp/unlock', () => ({ unlockWallet: jest.fn() }))
jest.mock('src/utils/useBackHandler')
jest.mock('src/fiatExchanges/rampEntry', () => ({ navigateToDeposit: jest.fn() }))
let mockRechargeGates = true
jest.mock('src/statsig/hooks', () => ({ useFeatureGate: () => mockRechargeGates }))
jest.mock('src/earn/resultNavigation', () => ({
  ...jest.requireActual('src/earn/resultNavigation'),
  goToActivity: jest.fn(),
}))
jest.mock('src/tokens/selectors', () => ({
  ...jest.requireActual('src/tokens/selectors'),
  feeCurrenciesSelector: () => mockFeeCurrencies,
}))

const copmFee = {
  tokenId: 'celo-mainnet:copm',
  symbol: 'COPm',
  decimals: 18,
  balance: new BigNumber(1000),
  priceUsd: new BigNumber(0.00025),
}
let mockFeeCurrencies: any[] = [copmFee]

const DAY = 24 * 60 * 60
const nowSec = () => Math.floor(Date.now() / 1000)
const available = { isBeneficiary: true, hasClaimedThisWeek: false }

function renderScreen() {
  const props = getMockStackScreenProps(Screens.ReFiColombiaSubsidies)
  const utils = render(
    <Provider store={createMockStore({})}>
      <ReFiColombiaSubsidiesScreen {...props} />
    </Provider>
  )
  return { ...utils, navigation: props.navigation }
}

async function renderReady() {
  const utils = renderScreen()
  await act(async () => undefined)
  return utils
}

async function pressClaim(utils: ReturnType<typeof renderScreen>) {
  await act(async () => {
    fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/Claim'))
  })
}

const pressAndroidBack = () => {
  const calls = jest.mocked(useBackHandler).mock.calls
  return calls[calls.length - 1][0]()
}

describe('ReFiColombiaSubsidiesScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockFeeCurrencies = [copmFee]
    mockGetUBIStatus.mockResolvedValue(available)
    mockPrepare.mockResolvedValue({ type: 'need-decrease-spend-amount-for-gas' })
    mockClaim.mockResolvedValue({ status: 'success', txHash: '0xabc', amount: '25000' })
    jest.mocked(unlockWallet).mockResolvedValue(true)
  })

  it('shows checking while the status loads', () => {
    mockGetUBIStatus.mockReturnValue(new Promise(() => undefined))
    const { getByTestId } = renderScreen()
    expect(getByTestId('ReFiColombiaSubsidies/Checking')).toHaveTextContent(
      'reFiColombiaSubsidies.checking.title'
    )
  })

  it('shows a load error with retry, not "not enrolled", when the status fails', async () => {
    mockGetUBIStatus.mockRejectedValueOnce(new Error('HTTP request failed'))
    const utils = await renderReady()
    expect(utils.getByTestId('ReFiColombiaSubsidies/LoadError')).toBeTruthy()
    expect(utils.queryByTestId('ReFiColombiaSubsidies/NotEnrolled')).toBeNull()
    await act(async () => {
      fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/LoadRetry'))
    })
    expect(mockGetUBIStatus).toHaveBeenCalledTimes(2)
    expect(utils.getByTestId('ReFiColombiaSubsidies/Review')).toBeTruthy()
  })

  it('explains how to enroll and opens the form and the contact', async () => {
    mockGetUBIStatus.mockResolvedValue({ isBeneficiary: false, hasClaimedThisWeek: false })
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
    const utils = await renderReady()
    expect(utils.getByTestId('ReFiColombiaSubsidies/NotEnrolled')).toBeTruthy()
    expect(utils.getByTestId('ReFiColombiaSubsidies/HowSteps/2')).toBeTruthy()
    fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/Apply'))
    fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/Contact'))
    expect(openURL).toHaveBeenCalledWith('https://tinyurl.com/SubsidiosReFiCol')
    expect(openURL).toHaveBeenCalledWith('https://linktr.ee/reficolombia')
  })

  it('shows next and last claim and a link to activity when already claimed', async () => {
    const last = nowSec() - 3 * DAY
    mockGetUBIStatus.mockResolvedValue({
      isBeneficiary: true,
      hasClaimedThisWeek: true,
      lastClaimTimestamp: last,
      nextClaimAvailable: last + 7 * DAY,
    })
    const utils = await renderReady()
    expect(utils.getByTestId('ReFiColombiaSubsidies/Next')).toHaveTextContent(
      /reFiColombiaSubsidies.claimed.inTime/
    )
    expect(utils.getByTestId('ReFiColombiaSubsidies/Last')).toBeTruthy()
    fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/SeeAmount'))
    expect(goToActivity).toHaveBeenCalled()
    fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/ClaimedDone'))
    expect(utils.navigation.goBack).toHaveBeenCalled()
  })

  it('reviews the claim: available now, amount on claim, arrives to Pesos', async () => {
    const utils = await renderReady()
    expect(utils.getByTestId('ReFiColombiaSubsidies/Status')).toHaveTextContent(
      'reFiColombiaSubsidies.timeRemaining.availableNow'
    )
    expect(utils.getByText('reFiColombiaSubsidies.claim.amountOnClaim')).toBeTruthy()
    expect(utils.getByText('reFiColombiaSubsidies.claim.yourPesos')).toBeTruthy()
    expect(utils.getByText('reFiColombiaSubsidies.claim.rule')).toBeTruthy()
    // The 7-day rule is secondary: small and grey.
    expect(utils.getByTestId('ReFiColombiaSubsidies/Rule')).toHaveStyle({
      fontSize: 12,
      color: Colors.gray4,
    })
    expect(utils.queryByTestId('ReFiColombiaSubsidies/NoFeeBalance')).toBeNull()
    expect(unlockWallet).not.toHaveBeenCalled()
  })

  it('disables the claim and says why when there is no balance for the fee', async () => {
    mockFeeCurrencies = [{ ...copmFee, balance: new BigNumber(0) }]
    const utils = await renderReady()
    expect(utils.getByTestId('ReFiColombiaSubsidies/NoFeeBalance')).toBeTruthy()
    expect(utils.getByTestId('ReFiColombiaSubsidies/Claim')).toBeDisabled()
  })

  it('offers Recargar and Recibir when there is no balance for the fee', async () => {
    mockFeeCurrencies = [{ ...copmFee, balance: new BigNumber(0) }]
    const utils = await renderReady()
    fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/NoFeeBalance/tabHome.addCOPm'))
    expect(navigateToDeposit).toHaveBeenCalledTimes(1)
    fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/NoFeeBalance/tabHome.receiveMoney'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRCode })
    expect(mockClaim).not.toHaveBeenCalled()
  })

  it('offers only Recibir when both deposit services are off', async () => {
    mockRechargeGates = false
    mockFeeCurrencies = [{ ...copmFee, balance: new BigNumber(0) }]
    const utils = await renderReady()
    expect(utils.queryByTestId('ReFiColombiaSubsidies/NoFeeBalance/tabHome.addCOPm')).toBeNull()
    fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/NoFeeBalance/tabHome.receiveMoney'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRCode })
    mockRechargeGates = true
  })

  it('a cancelled PIN stays on the review without an error', async () => {
    jest.mocked(unlockWallet).mockResolvedValue(false)
    const utils = await renderReady()
    await pressClaim(utils)
    expect(unlockWallet).toHaveBeenCalledWith(expect.any(String), 'pinReason.claimSubsidy')
    expect(mockClaim).not.toHaveBeenCalled()
    expect(utils.getByTestId('ReFiColombiaSubsidies/Review')).toBeTruthy()
  })

  it('claims after the PIN and shows the amount and the next date in place', async () => {
    const utils = await renderReady()
    await pressClaim(utils)
    expect(mockClaim).toHaveBeenCalledWith(expect.any(String))
    expect(utils.getByTestId('ReFiColombiaSubsidies/Success')).toHaveTextContent(
      /reFiColombiaSubsidies.result.claimedTitle.*COP\$25\.000/
    )
    expect(utils.getByTestId('ReFiColombiaSubsidies/Success')).toHaveTextContent(
      /reFiColombiaSubsidies.result.claimedBody/
    )
    expect(utils.navigation.goBack).not.toHaveBeenCalled()
    expect(utils.navigation.setOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ headerShown: false, gestureEnabled: false })
    )
    expect(pressAndroidBack()).toBe(true)
    expect(navigateHome).toHaveBeenCalled()
    fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/ViewActivity'))
    expect(goToActivity).toHaveBeenCalled()
  })

  it('uses the no-amount title when the claim event is missing', async () => {
    mockClaim.mockResolvedValue({ status: 'success', txHash: '0xabc' })
    const utils = await renderReady()
    await pressClaim(utils)
    expect(utils.getByTestId('ReFiColombiaSubsidies/Success')).toHaveTextContent(
      /reFiColombiaSubsidies.result.claimedTitleNoAmount/
    )
  })

  it('blocks back while claiming and says when the claim is still in progress', async () => {
    let resolve: (v: unknown) => void = () => undefined
    mockClaim.mockReturnValue(new Promise((r) => (resolve = r)))
    const utils = await renderReady()
    await pressClaim(utils)
    expect(utils.getByTestId('ReFiColombiaSubsidies/Claiming')).toBeTruthy()
    expect(pressAndroidBack()).toBe(true)
    expect(navigateHome).not.toHaveBeenCalled()
    await act(async () => resolve({ status: 'pending', txHash: '0xabc' }))
    expect(utils.getByTestId('ReFiColombiaSubsidies/Pending')).toBeTruthy()
  })

  it('on failure offers retry and cancel back to the review', async () => {
    mockClaim.mockResolvedValueOnce({ status: 'failed', code: 'unknown', error: 'boom' })
    const utils = await renderReady()
    await pressClaim(utils)
    expect(utils.getByTestId('ReFiColombiaSubsidies/Failed')).toHaveTextContent(
      /reFiColombiaSubsidies.result.failBody/
    )
    await act(async () => {
      fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/Retry'))
    })
    expect(mockClaim).toHaveBeenCalledTimes(2)
    expect(utils.getByTestId('ReFiColombiaSubsidies/Success')).toBeTruthy()
  })

  it('cancel on failure returns to the review', async () => {
    mockClaim.mockResolvedValueOnce({ status: 'failed', code: 'out_of_gas', error: 'out_of_gas' })
    const utils = await renderReady()
    await pressClaim(utils)
    fireEvent.press(utils.getByTestId('ReFiColombiaSubsidies/ResultCancel'))
    expect(utils.getByTestId('ReFiColombiaSubsidies/Review')).toBeTruthy()
  })

  it('re-checks the status when the contract says it was already claimed', async () => {
    mockClaim.mockResolvedValueOnce({
      status: 'failed',
      code: 'already_claimed_this_week',
      error: 'already_claimed_this_week',
    })
    const utils = await renderReady()
    mockGetUBIStatus.mockResolvedValue({ isBeneficiary: true, hasClaimedThisWeek: true })
    await pressClaim(utils)
    expect(mockGetUBIStatus).toHaveBeenCalledTimes(2)
    expect(utils.getByTestId('ReFiColombiaSubsidies/Claimed')).toBeTruthy()
    expect(AppAnalytics.track).toHaveBeenCalledWith(SubsidiesEvents.subsidies_claim_blocked, {
      claimableAmountCopm: 'claimable',
      reason: 'already_claimed_this_week',
    })
    expect(AppAnalytics.track).not.toHaveBeenCalledWith(
      SubsidiesEvents.subsidies_claim_error,
      expect.anything()
    )
  })

  it('counts a beneficiary refusal as blocked, not as a claim error', async () => {
    mockClaim.mockResolvedValueOnce({
      status: 'failed',
      code: 'not_beneficiary',
      error: 'not_beneficiary',
    })
    const utils = await renderReady()
    await pressClaim(utils)
    expect(AppAnalytics.track).toHaveBeenCalledWith(SubsidiesEvents.subsidies_claim_blocked, {
      claimableAmountCopm: 'claimable',
      reason: 'not_beneficiary',
    })
    expect(AppAnalytics.track).not.toHaveBeenCalledWith(
      SubsidiesEvents.subsidies_claim_error,
      expect.anything()
    )
  })

  it('counts a real send failure as a claim error', async () => {
    mockClaim.mockResolvedValueOnce({ status: 'failed', code: 'out_of_gas', error: 'out_of_gas' })
    const utils = await renderReady()
    await pressClaim(utils)
    expect(AppAnalytics.track).toHaveBeenCalledWith(SubsidiesEvents.subsidies_claim_error, {
      claimableAmountCopm: 'claimable',
      error: 'out_of_gas',
    })
  })
})
