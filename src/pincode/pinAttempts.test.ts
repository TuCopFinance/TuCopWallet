import * as Keychain from 'react-native-keychain'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { AuthenticationEvents } from 'src/analytics/Events'
import { checkPin, PIN_ATTEMPTS_STORAGE_KEY } from 'src/pincode/authentication'
import {
  _resetPinAttemptsCacheForTests,
  checkPinWithLimit,
  getPinLockRemainingMs,
  lockMsForFailures,
  resetPinAttempts,
} from 'src/pincode/pinAttempts'

jest.mock('src/analytics/AppAnalytics')

const MINUTE = 60 * 1000
const account = '0xabc'

let wall = 1_700_000_000_000
let mono = 1_000

async function storedAttempts() {
  const item = await Keychain.getGenericPassword({ service: PIN_ATTEMPTS_STORAGE_KEY })
  return item ? JSON.parse(item.password) : null
}

async function failTimes(times: number) {
  jest.mocked(checkPin).mockResolvedValue(false)
  let last
  for (let i = 0; i < times; i++) {
    last = await checkPinWithLimit('0000', account)
  }
  return last
}

// Each wrong PIN after the free ones needs the previous wait to end first.
async function reachFailures(failures: number) {
  jest.mocked(checkPin).mockResolvedValue(false)
  for (let i = 1; i <= failures; i++) {
    const result = await checkPinWithLimit('0000', account)
    if (i < failures && result.status === 'locked') {
      advance(result.lockMs)
    }
  }
}

function advance(ms: number) {
  wall += ms
  mono += ms
}

function restartApp() {
  _resetPinAttemptsCacheForTests()
  // A new process starts its monotonic clock from scratch.
  mono = 5
}

describe('pinAttempts', () => {
  beforeEach(async () => {
    jest.clearAllMocks()
    wall = 1_700_000_000_000
    mono = 1_000
    jest.spyOn(Date, 'now').mockImplementation(() => wall)
    jest.spyOn(performance, 'now').mockImplementation(() => mono)
    await Keychain.resetGenericPassword({ service: PIN_ATTEMPTS_STORAGE_KEY })
    _resetPinAttemptsCacheForTests()
  })

  it('waits 1, 5, 15 and then 60 minutes after the fifth wrong PIN', () => {
    expect([4, 5, 6, 7, 8, 9].map(lockMsForFailures)).toEqual([
      0,
      MINUTE,
      5 * MINUTE,
      15 * MINUTE,
      60 * MINUTE,
      60 * MINUTE,
    ])
  })

  it('counts down the free attempts and locks on the fifth wrong PIN', async () => {
    jest.mocked(checkPin).mockResolvedValue(false)
    const results = []
    for (let i = 0; i < 5; i++) {
      results.push(await checkPinWithLimit('0000', account))
    }
    expect(results).toEqual([
      { status: 'wrong', attemptsLeft: 4 },
      { status: 'wrong', attemptsLeft: 3 },
      { status: 'wrong', attemptsLeft: 2 },
      { status: 'wrong', attemptsLeft: 1 },
      { status: 'locked', lockMs: MINUTE },
    ])
  })

  it('reports each started wait without any PIN data', async () => {
    await reachFailures(6)
    expect(AppAnalytics.track).toHaveBeenCalledTimes(2)
    expect(AppAnalytics.track).toHaveBeenNthCalledWith(
      1,
      AuthenticationEvents.pin_lockout_started,
      { failures: 5, lockout_seconds: 60 }
    )
    expect(AppAnalytics.track).toHaveBeenNthCalledWith(
      2,
      AuthenticationEvents.pin_lockout_started,
      { failures: 6, lockout_seconds: 300 }
    )
  })

  it('does not check the PIN at all while the wait runs', async () => {
    await failTimes(5)
    jest.mocked(checkPin).mockClear()
    jest.mocked(checkPin).mockResolvedValue(true)

    advance(30 * 1000)
    expect(await checkPinWithLimit('1234', account)).toEqual({
      status: 'locked',
      lockMs: 30 * 1000,
    })
    expect(checkPin).not.toHaveBeenCalled()
  })

  it('escalates each further wrong PIN after a wait', async () => {
    await failTimes(5)
    advance(MINUTE)
    expect(await failTimes(1)).toEqual({ status: 'locked', lockMs: 5 * MINUTE })
    advance(5 * MINUTE)
    expect(await failTimes(1)).toEqual({ status: 'locked', lockMs: 15 * MINUTE })
    advance(15 * MINUTE)
    expect(await failTimes(1)).toEqual({ status: 'locked', lockMs: 60 * MINUTE })
    advance(60 * MINUTE)
    expect(await failTimes(1)).toEqual({ status: 'locked', lockMs: 60 * MINUTE })
  })

  it('resets the count on a correct PIN', async () => {
    await failTimes(5)
    advance(MINUTE)
    jest.mocked(checkPin).mockResolvedValue(true)
    expect(await checkPinWithLimit('1234', account)).toEqual({ status: 'correct' })
    expect(await storedAttempts()).toBeNull()
    expect(await failTimes(1)).toEqual({ status: 'wrong', attemptsLeft: 4 })
  })

  it('keeps the wait across an app restart', async () => {
    await reachFailures(6)
    advance(2 * MINUTE)
    restartApp()
    expect(await getPinLockRemainingMs()).toBe(3 * MINUTE)
    expect(await storedAttempts()).toMatchObject({ failures: 6 })
  })

  it('ignores a device clock change while the app runs', async () => {
    await failTimes(5)
    wall += 24 * 60 * MINUTE
    expect(await getPinLockRemainingMs()).toBe(MINUTE)
  })

  it('restarts the wait when the clock was set back before a restart', async () => {
    await reachFailures(7)
    advance(10 * MINUTE)
    wall -= 24 * 60 * MINUTE
    restartApp()
    expect(await getPinLockRemainingMs()).toBe(15 * MINUTE)
  })

  it('never waits longer than the wait itself, even with a stored time far ahead', async () => {
    await Keychain.setGenericPassword(
      'CELO',
      JSON.stringify({ failures: 5, lockUntil: wall + 1e12, lockMs: MINUTE, lastSeen: wall }),
      { service: PIN_ATTEMPTS_STORAGE_KEY }
    )
    restartApp()
    expect(await getPinLockRemainingMs()).toBe(MINUTE)
  })

  it('treats unreadable storage as no failures', async () => {
    await Keychain.setGenericPassword('CELO', 'not json', { service: PIN_ATTEMPTS_STORAGE_KEY })
    restartApp()
    expect(await getPinLockRemainingMs()).toBe(0)
    expect(await failTimes(1)).toEqual({ status: 'wrong', attemptsLeft: 4 })
  })

  it('lets biometry through the wait and resets the count', async () => {
    await failTimes(5)
    jest.mocked(checkPin).mockResolvedValue(true)
    expect(await checkPinWithLimit('1234', account, { ignoreLock: true })).toEqual({
      status: 'correct',
    })
    expect(await getPinLockRemainingMs()).toBe(0)
  })

  it('clears everything when a new PIN is set', async () => {
    await reachFailures(8)
    await resetPinAttempts()
    expect(await getPinLockRemainingMs()).toBe(0)
    expect(await storedAttempts()).toBeNull()
    restartApp()
    expect(await getPinLockRemainingMs()).toBe(0)
  })
})
