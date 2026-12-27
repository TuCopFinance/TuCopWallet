import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { registerBridgeRampDestination } from 'src/bridgeramp/saga'
import WithdrawAddBreBKey from 'src/fiatExchanges/WithdrawAddBreBKey'
import { WithdrawDraft } from 'src/fiatExchanges/withdrawDraft'
import { popToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')

const draft: WithdrawDraft = { currency: 'pesos', amount: '150000' }
const KEY = '3001234567'

const verifiedParty = {
  id: 'pty_1',
  type: 'individual',
  status: { kyc: 'approved', tos: 'accepted', endorsements: [{ name: 'cop', status: 'approved' }] },
  restricted: false,
  created_at: '',
  updated_at: '',
}

function dest(id: string, status: string, rejection_reason: string | null = null) {
  return {
    id,
    ownership: 'first_party',
    rail: 'bre_b',
    status,
    key_masked: '****4567',
    owner_name: null,
    holder: { name: 'ANA PEREZ', bank: 'Bancolombia', document_last4: '4821' },
    rejection_reason,
    verified_at: '',
    confirmed_at: null,
    created_at: '',
    updated_at: '',
  }
}

function store(
  registering: { destinationId: string | null; status: string },
  items: any[] = [],
  party: any = verifiedParty
) {
  return createMockStore({
    bridgeramp: {
      party: { value: party },
      destinations: { status: 'loaded', items, errorCode: null, registering },
    },
    tucopramp: { userProfile: { full_name: 'Ana Perez' } },
  } as any)
}

const props = getMockStackScreenProps(Screens.WithdrawAddBreBKey, { draft })

function screen(s: ReturnType<typeof store>) {
  return (
    <Provider store={s}>
      <WithdrawAddBreBKey {...props} />
    </Provider>
  )
}

describe('WithdrawAddBreBKey', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) => gate === StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP)
  })

  it('rejects a key with a bad format without calling the service', () => {
    const s = store({ destinationId: null, status: 'idle' })
    const { getByTestId } = render(screen(s))
    fireEvent.changeText(getByTestId('WithdrawAddBreBKey/Input'), '12')
    fireEvent.press(getByTestId('WithdrawAddBreBKey/Submit'))
    expect(getByTestId('WithdrawAddBreBKey/Error')).toHaveTextContent('tucopramp.breBKeyInvalid')
    expect(s.getActions()).toEqual([])
  })

  it('verifies the key and goes back with it selected', () => {
    // A key verified earlier must not be taken for the new one.
    const old = dest('dst_old', 'verified')
    const s = store({ destinationId: 'dst_old', status: 'idle' }, [old])
    const { getByTestId, rerender } = render(screen(s))
    fireEvent.changeText(getByTestId('WithdrawAddBreBKey/Input'), KEY)
    fireEvent.press(getByTestId('WithdrawAddBreBKey/Submit'))
    expect(s.getActions()[0]).toMatchObject({
      type: registerBridgeRampDestination.type,
      payload: { breBKey: KEY },
    })
    expect(popToScreen).not.toHaveBeenCalled()

    rerender(screen(store({ destinationId: null, status: 'pending' }, [old])))
    expect(getByTestId('WithdrawAddBreBKey/Verifying')).toBeTruthy()

    rerender(
      screen(
        store({ destinationId: 'dst_new', status: 'idle' }, [dest('dst_new', 'verified'), old])
      )
    )
    expect(popToScreen).toHaveBeenCalledWith(Screens.WithdrawDestination, {
      addNew: false,
      draft,
      added: {
        kind: 'direct_key',
        destinationId: 'dst_new',
        keyMasked: '****4567',
        bankName: 'Bancolombia',
      },
    })
  })

  it('says whose name the key must be in when the holder does not match', () => {
    const s = store({ destinationId: null, status: 'idle' })
    const { getByTestId, rerender } = render(screen(s))
    fireEvent.changeText(getByTestId('WithdrawAddBreBKey/Input'), KEY)
    fireEvent.press(getByTestId('WithdrawAddBreBKey/Submit'))
    rerender(screen(store({ destinationId: null, status: 'pending' })))
    rerender(
      screen(
        store({ destinationId: 'dst_2', status: 'idle' }, [
          dest('dst_2', 'rejected', 'holder_name_mismatch'),
        ])
      )
    )
    expect(getByTestId('WithdrawAddBreBKey/Error')).toHaveTextContent(
      /rampWithdraw\.key\.notYoursNamed/
    )
    expect(popToScreen).not.toHaveBeenCalled()
  })

  it('keeps an unchecked key in the draft when there is no verified identity', () => {
    const s = store({ destinationId: null, status: 'idle' }, [], null)
    const { getByTestId } = render(screen(s))
    expect(getByTestId('WithdrawAddBreBKey/Unverified')).toBeTruthy()
    fireEvent.changeText(getByTestId('WithdrawAddBreBKey/Input'), KEY)
    fireEvent.press(getByTestId('WithdrawAddBreBKey/Submit'))
    expect(s.getActions()).toEqual([])
    expect(popToScreen).toHaveBeenCalledWith(Screens.WithdrawDestination, {
      addNew: false,
      draft,
      added: { kind: 'p2p_key', key: KEY, bankName: null },
    })
  })
})
