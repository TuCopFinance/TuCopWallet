import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import { AppUpdateContext } from 'src/app/AppUpdateContext'
import SystemNotices, { HomeNotice } from 'src/home/SystemNotices'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { NetworkId } from 'src/transactions/types'
import { navigateToAppStore, UpdateCheckResult } from 'src/utils/appUpdateChecker'
import { createMockStore } from 'test/utils'

jest.mock('src/utils/appUpdateChecker', () => ({
  navigateToAppStore: jest.fn(() => Promise.resolve()),
}))

const staleFlow = {
  transactionInFlight: {
    byFlow: {
      'flow-1': {
        flowId: 'flow-1',
        flowKind: 'dollarsSpend' as const,
        steps: 3,
        currentStep: 1,
        status: 'progress' as const,
        preparedTransactions: [],
        networkId: NetworkId['celo-mainnet'],
        retryCount: 0,
        startedAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
      },
    },
  },
}

function renderNotices({
  state = {},
  notice,
  updateInfo = null,
  onDismissNotice = jest.fn(),
}: {
  state?: Parameters<typeof createMockStore>[0]
  notice?: HomeNotice
  updateInfo?: UpdateCheckResult | null
  onDismissNotice?: () => void
}) {
  return render(
    <Provider store={createMockStore(state)}>
      <AppUpdateContext.Provider value={updateInfo}>
        <SystemNotices notice={notice} onDismissNotice={onDismissNotice} />
      </AppUpdateContext.Provider>
    </Provider>
  )
}

describe('SystemNotices', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('renders nothing when there is nothing to say', () => {
    const { queryByTestId } = renderNotices({})
    expect(queryByTestId('SystemNotices')).toBeNull()
  })

  it('shows a send stuck for more than a day first, with a link to Activity', () => {
    const { getByTestId, toJSON } = renderNotices({
      state: staleFlow,
      notice: 'invalidLink',
    })
    const tree = JSON.stringify(toJSON())
    const positions = ['StaleSend', 'InvalidLink'].map((id) =>
      tree.indexOf(`"SystemNotices/${id}"`)
    )
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)

    fireEvent.press(getByTestId('SystemNotices/StaleSend/systemNotices.seeActivity'))
    expect(navigate).toHaveBeenCalledWith(Screens.TabActivity)
  })

  it('lets the invalid link notice be closed', () => {
    const onDismissNotice = jest.fn()
    const { getByText } = renderNotices({ notice: 'invalidLink', onDismissNotice })
    expect(getByText('systemNotices.invalidLink.title')).toBeTruthy()
    fireEvent.press(getByText('close'))
    expect(onDismissNotice).toHaveBeenCalled()
  })

  it('shows the ramp failure notice', () => {
    const { getByText } = renderNotices({ notice: 'rampFailed' })
    expect(getByText('systemNotices.rampFailed.title')).toBeTruthy()
    fireEvent.press(getByText('systemNotices.seeActivity'))
    expect(navigate).toHaveBeenCalledWith(Screens.TabActivity)
  })

  it('says that connecting apps is off', () => {
    const onDismissNotice = jest.fn()
    const { getByText } = renderNotices({ notice: 'connectionsOff', onDismissNotice })
    expect(getByText('systemNotices.connectionsOff.title')).toBeTruthy()
    fireEvent.press(getByText('close'))
    expect(onDismissNotice).toHaveBeenCalled()
  })

  it('offers an optional update but not a forced one', () => {
    const optional = renderNotices({
      updateInfo: { hasUpdate: true, isForced: false, currentVersion: '1.0.0' },
    })
    fireEvent.press(optional.getByText('update'))
    expect(navigateToAppStore).toHaveBeenCalled()

    const forced = renderNotices({
      updateInfo: { hasUpdate: true, isForced: true, currentVersion: '1.0.0' },
    })
    expect(forced.queryByTestId('SystemNotices/Update')).toBeNull()
  })
})
