import { fireEvent, render } from '@testing-library/react-native'
import React, { useState } from 'react'
import { LossCheck, LossNotice, lossPercentLabel } from 'src/swap/LossAcceptance'
import { LossOffer } from 'src/swap/quoteGuards'

const offer: LossOffer = {
  totalBps: 900,
  percent: '9.0',
  side: 'sell',
  amount: '18000',
  receive: '45',
}

function Harness({ onTry }: { onTry?: () => void }) {
  const [accepted, setAccepted] = useState(false)
  return (
    <LossCheck
      offer={offer}
      accepted={accepted}
      pesos="tryDollars"
      tryUpTo={onTry ? { label: 'try', onPress: onTry } : undefined}
      onAccept={() => setAccepted(true)}
      onUnaccept={() => setAccepted(false)}
      testID="Loss"
    />
  )
}

describe('LossCheck', () => {
  it('ticks only through Acepto and unticks with one tap', () => {
    const { getByTestId, queryByTestId } = render(<Harness />)
    expect(getByTestId('Loss/Box/unchecked')).toBeTruthy()

    fireEvent.press(getByTestId('Loss/Check'))
    fireEvent.press(getByTestId('Loss/Back'))
    expect(getByTestId('Loss/Box/unchecked')).toBeTruthy()

    fireEvent.press(getByTestId('Loss/Accept'))
    expect(getByTestId('Loss/Box/checked')).toBeTruthy()

    fireEvent.press(getByTestId('Loss/Check'))
    expect(queryByTestId('Loss/Box/checked')).toBeNull()
  })

  it('shows the loss only as a percent, plus the wait hint and the Dolares hint in the sheet', () => {
    const { getByText, queryByText } = render(<Harness />)
    expect(getByText(/swapFlow\.loss\.check.*"percent":"9"/)).toBeTruthy()
    expect(getByText(/swapFlow\.loss\.sheetTitle.*"percent":"9"/)).toBeTruthy()
    expect(queryByText(/amount|18000|18\.000/)).toBeNull()
    expect(getByText('swapFlow.loss.sheetWait')).toBeTruthy()
    expect(getByText('pesosUnavailable.tryDollars')).toBeTruthy()
  })

  it('offers the smaller amount only with a real quote behind it', () => {
    const onTry = jest.fn()
    const { getByTestId } = render(<Harness onTry={onTry} />)
    fireEvent.press(getByTestId('Loss/TryUpTo'))
    expect(onTry).toHaveBeenCalled()
    const without = render(<Harness />)
    expect(without.queryByTestId('Loss/TryUpTo')).toBeNull()
  })
})

describe('LossNotice', () => {
  it('says the new loss after a worse price', () => {
    const { getByText, rerender } = render(<LossNotice offer={offer} changed={false} testID="N" />)
    expect(getByText(/swapFlow\.loss\.notice.*"percent":"9"/)).toBeTruthy()
    rerender(<LossNotice offer={offer} changed testID="N" />)
    expect(getByText(/swapFlow\.loss\.changed.*"percent":"9"/)).toBeTruthy()
  })
})

describe('lossPercentLabel', () => {
  it('uses the review row figure: one decimal, comma, no trailing zero', () => {
    expect(lossPercentLabel({ ...offer, percent: '12.5' })).toBe('12,5')
    expect(lossPercentLabel({ ...offer, percent: '9.0' })).toBe('9')
  })
})
