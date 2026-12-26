import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { fetchBridgeRampDestinations } from 'src/bridgeramp/saga'
import WithdrawDestination from 'src/fiatExchanges/WithdrawDestination'
import { useRampUnlock } from 'src/fiatExchanges/useRampUnlock'
import { WithdrawDestinationChoice, WithdrawDraft } from 'src/fiatExchanges/withdrawDraft'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { fetchBanks } from 'src/tucopramp/saga'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/fiatExchanges/useRampUnlock')

const retryUnlock = jest.fn()
function setUnlock(status: 'checking' | 'unlocked' | 'cancelled') {
  jest.mocked(useRampUnlock).mockReturnValue({ status, retry: retryUnlock })
}

const verifiedParty = {
  id: 'pty_1',
  type: 'individual',
  status: { kyc: 'approved', tos: 'accepted', endorsements: [{ name: 'cop', status: 'approved' }] },
  restricted: false,
  created_at: '',
  updated_at: '',
}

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
  params: { draft: WithdrawDraft; added?: WithdrawDestinationChoice; addNew?: boolean },
  profiles: any[] = [],
  party: any = null
) {
  const store = createMockStore({
    bridgeramp: { party: { value: party } },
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
    setUnlock('unlocked')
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

  it('reads the saved keys only after the PIN check', () => {
    setUnlock('checking')
    const { store } = renderScreen({ draft: pesos }, [], verifiedParty)
    expect(store.getActions()).not.toContainEqual(fetchBridgeRampDestinations())
    setUnlock('unlocked')
    const second = renderScreen({ draft: pesos }, [], verifiedParty)
    expect(second.store.getActions()).toContainEqual(fetchBridgeRampDestinations())
  })

  it('shows the cancelled PIN state, asks again or goes home', () => {
    setUnlock('cancelled')
    const { getByTestId } = renderScreen({ draft: pesos })
    fireEvent.press(getByTestId('WithdrawDestination/PinCancelled/EnterPin'))
    expect(retryUnlock).toHaveBeenCalled()
    fireEvent.press(getByTestId('WithdrawDestination/PinCancelled/Home'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('pays dollars only to keys', () => {
    const { getByTestId, queryByTestId } = renderScreen({ draft: dollars }, [
      keyProfile,
      accountProfile,
    ])
    expect(getByTestId('WithdrawDestination/Saved/key:@juanaperez')).toBeTruthy()
    expect(queryByTestId('WithdrawDestination/Saved/account:007:1234567890')).toBeNull()
    // From Dollars the single add link goes straight to a new key.
    fireEvent.press(getByTestId('WithdrawDestination/AddNew'))
    expect(navigate).toHaveBeenCalledWith(Screens.WithdrawAddBreBKey, { draft: dollars })
  })

  it('adds a key or an account from one link, and says an account is only for P2P TuCOP', () => {
    const { getByTestId, getByText } = renderScreen({ draft: pesos }, [keyProfile, accountProfile])
    expect(getByText('rampWithdraw.dest.accountSubOnlyP2P')).toBeTruthy()
    fireEvent.press(getByTestId('WithdrawDestination/AddNew'))
    expect(navigate).toHaveBeenCalledWith(Screens.WithdrawDestination, {
      draft: pesos,
      addNew: true,
    })
    const choice = renderScreen({ draft: pesos, addNew: true }, [keyProfile])
    expect(choice.getByTestId('WithdrawDestination/MyKey')).toBeTruthy()
    expect(choice.getByTestId('WithdrawDestination/MyAccount')).toHaveTextContent(
      /rampWithdraw\.dest\.myAccountOnlyP2P/
    )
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
