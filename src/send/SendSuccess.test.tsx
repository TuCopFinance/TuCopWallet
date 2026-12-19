import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { navigate, navigateClearingStack, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import SendSuccess from 'src/send/SendSuccess'
import useBackHandler from 'src/utils/useBackHandler'
import { createMockStore } from 'test/utils'
import { mockAccount2, mockCusdTokenId } from 'test/values'

jest.mock('src/utils/useBackHandler')

const HASH = '0xabc'

function renderScreen({
  recipientName,
  saved = [],
}: {
  recipientName?: string
  saved?: Array<{ address: string; name: string; savedAt: number }>
} = {}) {
  const store = createMockStore({
    send: { savedRecipients: saved },
  })
  return render(
    <Provider store={store}>
      <SendSuccess
        tokenId={mockCusdTokenId}
        amount="20"
        transactionHash={HASH}
        recipientAddress={mockAccount2}
        recipientName={recipientName}
      />
    </Provider>
  )
}

describe('SendSuccess', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('names the recipient and does not offer to save a named one', () => {
    const { getByTestId, queryByTestId } = renderScreen({ recipientName: 'Mama' })
    expect(getByTestId('SendSuccess')).toHaveTextContent(/sendFlow.success.title/)
    expect(getByTestId('SendSuccess')).toHaveTextContent(/Mama/)
    expect(queryByTestId('SendSuccess/SaveName')).toBeFalsy()
  })

  it('offers to save an unnamed address', () => {
    const { getByTestId } = renderScreen()
    expect(getByTestId('SendSuccess')).toHaveTextContent(/sendFlow.success.bodyNoName/)
    expect(getByTestId('SendSuccess/SaveName')).toBeTruthy()
  })

  it('uses the saved name of an address', () => {
    const { getByTestId, queryByTestId } = renderScreen({
      saved: [{ address: mockAccount2.toLowerCase(), name: 'Tienda', savedAt: 1 }],
    })
    expect(getByTestId('SendSuccess')).toHaveTextContent(/Tienda/)
    expect(queryByTestId('SendSuccess/SaveName')).toBeFalsy()
  })

  it('done and back go home', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('SendSuccess/Done'))
    expect(navigateHome).toHaveBeenCalledTimes(1)
    const calls = jest.mocked(useBackHandler).mock.calls
    expect(calls[calls.length - 1][0]()).toBe(true)
    expect(navigateHome).toHaveBeenCalledTimes(2)
  })

  it('opens the activity when the movement is not in the feed yet', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('SendSuccess/ViewTx'))
    expect(navigate).not.toHaveBeenCalledWith(Screens.TransactionDetailsScreen, expect.anything())
    expect(navigateClearingStack).toHaveBeenCalledWith(Screens.TabNavigator, {
      initialScreen: Screens.TabActivity,
    })
  })
})
