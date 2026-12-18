import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SendEvents } from 'src/analytics/Events'
import { SendOrigin } from 'src/analytics/types'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { consumePinPrompt, setNextPinPrompt } from 'src/pincode/pinPrompt'
import { RootState } from 'src/redux/reducers'
import SendConfirmation from 'src/send/SendConfirmation'
import { sendPayment } from 'src/send/actions'
import { usePrepareSendTransactions } from 'src/send/usePrepareSendTransactions'
import useBackHandler from 'src/utils/useBackHandler'
import { PreparedTransactionsPossible } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransaction } from 'src/viem/preparedTransactionSerialization'
import networkConfig from 'src/web3/networkConfig'
import { RecursivePartial, createMockStore, getMockStackScreenProps } from 'test/utils'
import {
  mockAccount,
  mockAddressRecipient,
  mockCeloTokenBalance,
  mockCeloTokenId,
  mockCusdTokenBalance,
  mockCusdTokenId,
  mockNavigation,
  mockPoofTokenId,
  mockTokenBalances,
  mockTokenTransactionData,
} from 'test/values'

jest.mock('src/web3/networkConfig', () => {
  const originalModule = jest.requireActual('src/web3/networkConfig')
  return {
    ...originalModule,
    __esModule: true,
    default: {
      ...originalModule.default,
      defaultNetworkId: 'celo-mainnet',
    },
  }
})
jest.mock('src/send/usePrepareSendTransactions')
jest.mock('src/utils/useBackHandler')
jest.mock('src/analytics/AppAnalytics')

const mockScreenProps = getMockStackScreenProps(Screens.SendConfirmation, {
  transactionData: {
    ...mockTokenTransactionData,
  },
  origin: SendOrigin.AppSendFlow,
  isFromScan: false,
})

const mockFeeCurrencies = [
  { ...mockCeloTokenBalance, priceUsd: new BigNumber('5'), lastKnownPriceUsd: new BigNumber('5') },
  mockCusdTokenBalance,
]

const mockTransaction = {
  from: '0xfrom',
  to: '0xto',
  data: '0xdata',
  gas: BigInt('1'.concat('0'.repeat(16))), // 0.01 CELO
  maxFeePerGas: BigInt(1),
  maxPriorityFeePerGas: undefined,
  _baseFeePerGas: BigInt(1),
} as const

const mockPrepareTransactionsResultPossible: PreparedTransactionsPossible = {
  type: 'possible',
  transactions: [mockTransaction],
  feeCurrency: mockFeeCurrencies[0],
}

type ScreenProps = NativeStackScreenProps<
  StackParamList,
  Screens.SendConfirmation | Screens.SendConfirmationModal
>

const originalCopmTokenId = networkConfig.copmTokenId

