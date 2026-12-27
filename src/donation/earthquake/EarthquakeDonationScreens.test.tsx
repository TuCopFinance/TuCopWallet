import { act, fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Linking } from 'react-native'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarthquakeDonationEvents } from 'src/analytics/Events'
import EarthquakeDonationAmountScreen from 'src/donation/earthquake/EarthquakeDonationAmountScreen'
import EarthquakeDonationIntroScreen from 'src/donation/earthquake/EarthquakeDonationIntroScreen'
import EarthquakeDonationReviewScreen from 'src/donation/earthquake/EarthquakeDonationReviewScreen'
import EarthquakeDonationSuccessScreen from 'src/donation/earthquake/EarthquakeDonationSuccessScreen'
import { executeEarthquakeDonation } from 'src/donation/earthquake/saga'
import { goToActivity } from 'src/earn/resultNavigation'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/analytics/AppAnalytics')
jest.mock('src/utils/useBackHandler')
jest.mock('src/earn/resultNavigation', () => ({
  ...jest.requireActual('src/earn/resultNavigation'),
  goToActivity: jest.fn(),
}))

const mockConfig = {
  destinationAddress: '0x1111111111111111111111111111111111111111',
  matchPercentage: 50,
  presetAmounts: [10000, 20000, 50000, 100000],
  refiInstagramUrl: 'https://instagram.example/refi',
  refiTwitterUrl: 'https://x.example/refi',
  safeExplorerUrl: 'https://safe.example/fund',
}
let mockPrepare: { result: any; loading: boolean; failed: boolean; feeLabel?: string } = {
  result: null,
  loading: false,
  failed: false,
}
jest.mock('src/donation/earthquake/useDonationPrepare', () => ({
  ...jest.requireActual('src/donation/earthquake/useDonationPrepare'),
  useDonationConfig: () => mockConfig,
  useDonationPrepare: () => mockPrepare,
}))

let mockFlow: any = undefined
jest.mock('src/lib/useTransactionInFlight/selectors', () => ({
  ...jest.requireActual('src/lib/useTransactionInFlight/selectors'),
  inFlightByIdSelector: () => mockFlow,
}))

const mockCopm = {
  tokenId: 'celo-mainnet:0xcopm',
  networkId: 'celo-mainnet',
  address: '0xcopm',
  symbol: 'COPm',
  name: 'Pesos',
  decimals: 18,
  balance: new BigNumber(30000),
  priceUsd: new BigNumber(0.00025),
  lastKnownPriceUsd: new BigNumber(0.00025),
  priceFetchedAt: Date.now(),
}
jest.mock('src/tokens/hooks', () => ({
  ...jest.requireActual('src/tokens/hooks'),
  useCOPm: () => mockCopm,
}))

const renderWithStore = (node: React.ReactElement) => {
  const store = createMockStore({})
  const utils = render(<Provider store={store}>{node}</Provider>)
  return { ...utils, store }
}

beforeEach(() => {
  jest.clearAllMocks()
  mockFlow = undefined
  mockPrepare = { result: null, loading: false, failed: false }
})

describe('EarthquakeDonationIntroScreen', () => {
  const props = () => getMockStackScreenProps(Screens.EarthquakeDonationIntro)

  it('shows step 1 with the match example and goes to the amount step', () => {
    const { getByTestId, getByText } = renderWithStore(
      <EarthquakeDonationIntroScreen {...props()} />
    )
    expect(getByTestId('EarthquakeDonationIntro/StepProgress')).toBeTruthy()
    expect(
      getByText('earthquakeDonation.matchHighlight, {"base":"COP$100","match":"COP$50"}')
    ).toBeTruthy()
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      EarthquakeDonationEvents.earthquake_donation_sheet_impression
    )
    fireEvent.press(getByTestId('EarthquakeDonationIntro/Donate'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarthquakeDonationAmount)
  })

  it('"not now" goes back and is tracked', () => {
    const p = props()
    const { getByTestId } = renderWithStore(<EarthquakeDonationIntroScreen {...p} />)
    fireEvent.press(getByTestId('EarthquakeDonationIntro/NotNow'))
    expect(p.navigation.goBack).toHaveBeenCalled()
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      EarthquakeDonationEvents.earthquake_donation_sheet_dismiss,
      { variant: 'cta_later' }
    )
  })

  it('opens the fund link', () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
    const { getByTestId } = renderWithStore(<EarthquakeDonationIntroScreen {...props()} />)
    fireEvent.press(getByTestId('EarthquakeDonationIntro/Links/Fund'))
    expect(openURL).toHaveBeenCalledWith(mockConfig.safeExplorerUrl)
  })
})

