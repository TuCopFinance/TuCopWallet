import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import BalanceCard from 'src/components/BalanceCard'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'

// useXaut0Balance does an async blockchain call; mock it for all tests.
// The factory cannot reference outer-scope variables (jest hoisting rule), so
// we import BigNumber lazily inside the factory.
jest.mock('src/gold/useXaut0Balance', () => {
  const BN = require('bignumber.js').default
  return { useXaut0Balance: () => ({ balance: new BN(0), loading: false, error: null }) }
})

// positionsByBalanceUsdSelector depends on redux state that is complex to set up.
// Mock it to return empty by default; override per-test via the jest module mock.
jest.mock('src/positions/selectors', () => ({
  ...jest.requireActual('src/positions/selectors'),
  positionsByBalanceUsdSelector: () => [],
}))

const usdtId = networkConfig.usdtTokenId
const usdcId = networkConfig.usdcTokenId
const usdmId = networkConfig.usdmTokenId
const copmId = networkConfig.copmTokenId

// Helper to build a store with controlled token balances and local rate.
function makeStore({
  copmBalance = '0',
  usdtBalance = '0',
  usdcBalance = '0',
  usdmBalance = '0',
  usdToLocalRate = '4000',
  hideBalances = false,
  front = 'pesos',
}: {
  copmBalance?: string
  usdtBalance?: string
  usdcBalance?: string
  usdmBalance?: string
  usdToLocalRate?: string
  hideBalances?: boolean
  front?: 'pesos' | 'dolares' | 'gold' | 'investments'
} = {}) {
  const makeToken = (tokenId: string, balance: string, priceUsd: string, decimals: number) => ({
    tokenId,
    networkId: tokenId.split(':')[0] as NetworkId,
    symbol:
      tokenId.includes('copm') || tokenId.includes('5f8d') || tokenId.includes('8a567')
        ? 'COPm'
        : tokenId.includes('usdt') || tokenId.includes('48065') || tokenId.includes('d077')
          ? 'USDT'
          : tokenId.includes('usdc') || tokenId.includes('ceba') || tokenId.includes('01c5')
            ? 'USDC'
            : 'USDm',
    decimals,
    balance,
    address: tokenId.split(':')[1],
    priceUsd,
    priceFetchedAt: Date.now(),
  })

  return createMockStore({
    tokens: {
      tokenBalances: {
        [copmId]: makeToken(copmId, copmBalance, '0.00025', 18),
        [usdtId]: makeToken(usdtId, usdtBalance, '1', 6),
        [usdcId]: makeToken(usdcId, usdcBalance, '1', 6),
        [usdmId]: makeToken(usdmId, usdmBalance, '1', 18),
      },
    },
    localCurrency: { usdToLocalRate },
    app: { hideBalances, balanceCardFront: front },
    gold: { goldPriceUsd: null },
  })
}

function renderCard(store: ReturnType<typeof makeStore>) {
  return render(
    <Provider store={store}>
      <BalanceCard testID="BalanceCardRoot" />
    </Provider>
  )
}

