import { act, renderHook } from '@testing-library/react-native'
import {
  acceptRampLoss,
  forgetRampLosses,
  rampAcceptedLoss,
  rampLossChanged,
  unacceptRampLoss,
  useRampAcceptedLoss,
} from 'src/bridgeramp/lossAcceptance'
import { LossOffer } from 'src/swap/quoteGuards'

const offer = (totalBps: number): LossOffer => ({
  totalBps,
  percent: (totalBps / 100).toFixed(1),
  side: 'sell',
  amount: '57600',
  receive: '230',
})

afterEach(() => forgetRampLosses())

describe('ramp loss acceptance', () => {
  it('keeps an acceptance for its own amount only', () => {
    acceptRampLoss('withdraw:1', offer(720))
    expect(rampAcceptedLoss('withdraw:1')?.totalBps).toBe(720)
    expect(rampAcceptedLoss('withdraw:2')).toBeNull()
    expect(rampAcceptedLoss(null)).toBeNull()
  })

  it('says the price moved only for a worse offer after an acceptance', () => {
    expect(rampLossChanged('withdraw:1', offer(720))).toBe(false)
    acceptRampLoss('withdraw:1', offer(720))
    unacceptRampLoss('withdraw:1')
    expect(rampAcceptedLoss('withdraw:1')).toBeNull()
    expect(rampLossChanged('withdraw:1', offer(720))).toBe(false)
    expect(rampLossChanged('withdraw:1', offer(980))).toBe(true)
    expect(rampLossChanged('withdraw:1', null)).toBe(false)
  })

  it('forgets everything on reset and tells the screens', async () => {
    const { result } = renderHook(() => useRampAcceptedLoss('withdraw:1'))
    expect(result.current).toBeNull()
    await act(async () => {
      acceptRampLoss('withdraw:1', offer(720))
    })
    expect(result.current?.totalBps).toBe(720)
    await act(async () => {
      forgetRampLosses()
    })
    expect(result.current).toBeNull()
    expect(rampLossChanged('withdraw:1', offer(980))).toBe(false)
  })
})
