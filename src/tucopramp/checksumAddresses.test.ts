import { checksumAddressFields } from 'src/tucopramp/checksumAddresses'

const LOWER = '0x8f51dc0791cddddce08052fff939eb7cf0c17856'
const CHECKSUMMED = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'

describe('checksumAddressFields', () => {
  it('checksums every wallet and return address, nested too', () => {
    expect(
      checksumAddressFields({
        wallet_address: LOWER,
        return_address: LOWER.toUpperCase().replace('0X', '0x'),
        nested: { address: LOWER, list: [{ sender_address: LOWER }] },
      })
    ).toEqual({
      wallet_address: CHECKSUMMED,
      return_address: CHECKSUMMED,
      nested: { address: CHECKSUMMED, list: [{ sender_address: CHECKSUMMED }] },
    })
  })

  it('leaves other fields, non-0x values and primitives alone', () => {
    const stellar = 'GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ'
    expect(
      checksumAddressFields({ quote_id: LOWER, wallet_address: stellar, amount: '10.00' })
    ).toEqual({ quote_id: LOWER, wallet_address: stellar, amount: '10.00' })
    expect(checksumAddressFields(undefined)).toBeUndefined()
    expect(checksumAddressFields('x')).toBe('x')
  })
})
