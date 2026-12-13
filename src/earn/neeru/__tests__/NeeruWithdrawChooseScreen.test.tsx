import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import NeeruWithdrawChooseScreen from 'src/earn/neeru/NeeruWithdrawChooseScreen'
import { initialState as initialNeeruState } from 'src/earn/neeru/slice'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { NetworkId } from 'src/transactions/types'
import { createMockStore } from 'test/utils'
import { mockEarnPositions, mockTokenBalances } from 'test/values'

jest.mock('src/navigator/NavigationService', () => ({ navigate: jest.fn() }))

const pool = {
  ...mockEarnPositions[0],
  appId: 'neeru-vaults',
  positionId: 'celo-mainnet:0x988af5977201a0e988f2c75ea952532f6beb5082:category-0',
  networkId: NetworkId['celo-mainnet'],
}

const position = (positionId: string, startTs: number): NeeruIndividualPosition => ({
  positionId,
  category: 0,
  categoryLabel: 'Flexible',
  amount: '10000',
  accruedInterest: '50',
  rateValue: '1',
  monthlyRatePercentage: 0.76,
  startTs,
  endTs: 0,
  depositBlock: 0,
  depositTxHash: '0x' + 'b'.repeat(64),
  renewedFromPositionId: null,
  currentPayoutIfClosed: {
    amount: '10000',
    interest: '50',
    penaltyBps: 0,
    interestAfterPenalty: '50',
    total: '10050',
    isEarly: false,
  },
})

describe('NeeruWithdrawChooseScreen', () => {
  it('lists the Flexible positions oldest first and opens the tapped one', () => {
    const newer = position('2', 2000)
    const older = position('1', 1000)
    const store = createMockStore({
      tokens: { tokenBalances: mockTokenBalances },
      neeru: { ...initialNeeruState, positions: [newer, older], fetchStatus: 'success' },
    } as any)
    const navigation = { setOptions: jest.fn() }
    const { getAllByTestId, getByTestId, getByText } = render(
      <Provider store={store}>
        <NeeruWithdrawChooseScreen
          route={{ params: { pool } } as any}
          navigation={navigation as any}
        />
      </Provider>
    )
    expect(navigation.setOptions).toHaveBeenCalledWith({
      headerTitle: 'earnFlow.withdrawStep.title',
    })
    expect(getByText('earnFlow.withdrawStep.whichQuestion')).toBeTruthy()
    expect(getAllByTestId(/^NeeruVaultDetail\/Position\/\d+$/).map((n) => n.props.testID)).toEqual([
      'NeeruVaultDetail/Position/1',
      'NeeruVaultDetail/Position/2',
    ])
    fireEvent.press(getByTestId('NeeruVaultDetail/Position/2'))
    expect(navigate).toHaveBeenCalledWith(Screens.NeeruManagePosition, { position: newer, pool })
  })
})
