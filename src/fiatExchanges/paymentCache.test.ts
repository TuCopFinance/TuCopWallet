import { Payment, getPayment } from 'src/bridgeramp/pay/api'
import {
  PAYMENT_CACHE_TTL_MS,
  clearPaymentCache,
  getPaymentOnce,
} from 'src/fiatExchanges/paymentCache'

jest.mock('src/bridgeramp/pay/api', () => ({
  ...jest.requireActual('src/bridgeramp/pay/api'),
  getPayment: jest.fn(),
}))

function payment(id: string, status: string) {
  return { id, status } as Payment
}

describe('getPaymentOnce', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    clearPaymentCache()
  })

  it.each(['completed', 'refunded', 'failed', 'canceled'])(
    'reads a %s payment once',
    async (status) => {
      jest.mocked(getPayment).mockResolvedValue(payment('pay_1', status))
      await getPaymentOnce('tok', 'pay_1')
      const again = await getPaymentOnce('tok', 'pay_1')
      expect(again.status).toBe(status)
      expect(getPayment).toHaveBeenCalledTimes(1)
    }
  )

  it('keeps reading a payment that has not ended', async () => {
    jest
      .mocked(getPayment)
      .mockResolvedValueOnce(payment('pay_1', 'processing'))
      .mockResolvedValueOnce(payment('pay_1', 'completed'))
    expect((await getPaymentOnce('tok', 'pay_1')).status).toBe('processing')
    expect((await getPaymentOnce('tok', 'pay_1')).status).toBe('completed')
    expect((await getPaymentOnce('tok', 'pay_1')).status).toBe('completed')
    expect(getPayment).toHaveBeenCalledTimes(2)
  })

  it('does not keep a failed read', async () => {
    jest
      .mocked(getPayment)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(payment('pay_1', 'completed'))
    await expect(getPaymentOnce('tok', 'pay_1')).rejects.toThrow('network')
    expect((await getPaymentOnce('tok', 'pay_1')).status).toBe('completed')
  })

  it('reads a final payment again after an hour, so a later refund shows', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    jest
      .mocked(getPayment)
      .mockResolvedValueOnce(payment('pay_1', 'completed'))
      .mockResolvedValueOnce(payment('pay_1', 'refunded'))
    await getPaymentOnce('tok', 'pay_1')
    now.mockReturnValue(1_000_000 + PAYMENT_CACHE_TTL_MS - 1)
    expect((await getPaymentOnce('tok', 'pay_1')).status).toBe('completed')
    expect(getPayment).toHaveBeenCalledTimes(1)
    now.mockReturnValue(1_000_000 + PAYMENT_CACHE_TTL_MS)
    expect((await getPaymentOnce('tok', 'pay_1')).status).toBe('refunded')
    expect(getPayment).toHaveBeenCalledTimes(2)
    now.mockRestore()
  })
})
