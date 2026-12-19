import { errorNameOnly } from 'src/utils/errorNameOnly'

describe('errorNameOnly', () => {
  it('keeps the class name and drops the message', () => {
    class HttpRequestError extends Error {
      name = 'HttpRequestError'
    }
    const result = errorNameOnly(new HttpRequestError('https://rpc.example/v2/secret-key failed'))
    expect(result).toBe('HttpRequestError')
    expect(result).not.toContain('secret-key')
  })

  it('names the type of non-error values', () => {
    expect(errorNameOnly('boom')).toBe('string')
  })
})
