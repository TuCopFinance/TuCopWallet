import BigNumber from 'bignumber.js'
import {
  neeruFreeWindowDaysSelector,
  neeruPenaltyPercentSelector,
} from 'src/earn/neeru/configSelectors'
import { useSelector } from 'src/redux/hooks'

export interface NeeruTerms {
  // "20" or "12,5", ready for a {{percentage}}% text; null when unknown.
  percentage: string | null
  freeDays: number | null
}

// Early-exit charge and free window from the backend catalogue. Callers show
// a text without the figure when a value is null, never a default number.
export function useNeeruTerms(categoryId: number | null): NeeruTerms {
  const penalty = useSelector((state) => neeruPenaltyPercentSelector(state, categoryId))
  const freeDays = useSelector((state) => neeruFreeWindowDaysSelector(state, categoryId))
  return {
    percentage: penalty === null ? null : new BigNumber(penalty).decimalPlaces(2).toFormat(),
    freeDays,
  }
}
