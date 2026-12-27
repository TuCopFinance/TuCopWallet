import { bridgeSellStep, p2pBuyStep, p2pSellStep, payStep } from 'src/fiatExchanges/rampSteps'

describe('rampSteps', () => {
  it('numbers the dollar and pesos sale', () => {
    expect(bridgeSellStep('idle')).toEqual({ step: 1, total: 4 })
    expect(bridgeSellStep('review')).toEqual({ step: 2, total: 4 })
    expect(bridgeSellStep('completed')).toEqual({ step: 4, total: 4 })
  })

  it('numbers the P2P flows', () => {
    expect(p2pSellStep('idle')).toEqual({ step: 1, total: 5 })
    expect(p2pSellStep('idle', false)).toEqual({ step: 2, total: 5 })
    expect(p2pSellStep('quote-ready')).toEqual({ step: 3, total: 5 })
    expect(p2pSellStep('awaiting-deposit')).toEqual({ step: 4, total: 5 })
    expect(p2pSellStep('processing')).toEqual({ step: 5, total: 5 })
    expect(p2pBuyStep('idle')).toEqual({ step: 1, total: 5 })
    expect(p2pBuyStep('idle', false)).toEqual({ step: 2, total: 5 })
    expect(p2pBuyStep('quote-ready')).toEqual({ step: 3, total: 5 })
    expect(p2pBuyStep('awaiting-proof-upload')).toEqual({ step: 4, total: 5 })
    expect(p2pBuyStep('completed')).toEqual({ step: 5, total: 5 })
    expect(p2pSellStep('completed')).toEqual({ step: 5, total: 5 })
  })

  it('shows no step on P2P failure and cancel endings', () => {
    for (const status of ['cancelling', 'cancelled', 'expired', 'refunded', 'error'] as const) {
      expect(p2pSellStep(status)).toBeNull()
    }
    for (const status of [
      'rejected',
      'refunded',
      'cancelling',
      'cancelled',
      'expired',
      'error',
    ] as const) {
      expect(p2pBuyStep(status)).toBeNull()
    }
  })

  it('numbers the payment to a key', () => {
    expect(payStep('recipient')).toEqual({ step: 1, total: 6 })
    expect(payStep('name')).toEqual({ step: 2, total: 6 })
    expect(payStep('confirm_recipient')).toEqual({ step: 3, total: 6 })
    expect(payStep('funding')).toEqual({ step: 4, total: 6 })
    expect(payStep('amount')).toEqual({ step: 5, total: 6 })
    expect(payStep('review')).toEqual({ step: 6, total: 6 })
    expect(payStep('verifying')).toBeNull()
    expect(payStep('sending')).toBeNull()
    expect(payStep('tracking')).toBeNull()
    expect(payStep('done')).toBeNull()
    expect(payStep('problem')).toBeNull()
  })

  it('counts one step less when the Pesos/Dolares pick is skipped', () => {
    expect(payStep('confirm_recipient', true)).toEqual({ step: 3, total: 5 })
    expect(payStep('funding', true)).toBeNull()
    expect(payStep('amount', true)).toEqual({ step: 4, total: 5 })
    expect(payStep('review', true)).toEqual({ step: 5, total: 5 })
  })
})