describe('SendConfirmation', () => {
  let mockUsePrepareSendTransactionsOutput: ReturnType<typeof usePrepareSendTransactions>

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    setNextPinPrompt(null)
    networkConfig.copmTokenId = originalCopmTokenId
    mockUsePrepareSendTransactionsOutput = {
      prepareTransactionsResult: mockPrepareTransactionsResultPossible,
      prepareTransactionLoading: false,
      refreshPreparedTransactions: jest.fn(),
      clearPreparedTransactions: jest.fn(),
      prepareTransactionError: undefined,
    }
    jest.mocked(usePrepareSendTransactions).mockReturnValue(mockUsePrepareSendTransactionsOutput)
  })

  afterAll(() => {
    networkConfig.copmTokenId = originalCopmTokenId
  })

  function renderScreen(
    storeOverrides: RecursivePartial<RootState> = {},
    screenProps?: ScreenProps
  ) {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockPoofTokenId]: mockTokenBalances[mockPoofTokenId],
          [mockCeloTokenId]: { ...mockTokenBalances[mockCeloTokenId], balance: '5', priceUsd: '5' },
          [mockCusdTokenId]: mockTokenBalances[mockCusdTokenId],
        },
      },
      ...storeOverrides,
    })

    const tree = render(
      <Provider store={store}>
        <SendConfirmation {...(screenProps ? screenProps : mockScreenProps)} />
      </Provider>
    )

    return {
      store,
      ...tree,
    }
  }

  it('prepares a transaction on load', () => {
    renderScreen()
    expect(mockUsePrepareSendTransactionsOutput.clearPreparedTransactions).toHaveBeenCalledWith()
    jest.advanceTimersByTime(300)
    expect(mockUsePrepareSendTransactionsOutput.refreshPreparedTransactions).toHaveBeenCalledTimes(
      1
    )
    expect(mockUsePrepareSendTransactionsOutput.refreshPreparedTransactions).toHaveBeenCalledWith({
      amount: mockTokenTransactionData.tokenAmount,
      token: mockCusdTokenBalance,
      recipientAddress: mockTokenTransactionData.recipient.address,
      walletAddress: mockAccount.toLowerCase(),
      feeCurrencies: mockFeeCurrencies,
    })
  })

  it('shows the dollar review with coin, network and fee, without a total', () => {
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('SendConfirmation/Amount')).toBeTruthy()
    expect(getByTestId('SendConfirmation/AmountLocal')).toHaveTextContent(/\u2248/)
    expect(getByTestId('SendConfirmation/Coin')).toBeTruthy()
    expect(getByTestId('SendConfirmation/Address')).toBeTruthy()
    expect(getByTestId('SendConfirmation/Fee')).toHaveTextContent(/\u2248/)
    expect(queryByTestId('SendConfirmation/Total')).toBeFalsy()
    expect(queryByTestId('SendConfirmation/FeeError')).toBeFalsy()
    expect(getByTestId('ConfirmButton')).toBeEnabled()
  })

  it('shows the total when the fee is paid in the sent coin', () => {
    mockUsePrepareSendTransactionsOutput.prepareTransactionsResult = {
      ...mockPrepareTransactionsResultPossible,
      // Fee paid in the sent token (as Pesos paying its own fee).
      feeCurrency: { ...mockCusdTokenBalance, isNative: true },
    }
    const { getByTestId } = renderScreen()
    expect(getByTestId('SendConfirmation/Total')).toHaveTextContent(/\u2248/)
  })

  it('hides coin, network and local amount when sending pesos', () => {
    networkConfig.copmTokenId = mockCusdTokenId
    const { queryByTestId, getByTestId } = renderScreen()
    expect(getByTestId('SendConfirmation/Amount')).toBeTruthy()
    expect(queryByTestId('SendConfirmation/AmountLocal')).toBeFalsy()
    expect(queryByTestId('SendConfirmation/Coin')).toBeFalsy()
  })

  it('names an unnamed recipient generically', () => {
    const screenProps = getMockStackScreenProps(Screens.SendConfirmation, {
      transactionData: {
        ...mockTokenTransactionData,
        recipient: { ...mockAddressRecipient, name: undefined },
      },
      origin: SendOrigin.AppSendFlow,
      isFromScan: false,
    })
    const { getByTestId } = renderScreen({}, screenProps)
    expect(getByTestId('SendConfirmation/RecipientName')).toHaveTextContent(
      /sendFlow.recipient.unnamed/
    )
  })

  it('shows a spinner and disables send while the fee is loading', () => {
    mockUsePrepareSendTransactionsOutput.prepareTransactionsResult = undefined
    mockUsePrepareSendTransactionsOutput.prepareTransactionLoading = true
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('SendConfirmation/FeeLoading')).toBeTruthy()
    expect(queryByTestId('SendConfirmation/Fee')).toBeFalsy()
    expect(getByTestId('ConfirmButton')).toBeDisabled()
  })

  it('offers a retry when the fee could not be calculated', () => {
    mockUsePrepareSendTransactionsOutput.prepareTransactionsResult = undefined
    mockUsePrepareSendTransactionsOutput.prepareTransactionError = new Error('rpc down')
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('SendConfirmation/FeeUnknown')).toBeTruthy()
    expect(getByTestId('SendConfirmation/FeeError')).toBeTruthy()
    expect(queryByTestId('ConfirmButton')).toBeFalsy()
    fireEvent.press(getByTestId('SendConfirmation/Retry'))
    expect(mockUsePrepareSendTransactionsOutput.refreshPreparedTransactions).toHaveBeenCalledTimes(
      1
    )
  })

  it('dispatches the payment and sets the PIN context when send is pressed', () => {
    const { store, getByTestId } = renderScreen({}, mockScreenProps)
    expect(store.getActions().length).toEqual(0)

    fireEvent.press(getByTestId('ConfirmButton'))

    const { inputAmount, tokenId, recipient } = mockTokenTransactionData
    expect(store.getActions()[0]).toEqual(
      sendPayment(
        inputAmount,
        tokenId,
        inputAmount.times(1.001),
        recipient,
        false,
        getSerializablePreparedTransaction(mockPrepareTransactionsResultPossible.transactions[0])
      )
    )
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      SendEvents.send_confirm_send,
      expect.objectContaining({ tokenId })
    )
    expect(consumePinPrompt()?.subtitle).toMatch(/sendFlow.pin.context/)
    expect(navigate).toHaveBeenCalledWith(Screens.SendStatus, {
      tokenId,
      amount: inputAmount.toString(),
      recipientName: recipient.name || undefined,
      startedAt: expect.any(Number),
    })
  })

  it('drops a stale PIN context when not sending', () => {
    setNextPinPrompt({ subtitle: 'stale' })
    renderScreen()
    expect(consumePinPrompt()).toBeNull()
  })

  it('cancel goes home', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('SendConfirmation/Cancel'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.send_cancel)
    expect(navigateHome).toHaveBeenCalled()
  })

  it('disables send and cancel while the payment is being sent', () => {
    const { getByTestId } = renderScreen({ send: { isSending: true } })
    expect(getByTestId('ConfirmButton')).toBeDisabled()
    expect(getByTestId('SendConfirmation/Cancel')).toBeDisabled()
  })

  it('blocks every way back while the payment is being sent', () => {
    renderScreen({ send: { isSending: true } })
    expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false })
    const calls = jest.mocked(useBackHandler).mock.calls
    expect(calls[calls.length - 1][0]()).toBe(true)
  })

  it('lets Android back leave before sending', () => {
    renderScreen()
    const calls = jest.mocked(useBackHandler).mock.calls
    expect(calls[calls.length - 1][0]()).toBe(false)
  })

  describe('amount from a scanned code', () => {
    const fromCodeProps = (name?: string) =>
      getMockStackScreenProps(Screens.SendConfirmation, {
        transactionData: {
          ...mockTokenTransactionData,
          recipient: { ...mockAddressRecipient, name },
        },
        origin: SendOrigin.AppSendFlow,
        isFromScan: true,
        amountFromCode: true,
      })

    it('shows no step label, the code body and only the address for an unsaved recipient', () => {
      const { getByText, queryByText, queryByTestId, getByTestId } = renderScreen(
        {},
        fromCodeProps()
      )
      expect(getByText('sendFlow.review.fromCode')).toBeTruthy()
      expect(queryByText('sendFlow.review.irreversible')).toBeFalsy()
      expect(queryByText(/rampProviders.badge.step/)).toBeFalsy()
      expect(queryByTestId('SendConfirmation/RecipientName')).toBeFalsy()
      expect(getByTestId('SendConfirmation/Address')).toBeTruthy()
    })

    it('opens the amount step prefilled from "Cambiar monto"', () => {
      const { getByTestId } = renderScreen({}, fromCodeProps('Mama'))
      expect(getByTestId('SendConfirmation/RecipientName')).toHaveTextContent('Mama')
      fireEvent.press(getByTestId('SendConfirmation/ChangeAmount'))
      expect(navigate).toHaveBeenCalledWith(Screens.SendEnterAmount, {
        recipient: { ...mockAddressRecipient, name: 'Mama' },
        isFromScan: true,
        origin: SendOrigin.AppSendFlow,
        defaultTokenIdOverride: mockTokenTransactionData.tokenId,
        forceTokenId: true,
        initialAmount: mockTokenTransactionData.tokenAmount.toString(),
      })
    })

    it('has no "Cambiar monto" on a normal review', () => {
      const { queryByTestId } = renderScreen()
      expect(queryByTestId('SendConfirmation/ChangeAmount')).toBeFalsy()
    })
  })
})
