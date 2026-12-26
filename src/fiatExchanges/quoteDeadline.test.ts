import { isPastDeadline, formatSecondsLeft, quoteDeadline } from 'src/fiatExchanges/quoteDeadline'

const ARRIVAL = Date.parse('2030-06-01T12:00:00Z')

describe('quoteDeadline', () => {
  it('runs the server TTL from arrival when created_at is known', () => {
    // The server says 2020; the phone says 2030. The 5 minute TTL still holds.
    expect(
      quoteDeadline(ARRIVAL, {
        id: 'q',
        createdAt: '2020-01-01T00:00:00Z',
        expiresAt: '2020-01-01T00:05:00Z',
      })
    ).toBe(ARRIVAL + 300_000)
  })

  it('uses expires_at when created_at is missing and the quote was valid on arrival', () => {
    const expiresAt = '2030-06-01T12:05:00Z'
    expect(quoteDeadline(ARRIVAL, { id: 'q', expiresAt })).toBe(Date.parse(expiresAt))
  })

  it('sets no deadline for a quote that already looked expired on arrival (clock ahead)', () => {
    expect(quoteDeadline(ARRIVAL, { id: 'q', expiresAt: '2030-06-01T11:59:00Z' })).toBeNull()
  })

  it('sets no deadline when the times are missing or nonsense', () => {
    expect(quoteDeadline(ARRIVAL, { id: 'q', expiresAt: '' })).toBeNull()
    expect(quoteDeadline(ARRIVAL, { id: 'q', expiresAt: null })).toBeNull()
    expect(
      quoteDeadline(ARRIVAL, {
        id: 'q',
        createdAt: '2030-06-01T12:05:00Z',
        expiresAt: '2030-06-01T12:00:00Z',
      })
    ).toBeNull()
  })
})

describe('isPastDeadline', () => {
  it('is never past without a deadline', () => {
    expect(isPastDeadline(null)).toBe(false)
  })

  it('compares with now', () => {
    expect(isPastDeadline(Date.now() - 1)).toBe(true)
    expect(isPastDeadline(Date.now() + 60_000)).toBe(false)
  })
})

describe('formatSecondsLeft', () => {
  it('formats minutes and seconds', () => {
    expect(formatSecondsLeft(65)).toBe('1:05')
    expect(formatSecondsLeft(0)).toBe('0:00')
  })

  it('adds hours from one hour up', () => {
    expect(formatSecondsLeft(3599)).toBe('59:59')
    expect(formatSecondsLeft(7200)).toBe('2:00:00')
    expect(formatSecondsLeft(3600 + 65)).toBe('1:01:05')
  })
})
