import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import type { InFlightDescriptor } from 'src/lib/useTransactionInFlight/types'
import { navigateClearingStack, navigateHome, replace } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import SendStatus from 'src/send/SendStatus'
import { getDynamicConfigParams } from 'src/statsig'
import useBackHandler from 'src/utils/useBackHandler'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockCusdTokenId, mockNavigation } from 'test/values'

jest.mock('src/statsig')
jest.mock('src/utils/useBackHandler')

const STARTED_AT = 1_700_000_000_000

function flow(overrides: Partial<InFlightDescriptor> = {}): InFlightDescriptor {
  return {
    flowId: 'send-1',
    flowKind: 'send',
    steps: 1,
    currentStep: 0,
    status: 'submitting',
    preparedTransactions: [],
    networkId: 'celo-mainnet' as InFlightDescriptor['networkId'],
    retryCount: 0,
    startedAt: STARTED_AT + 10,
    ...overrides,
  }
}

function renderScreen({
  flows = [] as InFlightDescriptor[],
  isSending = true,
  recipientName = 'Mama' as string | null,
} = {}) {
  const store = createMockStore({
    send: { isSending },
    transactionInFlight: {
      // The error class carries an unknown raw error, which RecursivePartial rejects.
      byFlow: Object.fromEntries(flows.map((f) => [f.flowId, f])) as any,
    },
  })
  const props = getMockStackScreenProps(Screens.SendStatus, {
    tokenId: mockCusdTokenId,
    amount: '20',
    recipientName: recipientName ?? undefined,
    startedAt: STARTED_AT,
  })
  const tree = render(
    <Provider store={store}>
      <SendStatus {...props} />
    </Provider>
  )
  return { store, props, ...tree }
}

function lastBackHandler() {
  const calls = jest.mocked(useBackHandler).mock.calls
  return calls[calls.length - 1][0]
}

