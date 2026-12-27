import { act, renderHook } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { tucopRampFetch } from 'src/tucopramp/client'
import { CLIENT_LIMITS_QUIET_RETRY_MS, useClientLimitsState } from 'src/tucopramp/clientLimits'
import { TucopRampError } from 'src/tucopramp/types'
import { createMockStore } from 'test/utils'

jest.mock('src/utils/Logger')
jest.mock('src/sentry/captureBusinessError')
jest.mock('src/tucopramp/client', () => ({
  ...jest.requireActual('src/tucopramp/client'),
  tucopRampFetch: jest.fn(),
}))
jest.mock('src/web3/contracts', () => ({
  getKeychainAccounts: jest.fn(async () => ({})),
}))

const LIMITS = {
  enabled: true,
  p2p: { level: 1, level_name: 'nuevo' },
}

function backendDown() {
  return new TucopRampError({
    httpStatus: 502,
    code: 'upstream_unavailable',
    message: 'bad gateway',
    envelope: { code: 'upstream_unavailable' } as any,
  })
}

function renderState() {
  const store = createMockStore()
  return renderHook(() => useClientLimitsState('p2p'), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    ),
  })
}

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

describe('useClientLimitsState', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.mocked(tucopRampFetch).mockReset()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('stays loading and tries once more before calling the backend unreachable', async () => {
    jest
      .mocked(tucopRampFetch)
      .mockRejectedValueOnce(backendDown())
      .mockResolvedValueOnce(LIMITS as any)
    const { result } = renderState()
    await settle()
    expect(result.current.status).toBe('loading')

    await act(async () => {
      jest.advanceTimersByTime(CLIENT_LIMITS_QUIET_RETRY_MS)
    })
    await settle()

    expect(result.current).toEqual({ limits: LIMITS.p2p, status: 'loaded' })
    expect(tucopRampFetch).toHaveBeenCalledTimes(2)
  })

  it('shows unreachable when the second try fails too', async () => {
    jest.mocked(tucopRampFetch).mockRejectedValue(backendDown())
    const { result } = renderState()
    await settle()
    await act(async () => {
      jest.advanceTimersByTime(CLIENT_LIMITS_QUIET_RETRY_MS)
    })
    await settle()

    expect(result.current.status).toBe('unreachable')
    expect(tucopRampFetch).toHaveBeenCalledTimes(2)
  })

  it('does not retry an expected refusal', async () => {
    jest.mocked(tucopRampFetch).mockRejectedValue(
      new TucopRampError({
        httpStatus: 401,
        code: 'signature_invalid',
        message: 'nope',
        envelope: { code: 'signature_invalid' } as any,
      })
    )
    const { result } = renderState()
    await settle()

    expect(result.current.status).toBe('loaded')
    expect(tucopRampFetch).toHaveBeenCalledTimes(1)
  })
})
