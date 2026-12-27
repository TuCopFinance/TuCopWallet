import BigNumber from 'bignumber.js'

export function ouncesLabel(amount: BigNumber.Value) {
  return new BigNumber(amount).toFormat(6, BigNumber.ROUND_DOWN)
}
