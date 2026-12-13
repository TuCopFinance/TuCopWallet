import { render } from '@testing-library/react-native'
import * as React from 'react'
import { Text } from 'react-native'
import CustomHeader from 'src/components/header/CustomHeader'

describe('CustomHeader', () => {
  it('centers the title over the whole header by default', () => {
    const { getByTestId, queryByTestId } = render(
      <CustomHeader title="Enviar" left={<Text>left</Text>} right={<Text>right</Text>} />
    )
    expect(getByTestId('CustomHeaderTitle')).toHaveTextContent('Enviar')
    expect(queryByTestId('CustomHeaderTitleInRow')).toBeNull()
  })

  it('keeps the title on one line between the buttons when asked to', () => {
    const { getByTestId } = render(
      <CustomHeader
        titleBetweenButtons
        title="Enviar"
        left={<Text>left</Text>}
        right={<Text>right</Text>}
      />
    )
    expect(getByTestId('CustomHeaderTitleInRow')).toHaveStyle({ flex: 1, minWidth: 0 })
    expect(getByTestId('CustomHeaderTitle').props.numberOfLines).toBe(1)
  })
})
