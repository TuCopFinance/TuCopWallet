import {
  bridgeBuyStep,
  bridgeSellStep,
  p2pBuyStep,
  p2pSellStep,
  payStep,
} from 'src/fiatExchanges/rampSteps'

describe('rampSteps', () => {
  it('numbers the dollar and pesos sale', () => {
    expect(bridgeSellStep('idle')).toEqual({ step: 1, total: 4 })
    expect(bridgeSellStep('review')).toEqual({ step: 2, total: 4 })
    expect(bridgeSellStep('completed')).toEqual({ step: 4, total: 4 })
  })

  it('numbers the purchase through a deposit key', () => {
    expect(bridgeBuyStep('creating')).toEqual({ step: 1, total: 2 })
    expect(bridgeBuyStep('ready')).toEqual({ step: 2, total: 2 })
  })

  it('numbers the P2P flows', () => {
    expect(p2pSellStep('awaiting-deposit')).toEqual({ step: 3, total: 5 })
    expect(p2pBuyStep('awaiting-proof-upload')).toEqual({ step: 3, total: 5 })
    expect(p2pBuyStep('completed')).toEqual({ step: 5, total: 5 })
  })

  it('numbers the payment to a key', () => {
    expect(payStep('confirm_recipient')).toEqual({ step: 2, total: 5 })
    expect(payStep('tracking')).toEqual({ step: 5, total: 5 })
  })
})
