import BigNumber from 'bignumber.js'
import { TFunction } from 'i18next'
import { TokenBalance } from 'src/tokens/slice'
import { formatFeeAmount, formatPaymentAmount } from 'src/walletConnect/decodePayment'

const t = ((key: string) => key) as unknown as TFunction
const token = (symbol: string) => ({ symbol, tokenId: `celo-mainnet:${symbol}` }) as TokenBalance

describe('formatPaymentAmount', () => {
  it.each([
    ['COPm', '1500', '1.500'],
    ['COPm', '1500.2', '≈ 1.501'],
    ['USDm', '85.2', '85,20'],
    ['USDC', '85.201', '≈ 85,21'],
  ])('%s %s shows %s', (symbol, amount, shown) => {
    expect(
      formatPaymentAmount(t, token(symbol), new BigNumber(amount)).startsWith(`${shown} `)
    ).toBe(true)
  })

  it('shows the network fee like every other fee, without the payment rounding', () => {
    expect(formatFeeAmount(t, token('COPm'), new BigNumber('20.4')).startsWith('20 ')).toBe(true)
  })
})
