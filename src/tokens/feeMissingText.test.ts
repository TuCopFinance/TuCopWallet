import BigNumber from 'bignumber.js'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import { feeCoinsLabel, feeMissingText } from 'src/tokens/feeMissingText'
import { TokenBalance } from 'src/tokens/slice'
import networkConfig from 'src/web3/networkConfig'

const t = ((key: string, options?: Record<string, string>) =>
  options ? `${key} ${JSON.stringify(options)}` : key === 'or' ? 'o' : key) as any

const ALL_FEE_SYMBOLS = ['CELO', 'COPm', 'USDm', 'USDC', 'USDT']

describe('feeCoinsLabel', () => {
  it('names each user word once, without CELO, joined with "o"', () => {
    expect(feeCoinsLabel(ALL_FEE_SYMBOLS, 'o')).toBe('Pesos o Dólares')
  })

  it('keeps a single word as is', () => {
    expect(feeCoinsLabel(['USDC', 'USDT'], 'o')).toBe('Dólares')
  })

  it('falls back to Pesos and Dolares when no list is given', () => {
    expect(feeCoinsLabel([], 'o')).toBe('Pesos o Dólares')
  })
})

describe('feeMissingText', () => {
  it('uses the sentence without a number when every fee currency is at zero', () => {
    const text = feeMissingText(t, {
      feeSymbols: ALL_FEE_SYMBOLS,
      usdToLocalRate: '4000',
      localCurrencySymbol: LocalCurrencySymbol.COP,
    })
    expect(text).toBe('feeMissing.withoutAmount {"coins":"Pesos o Dólares"}')
    expect(text).not.toMatch(/ {2}|\/|undefined/)
  })

  it('shows the missing amount in Pesos, rounded up', () => {
    const copm = {
      tokenId: networkConfig.copmTokenId,
      symbol: 'COPm',
      priceUsd: new BigNumber(0.00025),
      balance: new BigNumber(10),
    } as unknown as TokenBalance
    const text = feeMissingText(t, {
      feeSymbols: ALL_FEE_SYMBOLS,
      shortfall: { feeCurrency: copm, amount: new BigNumber(1234.2) },
      usdToLocalRate: '4000',
      localCurrencySymbol: LocalCurrencySymbol.COP,
    })
    expect(text).toBe('feeMissing.withAmount {"amount":"COP$1.235","coin":"Pesos"}')
  })

  it('drops the number when the amount cannot be priced', () => {
    const usdc = {
      tokenId: 'celo-mainnet:0xusdc',
      symbol: 'USDC',
      priceUsd: null,
      balance: new BigNumber(0.001),
    } as unknown as TokenBalance
    const text = feeMissingText(t, {
      feeSymbols: ['USDC'],
      shortfall: { feeCurrency: usdc, amount: new BigNumber(0.01) },
      usdToLocalRate: null,
      localCurrencySymbol: LocalCurrencySymbol.COP,
    })
    expect(text).toBe('feeMissing.withoutAmount {"coins":"Dólares"}')
  })
})
