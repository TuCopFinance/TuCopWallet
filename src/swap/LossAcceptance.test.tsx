import { fireEvent, render } from '@testing-library/react-native'
import React, { useState } from 'react'
import { LossCheck, LossNotice } from 'src/swap/LossAcceptance'
import { LossOffer } from 'src/swap/quoteGuards'
import networkConfig from 'src/web3/networkConfig'

const pesos = { tokenId: networkConfig.copmTokenId, symbol: 'COPm' }
const dollars = { tokenId: networkConfig.usdtTokenId, symbol: 'USDT' }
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
      sellToken={pesos}
      buyToken={dollars}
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

  it('shows the loss, the wait hint and the Dolares hint in the sheet', () => {
    const { getByText } = render(<Harness />)
    expect(getByText(/swapFlow.loss.check/)).toBeTruthy()
    expect(getByText(/swapFlow.loss.sheetTitle/)).toBeTruthy()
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
    const { getByText, rerender } = render(
      <LossNotice offer={offer} changed={false} sellToken={pesos} buyToken={dollars} testID="N" />
    )
    expect(getByText(/swapFlow.loss.notice/)).toBeTruthy()
    rerender(<LossNotice offer={offer} changed sellToken={pesos} buyToken={dollars} testID="N" />)
    expect(getByText(/swapFlow.loss.changed/)).toBeTruthy()
  })
})
