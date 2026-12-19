import { useFocusEffect } from '@react-navigation/native'
import { useCallback, useEffect, useState } from 'react'

// A one-shot notice passed as a route param: shown once, then the param is
// cleared so going back to the screen later does not show it again.
export function useRouteNotice<T>(notice: T | undefined, clearParam: () => void) {
  const [shown, setShown] = useState<T | undefined>(notice)

  useEffect(() => {
    if (notice !== undefined) {
      setShown(notice)
      clearParam()
    }
  }, [notice])

  useFocusEffect(
    useCallback(() => {
      return () => setShown(undefined)
    }, [])
  )

  return [shown, () => setShown(undefined)] as const
}
