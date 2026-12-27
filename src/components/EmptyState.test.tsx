import { render } from '@testing-library/react-native'
import React from 'react'
import { Text } from 'react-native'
import EmptyState from 'src/components/EmptyState'
import Colors from 'src/styles/colors'

describe('EmptyState', () => {
  it('shows the icon, the title and one gray line, with no card frame', () => {
    const { getByTestId, getByText } = render(
      <EmptyState icon={<Text>icon</Text>} title="Title" body="Body" testID="Empty" />
    )
    expect(getByText('icon')).toBeTruthy()
    expect(getByText('Title')).toBeTruthy()
    expect(getByText('Body')).toHaveStyle({ color: Colors.gray4 })
    expect(getByTestId('Empty')).not.toHaveStyle({ borderWidth: 1 })
  })

  it('leaves the line out when there is no body', () => {
    const { queryByText } = render(<EmptyState icon={null} title="Title" />)
    expect(queryByText('Body')).toBeNull()
  })
})
