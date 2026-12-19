import * as Sentry from '@sentry/react-native'
import * as config from 'src/config'
import {
  _resetCaptureBusinessErrorThrottleForTests,
  captureBusinessError,
} from 'src/sentry/captureBusinessError'
import { _resetReportErrorStateForTests, reportErrorToSentry } from 'src/sentry/reportError'

jest.mock('@sentry/react-native', () => ({
  withScope: jest.fn((fn) => fn(mockScope)),
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}))

const mockScope = {
  setLevel: jest.fn(),
  setTags: jest.fn(),
  setExtra: jest.fn(),
  setContext: jest.fn(),
  setFingerprint: jest.fn(),
}

const crash = { source: 'saga_middleware' as const, tag: 'redux/store', action: 'saga_uncaught' }

describe('reportErrorToSentry', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    _resetReportErrorStateForTests()
    _resetCaptureBusinessErrorThrottleForTests()
    ;(config as any).SENTRY_ENABLED = true
  })

  it('reports a crash with its source and context', () => {
    const error = new Error('boom')
    expect(
      reportErrorToSentry(error, { ...crash, contexts: { saga: { sagaStack: 'at x' } } })
    ).toBe(true)
    expect(Sentry.captureException).toHaveBeenCalledWith(error)
    expect(mockScope.setTags).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'saga_middleware', action: 'saga_uncaught' })
    )
    expect(mockScope.setContext).toHaveBeenCalledWith('saga', { sagaStack: 'at x' })
  })

  it('skips errors already sent through captureBusinessError', () => {
    const error = new Error('swap failed')
    captureBusinessError(error, { feature: 'swap', provider: 'uniswap-v4', action: 'execute' })
    jest.mocked(Sentry.captureException).mockClear()
    expect(reportErrorToSentry(error, crash)).toBe(false)
    expect(Sentry.captureException).not.toHaveBeenCalled()
  })

  it('skips expected states and plain network failures that killed a saga', () => {
    expect(reportErrorToSentry('CANCELLED_PIN_INPUT', crash)).toBe(false)
    expect(reportErrorToSentry(new Error('Network request failed'), crash)).toBe(false)
    expect(Sentry.captureException).not.toHaveBeenCalled()
  })

  it('reports render crashes even when they look like network failures', () => {
    expect(
      reportErrorToSentry(new Error('Network request failed'), {
        source: 'error_boundary',
        tag: 'app/ErrorBoundary',
      })
    ).toBe(true)
  })

  it('dedupes the same crash inside the window', () => {
    expect(reportErrorToSentry(new Error('same'), crash)).toBe(true)
    expect(reportErrorToSentry(new Error('same'), crash)).toBe(false)
  })

  it('no-ops when Sentry is disabled', () => {
    ;(config as any).SENTRY_ENABLED = false
    expect(reportErrorToSentry(new Error('x'), crash)).toBe(false)
  })
})
