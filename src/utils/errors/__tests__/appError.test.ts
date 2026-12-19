import {
  categoryForFailure,
  categoryForStatus,
  cleanErrorMessage,
  extractHttpMeta,
} from 'src/utils/errors/appError'

describe('helpers', () => {
  it('categoryForStatus', () => {
    expect(categoryForStatus(401)).toBe('auth')
    expect(categoryForStatus(429)).toBe('rate_limited')
    expect(categoryForStatus(504)).toBe('upstream')
    expect(categoryForStatus(0)).toBe('network')
  })

  it('categoryForFailure prefers the HTTP status, then the error kind', () => {
    expect(categoryForFailure('revert', 503)).toBe('unavailable')
    expect(categoryForFailure('gas-insufficient')).toBe('chain')
    expect(categoryForFailure('rpc-timeout')).toBe('network')
    expect(categoryForFailure('unknown')).toBe('unknown')
  })

  it('cleanErrorMessage strips URLs, addresses and calldata', () => {
    const addr = '0xFEF5A1A2b3754A2F53161EaaAcb3EB889F004d4a'
    const msg = `HTTP request failed. URL: https://eth-mainnet.g.alchemy.com/v2/secretkey123 from ${addr} data 0x${'ab'.repeat(80)}`
    const cleaned = cleanErrorMessage(msg)
    expect(cleaned).not.toContain('alchemy')
    expect(cleaned).not.toContain('secretkey123')
    expect(cleaned).not.toContain(addr)
    expect(cleaned).toContain('<url>')
    expect(cleaned).toContain('<addr>')
    expect(cleaned).toContain('<hex>')
    expect(cleanErrorMessage('x'.repeat(300)).length).toBe(203)
  })

  it('extractHttpMeta walks the cause chain', () => {
    const inner = Object.assign(new Error('inner'), { status: 502, url: 'https://forno.celo.org/' })
    const outer = Object.assign(new Error('outer'), { cause: inner })
    expect(extractHttpMeta(outer)).toEqual({ status: 502, host: 'forno.celo.org' })
    expect(extractHttpMeta(new Error('plain'))).toEqual({})
  })
})
