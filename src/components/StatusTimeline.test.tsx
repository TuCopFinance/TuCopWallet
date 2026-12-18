import { render } from '@testing-library/react-native'
import * as React from 'react'
import StatusTimeline from 'src/components/StatusTimeline'

describe('StatusTimeline', () => {
  it('renders every step with its state and reads title and subtitle together', () => {
    const { getByTestId, getByText } = render(
      <StatusTimeline
        testID="timeline"
        steps={[
          { title: 'Arrived', subtitle: 'US$20,00', state: 'done' },
          { title: 'Change', subtitle: 'Banking hours', state: 'current' },
          { title: 'In wallet', state: 'pending' },
        ]}
      />
    )

    expect(getByTestId('timeline/0/done')).toHaveProp('accessibilityLabel', 'Arrived. US$20,00')
    expect(getByTestId('timeline/1/current')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ selected: true })
    )
    expect(getByTestId('timeline/2/pending')).toHaveProp('accessibilityLabel', 'In wallet')
    expect(getByText('Banking hours')).toBeTruthy()
  })
})
