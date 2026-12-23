import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { errorMessageKey } from 'src/tucopramp/errorCopy'
import { isServiceError, reportServiceError, serviceErrorCopy } from 'src/tucopramp/serviceErrors'
import { TucopRampError } from 'src/tucopramp/types'

jest.mock('src/sentry/captureBusinessError', () => ({
  captureBusinessError: jest.fn(),
}))

const t = ((key: string) => key) as any

function rampError(httpStatus: number, code: string) {
  return new TucopRampError({ httpStatus, code, message: code, envelope: { code } as any })
}

describe('service-wide ramp refusals', () => {
  beforeEach(() => jest.clearAllMocks())

  it.each([
    ['service_paused', 'rampCommon.serviceErrors.paused'],
    ['api_key_suspended', 'rampCommon.serviceErrors.paused'],
    ['integrator_limit_exceeded', 'rampCommon.serviceErrors.limitReached'],
    ['client_ip_required', 'rampCommon.serviceErrors.tryLater'],
  ])('shows the same plain copy for %s in every flow', (code, key) => {
    expect(serviceErrorCopy(t, code)).toBe(key)
    expect(errorMessageKey(code)).toBe(key)
  })

  it('leaves every other code to the caller', () => {
    expect(serviceErrorCopy(t, 'client_limit_exceeded')).toBeNull()
    expect(serviceErrorCopy(t, null)).toBeNull()
    expect(errorMessageKey('order_not_found')).toBe('tucopramp.errors.order_not_found')
    expect(errorMessageKey('http_503')).toBe('tucopramp.errors.http_5xx')
  })

  it('reports a service refusal with its code', () => {
    const err = rampError(409, 'integrator_limit_exceeded')
    expect(isServiceError(err)).toBe(true)
    reportServiceError(err, { api: 'direct', method: 'POST' })
    expect(captureBusinessError).toHaveBeenCalledWith(err, {
      feature: 'bridgeramp',
      provider: 'internal',
      action: 'ramp_service_refused',
      errorCode: 'integrator_limit_exceeded',
      extra: { httpStatus: 409, method: 'POST' },
    })
  })

  it('does not report other codes', () => {
    const err = rampError(404, 'order_not_found')
    expect(isServiceError(err)).toBe(false)
    reportServiceError(err, { api: 'p2p', method: 'GET' })
    expect(captureBusinessError).not.toHaveBeenCalled()
  })
})
