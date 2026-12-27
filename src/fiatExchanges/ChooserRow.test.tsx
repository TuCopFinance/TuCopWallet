import { render } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet, Text } from 'react-native'
import ChooserRow from 'src/fiatExchanges/ChooserRow'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'

const base = {
  testID: 'Row',
  icon: <Text>i</Text>,
  serviceName: 'Rampa Externa',
  body: 'body',
  onPress: jest.fn(),
}

describe('ChooserRow', () => {
  it('shows the short line small and grey', () => {
    const { getByTestId } = render(<ChooserRow {...base} summary="En minutos" />)
    const style = StyleSheet.flatten(getByTestId('Row-summary').props.style)
    expect(style.fontSize).toBe(typeScale.bodyXSmall.fontSize)
    expect(style.color).toBe(Colors.gray4)
  })

  it('shows the description of a long row small and grey too (Enviar)', () => {
    const { getByText } = render(<ChooserRow {...base} body="Pega una direccion" />)
    const style = StyleSheet.flatten(getByText('Pega una direccion').props.style)
    expect(style.fontSize).toBe(typeScale.bodyXSmall.fontSize)
    expect(style.color).toBe(Colors.gray4)
  })

  it('keeps a reason that says why or what to do', () => {
    const { getByTestId } = render(
      <ChooserRow
        {...base}
        summary="En minutos"
        disabledPill="No disponible"
        disabledReason="Puedes intentarlo con Dolares."
      />
    )
    expect(getByTestId('Row-pill')).toHaveTextContent('No disponible')
    expect(getByTestId('Row-note')).toHaveTextContent('Puedes intentarlo con Dolares.')
  })

  it('does not repeat the pill as the reason', () => {
    const short = render(
      <ChooserRow
        {...base}
        summary="En minutos"
        disabledPill="No disponible"
        disabledReason="No disponible"
      />
    )
    expect(short.getByTestId('Row-pill')).toHaveTextContent('No disponible')
    expect(short.queryByTestId('Row-note')).toBeNull()
    expect(short.getByTestId('Row').props.accessibilityState).toEqual({ disabled: true })

    const long = render(
      <ChooserRow {...base} disabledPill="No disponible" disabledReason="No disponible" />
    )
    expect(long.queryByTestId('Row-note')).toBeNull()
  })
})
