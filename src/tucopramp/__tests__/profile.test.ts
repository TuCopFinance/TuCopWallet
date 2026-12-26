import { savedDocumentFor, splitFullName } from 'src/tucopramp/profile'
import { MeResponse } from 'src/tucopramp/types'

const me: MeResponse = {
  user_id: 'u-1',
  full_name: 'Ana Maria Perez',
  document_type: 'CC',
  cedula_last_4: '5678',
  primary_email: null,
  primary_phone: null,
  wallets_count: 1,
  persons_count: 1,
}

describe('splitFullName', () => {
  it('puts the extra word of an odd count on the given-name side', () => {
    expect(splitFullName('Ana Maria Perez')).toEqual({ firstName: 'Ana Maria', lastName: 'Perez' })
    expect(splitFullName(' Ana  Maria Perez Gomez ')).toEqual({
      firstName: 'Ana Maria',
      lastName: 'Perez Gomez',
    })
    expect(splitFullName('Ana')).toEqual({ firstName: 'Ana', lastName: '' })
  })
})

describe('savedDocumentFor', () => {
  const saved = (cedula: string, fullName: string, lastUsedAt: number) => ({
    cedula,
    full_name: fullName,
    lastUsedAt,
  })

  it('reuses the newest number of the same name that ends in the last 4', () => {
    expect(
      savedDocumentFor(me, [
        saved('1015678', 'ana maria perez', 1),
        saved('2025678', 'Ana Maria Perez', 2),
        saved('3035678', 'Otra Persona', 3),
      ])
    ).toBe('2025678')
  })

  it('returns nothing without a match or without the last 4', () => {
    expect(savedDocumentFor(me, [saved('1019999', 'Ana Maria Perez', 1)])).toBeNull()
    expect(
      savedDocumentFor({ ...me, cedula_last_4: null }, [saved('1015678', 'Ana Maria Perez', 1)])
    ).toBeNull()
    expect(savedDocumentFor(null, [])).toBeNull()
  })
})
