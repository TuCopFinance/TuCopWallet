import BigNumber from 'bignumber.js'
import type { TFunction } from 'i18next'
import React from 'react'
import { useTranslation } from 'react-i18next'
import ExpandableRow from 'src/components/ExpandableRow'
import LineItemRow from 'src/components/LineItemRow'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { exchangeAmountLabel } from 'src/swap/exchangeFormat'
import { TokenBalance } from 'src/tokens/slice'

type LossFigure = { percent: string; measured?: boolean }
type LossMoney = { amount: string; measured?: boolean }

// The one loss figure a review shows: the same percent that decides the
// 5% / 15% limits, price and our fee counted once.
export function lossRowLabel(t: TFunction, figure: LossFigure): string {
  const percent = new BigNumber(figure.percent)
  if (!percent.isFinite()) return ''
  if (figure.measured === false) {
    return t('swapFlow.review.lossAtLeast', { percent: percent.toFormat(1) })
  }
  if (!percent.gt(0)) return t('swapFlow.review.lossValue', { percent: '0' })
  if (percent.lt(0.1)) return t('swapFlow.review.lossUnder')
  return t('swapFlow.review.lossValue', { percent: percent.toFormat(1) })
}

export function lossMoneyLabel(
  t: TFunction,
  figure: LossMoney,
  token: Pick<TokenBalance, 'tokenId' | 'symbol'> | undefined
): string {
  const amount = exchangeAmountLabel(token, figure.amount)
  return figure.measured === false ? t('swapFlow.review.lossAmountAtLeast', { amount }) : amount
}

export function DetailLine({
  label,
  value,
  titleIcon,
  testID,
}: {
  label: string
  value?: string
  titleIcon?: React.ReactNode
  testID?: string
}) {
  return (
    <LineItemRow
      title={label}
      amount={value}
      titleIcon={titleIcon}
      textStyle={detailText}
      testID={testID}
    />
  )
}

// "Ver detalle" under the three visible rows (Pagas / Recibes / Perdida).
// When the loss could not be measured it says so first, never as 0.
export function ReviewDetails({
  unmeasured,
  children,
  testID,
}: {
  unmeasured?: boolean
  children?: React.ReactNode
  testID: string
}) {
  const { t } = useTranslation()
  if (!unmeasured && !React.Children.toArray(children).length) return null
  return (
    <ExpandableRow title={t('swapFlow.review.details')} testID={testID}>
      {unmeasured && (
        <DetailLine
          label={t('swapFlow.review.loss')}
          value={t('swapFlow.review.lossUnmeasured')}
          testID={`${testID}/LossUnmeasured`}
        />
      )}
      {children}
    </ExpandableRow>
  )
}

const detailText = { ...typeScale.bodySmall, color: Colors.gray4 }
