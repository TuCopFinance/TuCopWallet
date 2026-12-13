import { findLookalikeRecipient, validateSendAddress } from 'src/send/addressValidation'

const own = '0x1111111111111111111111111111111111111111'
const valid = '0x4F3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7ecb81'

describe('validateSendAddress', () => {
  it('accepts a full address and lower cases it', () => {
    expect(validateSendAddress(` ${valid} `, own)).toEqual({
      valid: true,
      address: valid.toLowerCase(),
    })
  })

  it('reports missing and extra characters', () => {
    expect(validateSendAddress(valid.slice(0, 40), own)).toEqual({
      valid: false,
      error: 'missingChars',
      count: 2,
    })
    expect(validateSendAddress(`${valid}ab`, own)).toEqual({
      valid: false,
      error: 'tooLong',
      count: 2,
    })
  })

  it('rejects text that is not hex, empty input and the own address', () => {
    expect(validateSendAddress('hola', own)).toEqual({ valid: false, error: 'invalid' })
    expect(validateSendAddress('0xzz', own)).toEqual({ valid: false, error: 'invalid' })
    expect(validateSendAddress('  ', own)).toEqual({ valid: false, error: 'empty' })
    expect(validateSendAddress(own.toUpperCase().replace('0X', '0x'), own)).toEqual({
      valid: false,
      error: 'ownAddress',
    })
  })
})

describe('findLookalikeRecipient', () => {
  const fixedLookalike = `0x4f3a${'9'.repeat(32)}cb81`

  it('finds a saved address with the same start and end', () => {
    expect(
      findLookalikeRecipient(fixedLookalike, [{ address: valid.toLowerCase(), name: 'Mama' }], [])
    ).toEqual({ address: valid.toLowerCase(), name: 'Mama', source: 'saved' })
  })

  it('falls back to recents and ignores the same address', () => {
    expect(findLookalikeRecipient(fixedLookalike, [], [{ address: valid }])).toEqual({
      address: valid.toLowerCase(),
      name: null,
      source: 'recent',
    })
    expect(findLookalikeRecipient(valid, [], [{ address: valid.toLowerCase() }])).toBeNull()
  })

  it('returns null when only the start matches', () => {
    expect(
      findLookalikeRecipient(`0x4f3a${'9'.repeat(32)}0000`, [], [{ address: valid }])
    ).toBeNull()
  })
})
