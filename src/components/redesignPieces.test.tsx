import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Text } from 'react-native'
import AlianzasRow from 'src/components/AlianzasRow'
import BalanceBlock from 'src/components/BalanceBlock'
import MoneyTile, { MoneyTileGrid } from 'src/components/MoneyTile'
import OptionRow from 'src/components/OptionRow'
import SectionTitle from 'src/components/SectionTitle'

describe('redesign shared pieces', () => {
  it('SectionTitle shows the action only with a handler', () => {
    const onAction = jest.fn()
    const { getByText, getByTestId, rerender, queryByTestId } = render(
      <SectionTitle title="Mi dinero" actionLabel="Ver todos" onAction={onAction} testID="S" />
    )
    expect(getByText('Mi dinero')).toBeTruthy()
    fireEvent.press(getByTestId('S/Action'))
    expect(onAction).toHaveBeenCalledTimes(1)

    rerender(<SectionTitle title="Mi dinero" actionLabel="Ver todos" testID="S" />)
    expect(queryByTestId('S/Action')).toBeNull()
  })

  it('OptionRow renders title, subtitle and right text and presses', () => {
    const onPress = jest.fn()
    const { getByText, getByTestId } = render(
      <OptionRow title="Perfil" subtitle="Tus datos" right="John" onPress={onPress} testID="R" />
    )
    expect(getByText('Perfil')).toBeTruthy()
    expect(getByText('Tus datos')).toBeTruthy()
    expect(getByText('John')).toBeTruthy()
    fireEvent.press(getByTestId('R'))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('AlianzasRow uses the neutral copy', () => {
    const onPress = jest.fn()
    const { getByText, getByTestId } = render(<AlianzasRow onPress={onPress} />)
    expect(getByText('alianzas.row.title')).toBeTruthy()
    expect(getByText('alianzas.row.subtitle')).toBeTruthy()
    fireEvent.press(getByTestId('AlianzasRow'))
    expect(onPress).toHaveBeenCalled()
  })

  it('BalanceBlock shows actions, or the empty state instead of them', () => {
    const onRecharge = jest.fn()
    const actions = [
      { id: 'recharge', label: 'Recargar', icon: <Text>+</Text>, onPress: onRecharge, testID: 'A' },
    ]
    const { getByText, getByTestId, rerender, queryByTestId } = render(
      <BalanceBlock label="Tu plata" amount="COP$10.00" secondary="≈ US$0.01" actions={actions} />
    )
    expect(getByText('COP$10.00')).toBeTruthy()
    expect(getByText('≈ US$0.01')).toBeTruthy()
    fireEvent.press(getByTestId('A'))
    expect(onRecharge).toHaveBeenCalled()

    const onEmpty = jest.fn()
    rerender(
      <BalanceBlock
        label="Tu plata"
        amount="COP$0.00"
        secondary="≈ US$0.00"
        actions={actions}
        empty={{ text: 'Agrega Pesos', ctaLabel: 'Recargar', onPress: onEmpty, testID: 'E' }}
      />
    )
    expect(queryByTestId('A')).toBeNull()
    expect(getByText('Agrega Pesos')).toBeTruthy()
    fireEvent.press(getByTestId('E'))
    expect(onEmpty).toHaveBeenCalled()
  })

  it('MoneyTileGrid renders every tile', () => {
    const onPress = jest.fn()
    const { getByTestId, getByText } = render(
      <MoneyTileGrid testID="G">
        <MoneyTile kind="pesos" label="Pesos" value="COP$1.00" onPress={onPress} />
        <MoneyTile kind="dollars" label="Dólares" value="US$1.00" onPress={onPress} />
        <MoneyTile kind="gold" label="Oro" value="COP$2.00" onPress={onPress} />
      </MoneyTileGrid>
    )
    expect(getByText('US$1.00')).toBeTruthy()
    fireEvent.press(getByTestId('MoneyTile/gold'))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('MoneyTile is flat: no shadow or elevation anywhere in the tile', () => {
    const tree = render(
      <MoneyTileGrid>
        <MoneyTile kind="pesos" label="Pesos" value="COP$1.00" onPress={jest.fn()} />
        <MoneyTile kind="gold" label="Oro" value="COP$2.00" onPress={jest.fn()} full />
      </MoneyTileGrid>
    ).toJSON()
    expect(JSON.stringify(tree)).not.toMatch(/shadow|elevation/i)
  })
})

describe('fitValueSize', () => {
  const { fitValueSize } = jest.requireActual('src/components/MoneyTile')
  it('keeps the default size when the amount fits', () => {
    expect(fitValueSize('US$49.28', 402, false)).toBe(17)
  })
  it('shrinks a long amount on a 320 wide phone but never below 12', () => {
    const size = fitValueSize('COP$190,820.51', 320, false)
    expect(size).toBeLessThan(17)
    expect(size).toBeGreaterThanOrEqual(12)
    expect(fitValueSize('COP$1,234,567,890.12', 320, false)).toBe(12)
  })
})
