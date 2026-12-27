import { render } from '@testing-library/react-native'
import React from 'react'
import ActivityCardSection from 'src/points/ActivityCardSection'
import { getFeatureGate } from 'src/statsig'

jest.mock('src/statsig')

const swap = { activityId: 'swap' as const, pointsAmount: 10, completed: false }

describe('ActivityCardSection', () => {
  it('offers the swap activity while Cambiar is on', () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    const { getByTestId } = render(
      <ActivityCardSection pointsActivities={[swap]} onCardPress={jest.fn()} />
    )
    expect(getByTestId('ActivityCard/swap')).toBeTruthy()
  })

  it('with Cambiar off, keeps the swap activity only if it is already done', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const pending = render(
      <ActivityCardSection pointsActivities={[swap]} onCardPress={jest.fn()} />
    )
    expect(pending.queryByTestId('ActivityCard/swap')).toBeNull()
    const done = render(
      <ActivityCardSection
        pointsActivities={[{ ...swap, completed: true }]}
        onCardPress={jest.fn()}
      />
    )
    expect(done.getByTestId('ActivityCard/swap')).toBeTruthy()
  })
})
