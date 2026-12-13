import BigNumber from 'bignumber.js'
import { Destination } from 'src/bridgeramp/api'
import {
  destinationChoiceKey,
  maskBreBKey,
  savedWithdrawDestinations,
  withdrawLimitIssue,
} from 'src/fiatExchanges/withdrawDraft'
import { ClientLimitsHalf, ClientServiceLimits } from 'src/tucopramp/clientLimits'
import { SavedPayoutProfile } from 'src/tucopramp/slice'
import { Bank } from 'src/tucopramp/types'

function service(
  currency: 'COP' | 'USDC',
  min: string | null,
  max: string | null,
  available = true
): ClientServiceLimits {
  return {
    currency,
    available,
    min_per_operation: min,
    max_per_operation: max,
    day: null,
    month: null,
    open_operations: null,
  }
}

function half(services: ClientLimitsHalf['services']): ClientLimitsHalf {
  return {
    level: 1,
    level_name: 'nuevo',
    manual: false,
    blocked: false,
    next_level: null,
    services,
  }
}

describe('withdrawLimitIssue', () => {
  const p2p = half({ p2p_offramp: service('COP', '100000', '2000000') })
  const direct = half({ withdraw: service('USDC', '50', '2000') })

  it('accepts an amount that fits one service of the currency', () => {
    expect(withdrawLimitIssue(new BigNumber(150000), 'pesos', p2p, direct)).toBeNull()
    expect(withdrawLimitIssue(new BigNumber(60), 'dollars', p2p, direct)).toBeNull()
  })

  it('reports the lowest minimum and the highest maximum', () => {
    expect(withdrawLimitIssue(new BigNumber(5000), 'pesos', p2p, direct)).toEqual({
      kind: 'min',
      value: new BigNumber(100000),
      service: 'p2p_offramp',
    })
    expect(withdrawLimitIssue(new BigNumber(3000), 'dollars', p2p, direct)).toEqual({
      kind: 'max',
      value: new BigNumber(2000),
      service: 'withdraw',
    })
  })

  it('ignores services in another currency or not available', () => {
    expect(withdrawLimitIssue(new BigNumber(1), 'pesos', null, direct)).toBeNull()
    const off = half({ p2p_offramp: service('COP', '100000', '2000000', false) })
    expect(withdrawLimitIssue(new BigNumber(1), 'pesos', off, null)).toBeNull()
  })

  it('returns nothing for a zero or invalid amount', () => {
    expect(withdrawLimitIssue(new BigNumber(0), 'pesos', p2p, direct)).toBeNull()
    expect(withdrawLimitIssue(new BigNumber(NaN), 'pesos', p2p, direct)).toBeNull()
  })

  it('suggests nothing when the amount falls between two services', () => {
    const a = half({ p2p_offramp: service('COP', '100000', '200000') })
    const b = half({ withdraw: service('COP', '500000', '900000') })
    expect(withdrawLimitIssue(new BigNumber(300000), 'pesos', a, b)).toBeNull()
  })
})

describe('savedWithdrawDestinations', () => {
  const destination = (overrides: Partial<Destination>): Destination => ({
    id: 'dst_1',
    ownership: 'first_party',
    rail: 'bre_b',
    status: 'verified',
    key_masked: '@ju***',
    owner_name: null,
    holder: { name: 'Juana', bank: 'Banco Uno', document_last4: '1234' },
    rejection_reason: null,
    verified_at: null,
    confirmed_at: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  })
  const profile = (overrides: Partial<SavedPayoutProfile>): SavedPayoutProfile => ({
    method: 'bre_b_key',
    bre_b_key: '@juana',
    bank_code: null,
    bank_account_type: null,
    bank_account_number: null,
    full_name: 'Juana',
    cedula: '1',
    email: 'j@example.com',
    lastUsedAt: 1,
    ...overrides,
  })
  const banks = [
    { code: '007', display_name: 'Banco Siete', supported_account_types: ['savings'] },
  ] as unknown as Bank[]

  it('lists verified own keys first, then P2P profiles by last use, without duplicates', () => {
    const list = savedWithdrawDestinations({
      directItems: [
        destination({}),
        destination({ id: 'dst_2', status: 'pending' }),
        destination({ id: 'dst_3', ownership: 'third_party' }),
      ],
      p2pProfiles: [
        profile({ lastUsedAt: 1 }),
        profile({
          method: 'bank_account',
          bre_b_key: null,
          bank_code: '007',
          bank_account_type: 'savings',
          bank_account_number: '123456',
          lastUsedAt: 5,
        }),
        profile({ bre_b_key: '@JUANA ', lastUsedAt: 0 }),
        profile({ method: 'bank_account', bre_b_key: null, lastUsedAt: 9 }),
      ],
      banks,
    })
    expect(list).toEqual([
      { kind: 'direct_key', destinationId: 'dst_1', keyMasked: '@ju***', bankName: 'Banco Uno' },
      {
        kind: 'p2p_account',
        bankCode: '007',
        bankName: 'Banco Siete',
        accountType: 'savings',
        accountNumber: '123456',
      },
      { kind: 'p2p_key', key: '@juana', bankName: null },
    ])
  })

  it('builds stable keys per choice', () => {
    expect(destinationChoiceKey({ kind: 'p2p_key', key: ' @Ana ', bankName: null })).toBe(
      'key:@ana'
    )
    expect(
      destinationChoiceKey({
        kind: 'direct_key',
        destinationId: 'dst_9',
        keyMasked: '@a***',
        bankName: null,
      })
    ).toBe('direct:dst_9')
  })
})

describe('maskBreBKey', () => {
  it('never shows the whole key', () => {
    expect(maskBreBKey('@juanaperez')).toBe('@ju***ez')
    expect(maskBreBKey('3001234')).toBe('30***4')
    expect(maskBreBKey('@ab')).toBe('@***')
  })
})