describe('SendStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers({ now: STARTED_AT + 1000 })
    jest.mocked(getDynamicConfigParams).mockReturnValue({ default: 15, cico: 30 } as any)
  })

  it('shows sending with the recipient name and blocks back', () => {
    const { getByTestId } = renderScreen({ flows: [flow()] })
    expect(getByTestId('SendStatus/Sending')).toHaveTextContent(/sendFlow.status.sending/)
    expect(getByTestId('SendStatus/Sending')).toHaveTextContent(/Mama/)
    expect(lastBackHandler()()).toBe(true)
    expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false })
  })

  it('shows sending without a name', () => {
    const { getByTestId } = renderScreen({ flows: [flow()], recipientName: null })
    expect(getByTestId('SendStatus/Sending')).toHaveTextContent(/sendFlow.status.sendingNoName/)
  })

  it('ignores send flows started before this send', () => {
    const { getByTestId } = renderScreen({
      flows: [flow({ startedAt: STARTED_AT - 1, status: 'failed' })],
    })
    expect(getByTestId('SendStatus/Sending')).toBeTruthy()
  })

  it.each([
    ['connectivity', 'sendFlow.failed.bodyOffline'],
    ['rpc-timeout', 'sendFlow.failed.bodyOffline'],
    ['revert', 'sendFlow.failed.bodyReverted'],
    ['unknown', 'sendFlow.failed.body'],
  ] as const)('shows the failure for %s', (kind, bodyKey) => {
    const { getByTestId } = renderScreen({
      isSending: false,
      flows: [
        flow({
          status: 'failed',
          lastErrorClass: { kind, message: 'x', retryable: true },
        }),
      ],
    })
    expect(getByTestId('SendStatus/Failed')).toHaveTextContent(new RegExp(`${bodyKey}$`))
    expect(lastBackHandler()()).toBe(false)
  })

  it('retry goes back to the review and cancel goes home', () => {
    const { getByTestId } = renderScreen({ isSending: false, flows: [flow({ status: 'failed' })] })
    fireEvent.press(getByTestId('SendStatus/Retry'))
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1)
    fireEvent.press(getByTestId('SendStatus/Cancel'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('shows the failure when the send ended before it started', () => {
    const { getByTestId } = renderScreen({ isSending: false })
    expect(getByTestId('SendStatus/Failed')).toBeTruthy()
  })

  it('goes back to the review when the PIN is cancelled', () => {
    const { rerender, props } = renderScreen({ flows: [flow()] })
    expect(mockNavigation.goBack).not.toHaveBeenCalled()
    const emptied = createMockStore({
      send: { isSending: false },
      transactionInFlight: { byFlow: {} },
    })
    rerender(
      <Provider store={emptied}>
        <SendStatus {...props} />
      </Provider>
    )
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1)
  })

  it('shows the stuck state after the network timeout and sends back home', async () => {
    const { getByTestId, queryByTestId } = renderScreen({
      flows: [flow({ status: 'pending-confirmation' })],
    })
    expect(queryByTestId('SendStatus/Stuck')).toBeFalsy()

    await act(async () => {
      jest.advanceTimersByTime(15_000)
    })

    expect(getByTestId('SendStatus/Stuck')).toHaveTextContent(/sendFlow.pending.dontResend/)
    expect(lastBackHandler()()).toBe(true)
    expect(navigateHome).toHaveBeenCalledTimes(1)

    fireEvent.press(getByTestId('SendStatus/ViewTx'))
    expect(navigateClearingStack).toHaveBeenCalledWith(Screens.TabNavigator, {
      initialScreen: Screens.TabActivity,
    })
  })

  it('shows stuck with no retry as soon as the receipt wait fails after broadcast', () => {
    const { getByTestId, queryByTestId } = renderScreen({
      isSending: false,
      flows: [
        flow({
          status: 'pending-confirmation',
          pollContext: { hash: '0xabc', receiptWaitFailed: true },
        }),
      ],
    })
    expect(getByTestId('SendStatus/Stuck')).toBeTruthy()
    expect(queryByTestId('SendStatus/Retry')).toBeFalsy()
    expect(queryByTestId('SendStatus/Failed')).toBeFalsy()
  })

  it.each(['connectivity', 'rpc-timeout', 'unknown'] as const)(
    'never offers retry for a broadcast send that ended with %s',
    (kind) => {
      const { getByTestId, queryByTestId } = renderScreen({
        isSending: false,
        flows: [
          flow({
            status: 'failed',
            pollContext: { hash: '0xabc' },
            lastErrorClass: { kind, message: 'x', retryable: true },
          }),
        ],
      })
      expect(getByTestId('SendStatus/Stuck')).toBeTruthy()
      expect(queryByTestId('SendStatus/Retry')).toBeFalsy()
    }
  )

  it('shows the failure with retry for a reverted broadcast send', () => {
    const { getByTestId } = renderScreen({
      isSending: false,
      flows: [
        flow({
          status: 'failed',
          pollContext: { hash: '0xabc' },
          lastErrorClass: { kind: 'revert', message: 'x', retryable: false },
        }),
      ],
    })
    expect(getByTestId('SendStatus/Failed')).toHaveTextContent(/sendFlow.failed.bodyReverted$/)
    expect(getByTestId('SendStatus/Retry')).toBeTruthy()
  })

  it('goes to the success screen when a send with a failed receipt wait confirms later', () => {
    const successParams = {
      fromTokenId: mockCusdTokenId,
      toTokenId: mockCusdTokenId,
      fromAmount: '20',
      toAmount: '20',
      transactionHash: '0xabc',
      networkId: 'celo-mainnet',
      type: 'send',
    }
    renderScreen({
      isSending: false,
      flows: [
        flow({
          status: 'succeeded',
          pollContext: { hash: '0xabc', receiptWaitFailed: false, successParams },
        }),
      ],
    })
    expect(replace).toHaveBeenCalledWith(Screens.TransactionSuccessScreen, successParams)
  })

  it('does not jump to success on a normal send', () => {
    renderScreen({
      isSending: false,
      flows: [flow({ status: 'succeeded', pollContext: { hash: '0xabc' } })],
    })
    expect(replace).not.toHaveBeenCalled()
  })
})
