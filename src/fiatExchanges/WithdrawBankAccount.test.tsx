import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import WithdrawBankAccount from 'src/fiatExchanges/WithdrawBankAccount'
import { WithdrawDraft } from 'src/fiatExchanges/withdrawDraft'
import { popToScreen, pushToStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { fetchBanks } from 'src/tucopramp/saga'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

const draft: WithdrawDraft = { currency: 'pesos', amount: '150000' }
const banks = [
  { code: '007', display_name: 'Banco Siete', supported_account_types: ['savings'] },
  { code: '051', display_name: 'Banco Cincuenta', supported_account_types: [] },
]

function renderStep(params: any, bankList: any = banks) {
  const store = createMockStore({
    tucopramp: { banks: bankList, userProfile: { full_name: 'Ana Perez' } },
  } as any)
  const props = getMockStackScreenProps(Screens.WithdrawBankAccount, { draft, ...params })
  const result = render(
    <Provider store={store}>
      <WithdrawBankAccount {...props} />
    </Provider>
  )
  return { ...result, store }
}

describe('WithdrawBankAccount', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('lists banks, filters them and opens the account type step', () => {
    const { getByTestId, queryByTestId, store } = renderStep({ step: 'bank' })
    expect(store.getActions()).toContainEqual(fetchBanks())
    fireEvent.changeText(getByTestId('SearchInput'), 'siete')
    expect(queryByTestId('WithdrawBankAccount/Bank/051')).toBeNull()
    fireEvent.press(getByTestId('WithdrawBankAccount/Bank/007'))
    expect(pushToStack).toHaveBeenCalledWith(Screens.WithdrawBankAccount, {
      draft,
      step: 'type',
      bankCode: '007',
      bankName: 'Banco Siete',
    })
  })

  it('shows an error with a retry when the banks never arrive', async () => {
    jest.useFakeTimers()
    const { getByTestId, queryByTestId } = renderStep({ step: 'bank' }, null)
    expect(getByTestId('WithdrawBankAccount/Loading')).toBeTruthy()
    expect(queryByTestId('WithdrawBankAccount/LoadError')).toBeNull()
    await act(async () => {
      jest.advanceTimersByTime(10_000)
    })
    expect(getByTestId('WithdrawBankAccount/LoadError')).toBeTruthy()
    jest.useRealTimers()
  })

  it('offers only the account types the bank supports', () => {
    const { getByTestId, queryByTestId } = renderStep({
      step: 'type',
      bankCode: '007',
      bankName: 'Banco Siete',
    })
    expect(queryByTestId('WithdrawBankAccount/Type/checking')).toBeNull()
    expect(getByTestId('WithdrawBankAccount/TypeContinue')).toBeDisabled()
    fireEvent.press(getByTestId('WithdrawBankAccount/Type/savings'))
    fireEvent.press(getByTestId('WithdrawBankAccount/TypeContinue'))
    expect(pushToStack).toHaveBeenCalledWith(Screens.WithdrawBankAccount, {
      draft,
      step: 'number',
      bankCode: '007',
      bankName: 'Banco Siete',
      accountType: 'savings',
    })
  })

  it('checks the number and goes back with the account selected', () => {
    const { getByTestId, queryByTestId } = renderStep({
      step: 'number',
      bankCode: '007',
      bankName: 'Banco Siete',
      accountType: 'savings',
    })
    expect(getByTestId('WithdrawBankAccount/Holder')).toHaveTextContent(/Ana Perez/)
    fireEvent.changeText(getByTestId('WithdrawBankAccount/Number'), '12')
    fireEvent(getByTestId('WithdrawBankAccount/Number'), 'blur')
    expect(getByTestId('WithdrawBankAccount/NumberError')).toBeTruthy()
    expect(getByTestId('WithdrawBankAccount/Save')).toBeDisabled()
    expect(popToScreen).not.toHaveBeenCalled()

    fireEvent.changeText(getByTestId('WithdrawBankAccount/Number'), '1234-5678 90')
    expect(queryByTestId('WithdrawBankAccount/NumberError')).toBeNull()
    fireEvent.press(getByTestId('WithdrawBankAccount/Save'))
    expect(popToScreen).toHaveBeenCalledWith(Screens.WithdrawDestination, {
      addNew: false,
      draft,
      added: {
        kind: 'p2p_account',
        bankCode: '007',
        bankName: 'Banco Siete',
        accountType: 'savings',
        accountNumber: '1234567890',
      },
    })
  })
})
