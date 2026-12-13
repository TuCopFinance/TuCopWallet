import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { fetchBridgeRampDestinations } from 'src/bridgeramp/saga'
import WithdrawDestination from 'src/fiatExchanges/WithdrawDestination'
import { WithdrawDestinationChoice, WithdrawDraft } from 'src/fiatExchanges/withdrawDraft'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { fetchBanks } from 'src/tucopramp/saga'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')

const pesos: WithdrawDraft = { currency: 'pesos', amount: '150000' }
const dollars: WithdrawDraft = { currency: 'dollars', amount: '60' }

const keyProfile = {
  method: 'bre_b_key',
  bre_b_key: '@juanaperez',
  bank_code: null,
  bank_account_type: null,
  bank_account_number: null,
  full_name: 'Juana',
  cedula: '1',
  email: 'j@example.com',
  lastUsedAt: 2,
}
const accountProfile = {
  ...keyProfile,
  method: 'bank_account',
  bre_b_key: null,
  bank_code: '007',
  bank_account_type: 'savings',
  bank_account_number: '1234567890',
  lastUsedAt: 1,
}

function enableGates(gates: StatsigFeatureGates[]) {
  jest.mocked(getFeatureGate).mockImplementation((gate) => gates.includes(gate))
}

function renderScreen(
  params: { draft: WithdrawDraft; added?: WithdrawDestinationChoice },
  profiles: any[] = []
) {
  const store = createMockStore({
    tucopramp: {
      banks: [{ code: '007', display_name: 'Banco Siete', supported_account_types: ['savings'] }],
      offramp: { savedPayoutProfiles: profiles },
    },
  } as any)
  const props = getMockStackScreenProps(Screens.WithdrawDestination, params)
  const result = render(
    <Provider store={store}>
      <WithdrawDestination {...props} />
    </Provider>
  )
  return { ...result, store }
}

describe('WithdrawDestination', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    enableGates([
      StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
      StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
    ])
  })

  it('offers a key or an account when nothing is saved, and reads no keys without a verified party', () => {
    const { getByTestId, store } = renderScreen({ draft: pesos })
    expect(store.getActions()).toContainEqual(fetchBanks())
    expect(store.getActions()).not.toContainEqual(fetchBridgeRampDestinations())
    fireEvent.press(getByTestId('WithdrawDestination/MyKey'))
    expect(navigate).toHaveBeenCalledWith(Screens.WithdrawAddBreBKey, { draft: pesos })
    fireEvent.press(getByTestId('WithdrawDestination/MyAccount'))
    expect(navigate).toHaveBeenCalledWith(Screens.WithdrawBankAccount, {
      draft: pesos,
      step: 'bank',
    })
  })

  it('pays dollars only to keys', () => {
    const { getByTestId, queryByTestId } = renderScreen({ draft: dollars }, [
      keyProfile,
      accountProfile,
    ])
    expect(getByTestId('WithdrawDestination/Saved/key:@juanaperez')).toBeTruthy()
    expect(queryByTestId('WithdrawDestination/Saved/account:007:1234567890')).toBeNull()
    expect(queryByTestId('WithdrawDestination/AddAccount')).toBeNull()
  })

  it('shows saved keys masked and continues with the selected one', () => {
    const { getByTestId, getByText, queryByText } = renderScreen({ draft: pesos }, [
      keyProfile,
      accountProfile,
    ])
    expect(getByText('@ju***ez')).toBeTruthy()
    expect(queryByText('@juanaperez')).toBeNull()
    fireEvent.press(getByTestId('WithdrawDestination/Saved/account:007:1234567890'))
    fireEvent.press(getByTestId('WithdrawDestination/Continue'))
    expect(navigate).toHaveBeenCalledWith(Screens.WithdrawMethod, {
      draft: {
        ...pesos,
        destination: {
          kind: 'p2p_account',
          bankCode: '007',
          bankName: 'Banco Siete',
          accountType: 'savings',
          accountNumber: '1234567890',
        },
      },
    })
  })

  it('preselects a destination just added', () => {
    const added: WithdrawDestinationChoice = { kind: 'p2p_key', key: '@nueva', bankName: null }
    const { getByTestId } = renderScreen({ draft: pesos, added }, [keyProfile])
    expect(getByTestId('WithdrawDestination/Saved/key:@nueva').props.accessibilityState).toEqual(
      expect.objectContaining({ checked: true })
    )
    fireEvent.press(getByTestId('WithdrawDestination/Continue'))
    expect(navigate).toHaveBeenCalledWith(Screens.WithdrawMethod, {
      draft: { ...pesos, destination: added },
    })
  })
})
