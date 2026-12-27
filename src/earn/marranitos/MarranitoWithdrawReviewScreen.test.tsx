import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import MarranitoWithdrawReviewScreen from 'src/earn/marranitos/MarranitoWithdrawReviewScreen'
import { goToActivity, goToMyInvestments } from 'src/earn/resultNavigation'
import { Screens } from 'src/navigator/Screens'
import { unlockWallet } from 'src/tucopramp/unlock'
import useBackHandler from 'src/utils/useBackHandler'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { parseEther } from 'viem'

const mockWithdrawStake = jest.fn()
const mockChainTime = jest.fn()
const mockPayout = jest.fn()
jest.mock('src/earn/marranitos/MarranitosContract', () => {
  const actual = jest.requireActual('src/earn/marranitos/MarranitosContract')
  return {
    __esModule: true,
    MarranitoWithdrawError: actual.MarranitoWithdrawError,
    DEVELOPER_FEE_PERCENT: actual.DEVELOPER_FEE_PERCENT,
    default: {
      withdrawStake: (...args: unknown[]) => mockWithdrawStake(...args),
      chainTime: () => mockChainTime(),
      payout: (...args: unknown[]) => mockPayout(...args),
    },
  }
})
jest.mock('src/tucopramp/unlock', () => ({ unlockWallet: jest.fn() }))
jest.mock('src/utils/useBackHandler')
jest.mock('src/earn/resultNavigation', () => ({
  ...jest.requireActual('src/earn/resultNavigation'),
  goToMyInvestments: jest.fn(),
  goToActivity: jest.fn(),
}))

const mockLoadStakes = jest.fn()
let mockStakes: any[] = []
let mockStakesKnown = true
jest.mock('src/earn/useInvestments', () => ({
  useMarranitoStakes: () => ({
    stakes: mockStakes,
    stakesKnown: mockStakesKnown,
    stakesLoading: !mockStakesKnown,
    stakesError: false,
    loadStakes: mockLoadStakes,
  }),
}))

const { MarranitoWithdrawError } = jest.requireActual('src/earn/marranitos/MarranitosContract')

const DAY = BigInt(86400)
const now = () => BigInt(Math.floor(Date.now() / 1000))
const stake = (ended: boolean) => ({
  index: 2,
  amount: parseEther('50000'),
  duration: BigInt(30) * DAY,
  startTime: now() - BigInt(ended ? 40 : 10) * DAY,
  endTime: now() + (ended ? -BigInt(10) : BigInt(20)) * DAY,
  claimed: false,
})

function renderScreen() {
  const props = getMockStackScreenProps(Screens.MarranitoWithdrawReview, { stakeIndex: 2 })
  const utils = render(
    <Provider store={createMockStore({})}>
      <MarranitoWithdrawReviewScreen {...props} />
    </Provider>
  )
  return { ...utils, navigation: props.navigation }
}

async function renderReady() {
  const utils = renderScreen()
  await act(async () => undefined)
  return utils
}

const pressAndroidBack = () => {
  const calls = jest.mocked(useBackHandler).mock.calls
  return calls[calls.length - 1][0]()
}

describe('MarranitoWithdrawReviewScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockStakes = [stake(true)]
    mockStakesKnown = true
    jest.mocked(unlockWallet).mockResolvedValue(true)
    mockWithdrawStake.mockResolvedValue({ outcome: 'success' })
    mockChainTime.mockImplementation(() => Promise.resolve(now()))
    mockPayout.mockImplementation((s: { amount: bigint }) =>
      Promise.resolve(s.amount + parseEther('1000'))
    )
  })

  it('reviews an ended Marranito with its earnings after the fee', async () => {
    const { getByTestId, getByText, queryByTestId } = await renderReady()
    expect(getByText('earnFlow.marranito.reviewTitle')).toBeTruthy()
    expect(getByTestId('MarranitoWithdrawReview/Saved')).toHaveTextContent('COP$50.000')
    expect(getByTestId('MarranitoWithdrawReview/Earned')).toHaveTextContent(/COP\$1\.000/)
    expect(getByTestId('MarranitoWithdrawReview/Earned')).toHaveTextContent(/"percent":5/)
    expect(getByTestId('MarranitoWithdrawReview/Receive')).toHaveTextContent(/COP\$51\.000/)
    expect(getByText('earnFlow.marranito.started')).toBeTruthy()
    expect(getByText('earnFlow.marranito.ended')).toBeTruthy()
    expect(queryByTestId('MarranitoWithdrawReview/Locked')).toBeNull()
  })

  it('falls back to the saved amount when the earnings cannot be read', async () => {
    mockPayout.mockRejectedValue(new Error('rpc down'))
    const { getByTestId, queryByTestId } = await renderReady()
    expect(queryByTestId('MarranitoWithdrawReview/Earned')).toBeNull()
    expect(getByTestId('MarranitoWithdrawReview/Receive')).toHaveTextContent(/COP\$50\.000/)
    expect(getByTestId('MarranitoWithdrawReview/Receive')).toHaveTextContent(
      /earnFlow.marranito.plusEarningsSub/
    )
  })

  it('a running term cannot be withdrawn: shows the exit date, no CTA', async () => {
    mockStakes = [stake(false)]
    const { getByTestId, getByText, queryByTestId, navigation } = await renderReady()
    expect(getByText(/earnFlow.marranito.lockedTitle/)).toBeTruthy()
    expect(getByText('earnFlow.marranito.ends')).toBeTruthy()
    expect(queryByTestId('MarranitoWithdrawReview/CTA')).toBeNull()
    expect(queryByTestId('MarranitoWithdrawReview/Receive')).toBeNull()
    expect(mockPayout).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('MarranitoWithdrawReview/Locked'))
    expect(navigation.goBack).toHaveBeenCalled()
    expect(unlockWallet).not.toHaveBeenCalled()
    expect(mockWithdrawStake).not.toHaveBeenCalled()
  })

  it('stays on the review when the PIN is cancelled', async () => {
    jest.mocked(unlockWallet).mockResolvedValue(false)
    const { getByTestId } = await renderReady()
    await act(async () => {
      fireEvent.press(getByTestId('MarranitoWithdrawReview/CTA'))
    })
    expect(unlockWallet).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('pinReason.withdraw')
    )
    expect(mockWithdrawStake).not.toHaveBeenCalled()
    expect(getByTestId('MarranitoWithdrawReview/CTA')).toBeTruthy()
  })

  it('withdraws after the PIN and shows success in place', async () => {
    const { getByTestId, navigation } = await renderReady()
    await act(async () => {
      fireEvent.press(getByTestId('MarranitoWithdrawReview/CTA'))
    })
    expect(mockWithdrawStake).toHaveBeenCalledWith(2, expect.any(String))
    expect(getByTestId('MarranitoWithdrawReview/Success')).toHaveTextContent(/COP\$51\.000/)
    expect(getByTestId('MarranitoWithdrawReview/Success')).toHaveTextContent(
      /earnFlow.marranito.doneBody/
    )
    expect(mockLoadStakes).toHaveBeenCalledWith(true)
    expect(navigation.setOptions).toHaveBeenLastCalledWith({
      headerShown: false,
      gestureEnabled: false,
    })
    expect(pressAndroidBack()).toBe(true)
    expect(goToMyInvestments).toHaveBeenCalled()
    fireEvent.press(getByTestId('MarranitoWithdrawReview/ViewActivity'))
    expect(goToActivity).toHaveBeenCalled()
  })

  it('keeps the result after the stake leaves the list', async () => {
    const utils = await renderReady()
    await act(async () => {
      fireEvent.press(utils.getByTestId('MarranitoWithdrawReview/CTA'))
    })
    mockStakes = []
    utils.rerender(
      <Provider store={createMockStore({})}>
        <MarranitoWithdrawReviewScreen
          {...getMockStackScreenProps(Screens.MarranitoWithdrawReview, { stakeIndex: 2 })}
        />
      </Provider>
    )
    expect(utils.getByTestId('MarranitoWithdrawReview/Success')).toBeTruthy()
  })

  it('blocks back while sending', async () => {
    let resolve: (v: unknown) => void = () => undefined
    mockWithdrawStake.mockReturnValue(new Promise((r) => (resolve = r)))
    const { getByTestId } = await renderReady()
    await act(async () => {
      fireEvent.press(getByTestId('MarranitoWithdrawReview/CTA'))
    })
    expect(getByTestId('MarranitoWithdrawReview/Sending')).toBeTruthy()
    expect(pressAndroidBack()).toBe(true)
    expect(goToMyInvestments).not.toHaveBeenCalled()
    await act(async () => resolve({ outcome: 'pending' }))
    expect(getByTestId('MarranitoWithdrawReview/Pending')).toBeTruthy()
  })

  it('shows the already-withdrawn state', async () => {
    mockWithdrawStake.mockRejectedValue(new MarranitoWithdrawError('already_claimed'))
    const { getByTestId } = await renderReady()
    await act(async () => {
      fireEvent.press(getByTestId('MarranitoWithdrawReview/CTA'))
    })
    expect(getByTestId('MarranitoWithdrawReview/Already')).toBeTruthy()
  })

  it('on failure, retry sends again and cancel returns to the review', async () => {
    mockWithdrawStake.mockRejectedValueOnce(new MarranitoWithdrawError('failed'))
    const { getByTestId } = await renderReady()
    await act(async () => {
      fireEvent.press(getByTestId('MarranitoWithdrawReview/CTA'))
    })
    expect(getByTestId('MarranitoWithdrawReview/Error')).toHaveTextContent(
      /earnFlow.marranito.failBody/
    )
    expect(pressAndroidBack()).toBe(false)
    await act(async () => {
      fireEvent.press(getByTestId('MarranitoWithdrawReview/Retry'))
    })
    expect(mockWithdrawStake).toHaveBeenCalledTimes(2)
    expect(getByTestId('MarranitoWithdrawReview/Success')).toBeTruthy()
  })

  it('cancel on failure returns to the review', async () => {
    mockWithdrawStake.mockRejectedValueOnce(new Error('boom'))
    const { getByTestId } = await renderReady()
    await act(async () => {
      fireEvent.press(getByTestId('MarranitoWithdrawReview/CTA'))
    })
    fireEvent.press(getByTestId('MarranitoWithdrawReview/ResultCancel'))
    expect(getByTestId('MarranitoWithdrawReview/CTA')).toBeTruthy()
  })

  it('loads the stakes when they are unknown and says when the stake is gone', async () => {
    mockStakesKnown = false
    mockStakes = []
    const first = renderScreen()
    expect(first.getByTestId('MarranitoWithdrawReview/Loading')).toBeTruthy()
    expect(mockLoadStakes).toHaveBeenCalledWith(false)
    first.unmount()
    mockStakesKnown = true
    const second = renderScreen()
    await waitFor(() => expect(second.getByTestId('MarranitoWithdrawReview/NotFound')).toBeTruthy())
  })

  it('judges the term by the chain time, not the phone clock', async () => {
    // Phone says ended, chain says 3 days left: the Marranito is still locked.
    mockChainTime.mockResolvedValue(mockStakes[0].endTime - BigInt(3) * DAY)
    const { getByText, queryByTestId } = await renderReady()
    expect(getByText(/earnFlow.marranito.lockedTitle/)).toBeTruthy()
    expect(queryByTestId('MarranitoWithdrawReview/CTA')).toBeNull()
  })

  it('shows loading until the chain time and the earnings are known', async () => {
    mockChainTime.mockReturnValue(new Promise(() => undefined))
    const first = renderScreen()
    expect(first.getByTestId('MarranitoWithdrawReview/Loading')).toBeTruthy()
    expect(first.queryByTestId('MarranitoWithdrawReview/CTA')).toBeNull()
    first.unmount()
    mockChainTime.mockImplementation(() => Promise.resolve(now()))
    mockPayout.mockReturnValue(new Promise(() => undefined))
    const second = await renderReady()
    expect(second.getByTestId('MarranitoWithdrawReview/Loading')).toBeTruthy()
    expect(second.queryByTestId('MarranitoWithdrawReview/CTA')).toBeNull()
  })

  it('on still_locked shows the locked review using the chain time the withdraw read', async () => {
    const { getByTestId, getByText, queryByTestId } = await renderReady()
    // The screen's own chain-time read would fail; the error carries the time.
    mockChainTime.mockRejectedValue(new Error('rpc down'))
    mockWithdrawStake.mockRejectedValueOnce(
      new MarranitoWithdrawError('still_locked', mockStakes[0].endTime - BigInt(60))
    )
    await act(async () => {
      fireEvent.press(getByTestId('MarranitoWithdrawReview/CTA'))
    })
    expect(getByText(/earnFlow.marranito.lockedTitle/)).toBeTruthy()
    expect(queryByTestId('MarranitoWithdrawReview/CTA')).toBeNull()
    expect(mockChainTime).toHaveBeenCalledTimes(1)
  })
})