describe('EarthquakeDonationAmountScreen', () => {
  const props = () => getMockStackScreenProps(Screens.EarthquakeDonationAmount)

  it('shows only the first three presets and review stays off until prepare works', () => {
    const { getByTestId, queryByTestId } = renderWithStore(
      <EarthquakeDonationAmountScreen {...props()} />
    )
    expect(getByTestId('EarthquakeDonationAmount/Preset/10000')).toBeTruthy()
    expect(getByTestId('EarthquakeDonationAmount/Preset/50000')).toBeTruthy()
    expect(queryByTestId('EarthquakeDonationAmount/Preset/100000')).toBeNull()
    expect(getByTestId('EarthquakeDonationAmount/Review')).toBeDisabled()
  })

  it('a preset over the balance shows not enough with use max', async () => {
    const { getByTestId, getByText } = renderWithStore(
      <EarthquakeDonationAmountScreen {...props()} />
    )
    await act(async () => {
      fireEvent.press(getByTestId('EarthquakeDonationAmount/Preset/50000'))
    })
    expect(getByText('amountStep.notEnough')).toBeTruthy()
    expect(getByTestId('EarthquakeDonationAmount/Review')).toBeDisabled()
  })

  it('with a possible prepare shows the match and goes to review with the amount', async () => {
    mockPrepare = { result: { type: 'possible' }, loading: false, failed: false, feeLabel: 'COP$5' }
    const { getByTestId } = renderWithStore(<EarthquakeDonationAmountScreen {...props()} />)
    await act(async () => {
      fireEvent.press(getByTestId('EarthquakeDonationAmount/Preset/20000'))
    })
    expect(getByTestId('EarthquakeDonationAmount/Match')).toBeTruthy()
    fireEvent.press(getByTestId('EarthquakeDonationAmount/Review'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarthquakeDonationReview, {
      amountWhole: '20000',
    })
  })
})

describe('EarthquakeDonationReviewScreen', () => {
  const props = () =>
    getMockStackScreenProps(Screens.EarthquakeDonationReview, { amountWhole: '20000' })

  it('shows amount, match, total and the full address', () => {
    mockPrepare = { result: { type: 'possible' }, loading: false, failed: false, feeLabel: 'COP$5' }
    const { getByTestId } = renderWithStore(<EarthquakeDonationReviewScreen {...props()} />)
    expect(getByTestId('EarthquakeDonationReview/Address')).toHaveTextContent(
      mockConfig.destinationAddress
    )
    expect(getByTestId('EarthquakeDonationReview/Box')).toHaveTextContent(/COP\$20\.000/)
    expect(getByTestId('EarthquakeDonationReview/Box')).toHaveTextContent(/COP\$10\.000/)
    expect(getByTestId('EarthquakeDonationReview/Box')).toHaveTextContent(/COP\$30\.000/)
  })

  it('donate is off until prepare is possible', () => {
    mockPrepare = { result: { type: 'not-enough-balance-for-gas' }, loading: false, failed: false }
    const { getByTestId, store } = renderWithStore(<EarthquakeDonationReviewScreen {...props()} />)
    expect(getByTestId('EarthquakeDonationReview/Donate')).toBeDisabled()
    fireEvent.press(getByTestId('EarthquakeDonationReview/Donate'))
    expect(store.getActions()).toEqual([])
  })

  it('donate dispatches the saga with a flow id', () => {
    mockPrepare = { result: { type: 'possible' }, loading: false, failed: false }
    const { getByTestId, store } = renderWithStore(<EarthquakeDonationReviewScreen {...props()} />)
    fireEvent.press(getByTestId('EarthquakeDonationReview/Donate'))
    const [action] = store.getActions()
    expect(action.type).toBe(executeEarthquakeDonation.type)
    expect(action.payload).toEqual({
      amountWhole: '20000',
      source: 'card',
      flowId: expect.stringMatching(/^donation-/),
    })
  })

  it('when the fee leaves no room, shows and sends the lowered amount', () => {
    mockPrepare = {
      result: {
        type: 'need-decrease-spend-amount-for-gas',
        decreasedSpendAmount: new BigNumber('19990.7'),
      },
      loading: false,
      failed: false,
    }
    const { getByTestId, store } = renderWithStore(<EarthquakeDonationReviewScreen {...props()} />)
    expect(getByTestId('EarthquakeDonationReview/Amount')).toHaveTextContent(/COP\$19\.990/)
    expect(getByTestId('EarthquakeDonationReview/Lowered')).toBeTruthy()
    expect(getByTestId('EarthquakeDonationReview/Donate')).toHaveTextContent(/COP\$19\.990/)
    fireEvent.press(getByTestId('EarthquakeDonationReview/Donate'))
    expect(store.getActions()[0].payload.amountWhole).toBe('19990')
  })

  it('a failed attempt offers retry with the same amount', () => {
    mockPrepare = { result: { type: 'possible' }, loading: false, failed: false }
    const { getByTestId, store, rerender } = renderWithStore(
      <EarthquakeDonationReviewScreen {...props()} />
    )
    fireEvent.press(getByTestId('EarthquakeDonationReview/Donate'))
    mockFlow = { status: 'failed' }
    rerender(
      <Provider store={store}>
        <EarthquakeDonationReviewScreen {...props()} />
      </Provider>
    )
    expect(getByTestId('EarthquakeDonationReview/Failed')).toBeTruthy()
    fireEvent.press(getByTestId('EarthquakeDonationReview/Retry'))
    expect(store.getActions()).toHaveLength(2)
    expect(store.getActions()[1].payload.amountWhole).toBe('20000')
  })

  it('a sent but unconfirmed donation never offers retry', () => {
    mockPrepare = { result: { type: 'possible' }, loading: false, failed: false }
    const p = props()
    const { getByTestId, queryByTestId, store, rerender } = renderWithStore(
      <EarthquakeDonationReviewScreen {...p} />
    )
    fireEvent.press(getByTestId('EarthquakeDonationReview/Donate'))
    mockFlow = { status: 'pending-confirmation' }
    rerender(
      <Provider store={store}>
        <EarthquakeDonationReviewScreen {...p} />
      </Provider>
    )
    expect(getByTestId('EarthquakeDonationReview/Pending')).toBeTruthy()
    expect(queryByTestId('EarthquakeDonationReview/Retry')).toBeNull()
    // No iOS swipe back to the amount step once the donation left the phone.
    expect(p.navigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false })
    fireEvent.press(getByTestId('EarthquakeDonationReview/ViewActivity'))
    expect(goToActivity).toHaveBeenCalled()
    fireEvent.press(getByTestId('EarthquakeDonationReview/Done'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('shows the sending state while the flow runs', () => {
    mockPrepare = { result: { type: 'possible' }, loading: false, failed: false }
    const { getByTestId, store, rerender } = renderWithStore(
      <EarthquakeDonationReviewScreen {...props()} />
    )
    fireEvent.press(getByTestId('EarthquakeDonationReview/Donate'))
    mockFlow = { status: 'submitting' }
    rerender(
      <Provider store={store}>
        <EarthquakeDonationReviewScreen {...props()} />
      </Provider>
    )
    expect(getByTestId('EarthquakeDonationReview/Sending')).toBeTruthy()
  })
})

describe('EarthquakeDonationSuccessScreen', () => {
  it('thanks with amount and total and goes home', () => {
    const props = getMockStackScreenProps(Screens.EarthquakeDonationSuccessScreen, {
      amountWhole: '20000',
      transactionHash: '0xabc',
      networkId: 'celo-mainnet',
    } as any)
    const { getByText, getByTestId } = renderWithStore(
      <EarthquakeDonationSuccessScreen {...props} />
    )
    expect(getByText('earthquakeDonationSuccess.title, {"amount":"COP$20.000"}')).toBeTruthy()
    expect(getByText('earthquakeDonationSuccess.subtitle, {"total":"COP$30,000"}')).toBeTruthy()
    fireEvent.press(getByTestId('EarthquakeDonationSuccess/Done'))
    expect(navigateHome).toHaveBeenCalled()
    fireEvent.press(getByTestId('EarthquakeDonationSuccess/ViewActivity'))
    expect(goToActivity).toHaveBeenCalled()
  })
})
