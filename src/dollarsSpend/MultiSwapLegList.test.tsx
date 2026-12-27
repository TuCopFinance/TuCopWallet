import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import MultiSwapLegList from 'src/dollarsSpend/MultiSwapLegList'
import { LegStatus } from 'src/dollarsSpend/slice'
import { SpendStep } from 'src/dollarsSpend/types'

const step: SpendStep = {
  tokenId: 'celo-mainnet:0xusdt',
  symbol: 'USDT',
  amountUsd: new BigNumber(10),
  amountTokenWhole: new BigNumber(10),
  decimals: 6,
}

function failedLeg(errorMessage: string): LegStatus {
  return {
    status: 'failed',
    attempt: 1,
    txHash: null,
    errorMessage,
  } as LegStatus
}

describe('MultiSwapLegList', () => {
  it('names the leg as Dólares, never the coin ticker', () => {
    const pending = { status: 'pending', attempt: 0, txHash: null, errorMessage: null } as LegStatus
    const { getByText, queryByText } = render(
      <MultiSwapLegList plannedSteps={[step]} legStatuses={[pending]} />
    )
    expect(getByText('Dólares')).toBeTruthy()
    expect(queryByText('USDT')).toBeNull()
  })

  it('shows legs that were never tried as skipped, not as waiting', () => {
    const skipped = { status: 'skipped', attempt: 0, txHash: null, errorMessage: null } as LegStatus
    const { getByTestId, queryByTestId } = render(
      <MultiSwapLegList plannedSteps={[step]} legStatuses={[skipped]} />
    )
    expect(getByTestId('MultiSwapLegList/icon-skipped')).toBeTruthy()
    expect(getByTestId('MultiSwapLegList/leg-0/skipped')).toHaveTextContent(
      'dollarsSpend.legList.skipped'
    )
    expect(queryByTestId('MultiSwapLegList/icon-pending')).toBeNull()
  })

  it('shows a plain message instead of the raw error in the leg detail', () => {
    const raw =
      'Execution reverted for an unknown reason. Details: execution reverted Version: viem@2'
    const { getByTestId, queryByText } = render(
      <MultiSwapLegList plannedSteps={[step]} legStatuses={[failedLeg(raw)]} />
    )
    fireEvent.press(getByTestId('MultiSwapLegList/leg-0/toggle'))
    expect(getByTestId('MultiSwapLegList/leg-0/detail')).toHaveTextContent(/result\.revert/)
    expect(queryByText(raw)).toBeNull()
  })

  it('falls back to the generic message for unclassified errors', () => {
    const { getByTestId } = render(
      <MultiSwapLegList
        plannedSteps={[step]}
        legStatuses={[failedLeg('Missing or invalid parameters.')]}
      />
    )
    fireEvent.press(getByTestId('MultiSwapLegList/leg-0/toggle'))
    expect(getByTestId('MultiSwapLegList/leg-0/detail')).toHaveTextContent(/result\.unknown/)
  })
})