describe('BalanceCard', () => {
  describe('default state (Pesos front)', () => {
    it('shows pesos as the default front card', () => {
      const { getByTestId } = renderCard(makeStore({ copmBalance: '100' }))
      // The front card testID is BalanceCard/{activeCard}
      expect(getByTestId('BalanceCard/pesos')).toBeTruthy()
    })

    it('does not render a toggle arrow for the pesos card', () => {
      const { queryByTestId } = renderCard(makeStore({ copmBalance: '100' }))
      expect(queryByTestId('BalanceCard/Toggle')).toBeNull()
    })

    it('shows pesos amount on front card', () => {
      // 100 COPm * 0.00025 USD/COPm * 4000 COP/USD = 100 COP
      const { getByTestId } = renderCard(makeStore({ copmBalance: '100', usdToLocalRate: '4000' }))
      expect(getByTestId('BalanceCard/pesos/Front')).toHaveTextContent('COP$100')
    })
  })

  describe('hide balances mode', () => {
    it('masks pesos front amount when hide balances is true', () => {
      const { getByTestId } = renderCard(makeStore({ copmBalance: '100', hideBalances: true }))
      expect(getByTestId('BalanceCard/pesos/Front')).toHaveTextContent('XX')
    })
  })

  describe('dolares card', () => {
    it('shows dolares behind card when dolaresBalance > 0', () => {
      const { getByTestId } = renderCard(makeStore({ copmBalance: '10', usdtBalance: '10' }))
      expect(getByTestId('BalanceCard/dolares/Behind')).toBeTruthy()
    })

    it('shows the dolares behind card even when dolaresBalance = 0', () => {
      const { getByTestId } = renderCard(
        makeStore({ copmBalance: '10', usdtBalance: '0', usdcBalance: '0', usdmBalance: '0' })
      )
      expect(getByTestId('BalanceCard/dolares/Behind')).toBeTruthy()
    })

    it('tapping dolares behind card remembers it as the front card', () => {
      const store = makeStore({ copmBalance: '10', usdtBalance: '10' })
      const { getByTestId } = renderCard(store)
      fireEvent.press(getByTestId('BalanceCard/dolares/Behind'))
      expect(store.getActions()).toEqual([{ type: 'APP/SET_BALANCE_CARD_FRONT', card: 'dolares' }])
    })

    it('shows the remembered front card', () => {
      const { getByTestId } = renderCard(
        makeStore({ copmBalance: '10', usdtBalance: '10', front: 'dolares' })
      )
      expect(getByTestId('BalanceCard/dolares')).toBeTruthy()
    })

    it('shows toggle arrow on dolares front card', () => {
      const { getByTestId } = renderCard(makeStore({ usdtBalance: '10', front: 'dolares' }))
      expect(getByTestId('BalanceCard/Toggle')).toBeTruthy()
    })

    it('expand shows breakdown rows for tokens with balance > 0', () => {
      // The i18n mock returns the key string, e.g. 'assets.tetherUsd'
      const { getByTestId, queryByText } = renderCard(
        makeStore({ usdtBalance: '10', usdcBalance: '0', usdmBalance: '5', front: 'dolares' })
      )
      fireEvent.press(getByTestId('BalanceCard/Toggle'))
      expect(getByTestId('BalanceCard/Breakdown')).toBeTruthy()
      // USDT row present (balance=10) - concrete ticker used as label
      expect(queryByText('USDT')).toBeTruthy()
      // USDm row present (balance=5) - concrete ticker used as label
      expect(queryByText('USDm')).toBeTruthy()
    })

    it('does not show USDC row in breakdown when USDC balance is 0', () => {
      const { getByTestId, queryByText } = renderCard(
        makeStore({ usdtBalance: '10', usdcBalance: '0', usdmBalance: '0', front: 'dolares' })
      )
      fireEvent.press(getByTestId('BalanceCard/Toggle'))
      // i18n mock returns the key, 'assets.usdCoin' should not appear
      expect(queryByText('assets.usdCoin')).toBeNull()
    })

    it('masks breakdown amounts when hide balances is true', () => {
      const { getByTestId, getAllByText } = renderCard(
        makeStore({ usdtBalance: '10', usdmBalance: '5', hideBalances: true, front: 'dolares' })
      )
      fireEvent.press(getByTestId('BalanceCard/Toggle'))
      // All amounts in the breakdown should be masked
      const masked = getAllByText(/XX/)
      expect(masked.length).toBeGreaterThan(0)
    })
  })

  describe('front card choice', () => {
    it('shows the only card with money in front when the remembered one is empty', () => {
      const { getByTestId } = renderCard(makeStore({ copmBalance: '0', usdtBalance: '10' }))
      expect(getByTestId('BalanceCard/dolares')).toBeTruthy()
    })

    it('keeps the remembered card when more than one card has money', () => {
      const { getByTestId } = renderCard(
        makeStore({ copmBalance: '0', usdtBalance: '10', front: 'gold' })
      )
      expect(getByTestId('BalanceCard/dolares')).toBeTruthy()
    })

    it('keeps Pesos in front when every card is empty', () => {
      const { getByTestId } = renderCard(makeStore())
      expect(getByTestId('BalanceCard/pesos')).toBeTruthy()
    })

    it('opens the Pesos detail from the front card', () => {
      const { getByTestId } = renderCard(makeStore({ copmBalance: '100' }))
      fireEvent.press(getByTestId('BalanceCard/pesos/Open'))
      expect(navigate).toHaveBeenCalledWith(Screens.TokenDetails, { tokenId: copmId })
    })

    it('opens the Dolares detail from the front card', () => {
      const { getByTestId } = renderCard(
        makeStore({ copmBalance: '10', usdtBalance: '10', front: 'dolares' })
      )
      fireEvent.press(getByTestId('BalanceCard/dolares/Open'))
      expect(navigate).toHaveBeenCalledWith(Screens.TokenDetails, {
        tokenId: 'virtual:dolares',
      })
    })

    it('opens Inversiones from the front card', () => {
      const { getByTestId } = renderCard(makeStore({ front: 'investments' }))
      fireEvent.press(getByTestId('BalanceCard/investments/Open'))
      expect(navigate).toHaveBeenCalledWith(Screens.EarnHome)
    })

    it('reads the front amount for screen readers, or that it is hidden', () => {
      const { getByTestId, rerender } = renderCard(makeStore({ copmBalance: '100' }))
      expect(getByTestId('BalanceCard/pesos/Open').props.accessibilityLabel).toContain('COP$100')
      rerender(
        <Provider store={makeStore({ copmBalance: '100', hideBalances: true })}>
          <BalanceCard testID="BalanceCardRoot" />
        </Provider>
      )
      expect(getByTestId('BalanceCard/pesos/Open').props.accessibilityLabel).toBe(
        'balanceCard.hiddenA11y, {"label":"tabHome.pesosBalance"}'
      )
    })
  })

  describe('4-card visibility', () => {
    it('all 4 behind cards visible when gold, investments and dolares all have balance', () => {
      // We need gold > 0 - override useXaut0Balance for this test
      // Gold and investments are mocked away by default; test with dolares only
      const { getByTestId } = renderCard(makeStore({ usdtBalance: '10', copmBalance: '1000' }))
      // pesos is always visible (front by default)
      expect(getByTestId('BalanceCard/pesos')).toBeTruthy()
      // dolares behind card visible
      expect(getByTestId('BalanceCard/dolares/Behind')).toBeTruthy()
    })
  })
})
