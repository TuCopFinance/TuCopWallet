import { useNavigation } from '@react-navigation/native'
import React, { useLayoutEffect, useRef } from 'react'
import BackButton from 'src/components/BackButton'
import { headerWithBackButton } from 'src/navigator/Headers'
import { ClientLimitsHalf, ClientServiceLimits } from 'src/tucopramp/clientLimits'
import useBackHandler from 'src/utils/useBackHandler'

// While a step after the first is on screen, back (header button and Android) returns to
// the previous step instead of leaving the flow.
export function useStepBack(onStepBack: (() => void) | null) {
  const navigation = useNavigation()
  const onStepBackRef = useRef(onStepBack)
  onStepBackRef.current = onStepBack
  const active = !!onStepBack
  const overridden = useRef(false)

  useBackHandler(() => {
    if (!onStepBackRef.current) return false
    onStepBackRef.current()
    return true
  }, [active])

  useLayoutEffect(() => {
    if (active) {
      navigation.setOptions({
        headerLeft: () => <BackButton onPress={() => onStepBackRef.current?.()} />,
        gestureEnabled: false,
      })
      overridden.current = true
    } else if (overridden.current) {
      navigation.setOptions({ headerLeft: headerWithBackButton.headerLeft, gestureEnabled: true })
      overridden.current = false
    }
  }, [navigation, active])
}

export interface AmountBounds {
  min: number
  max: number
  // What the level still allows today and this month (the smaller one), when it is a hard cap.
  remaining: number | null
  // The level cannot use this service right now.
  blocked: boolean
}

const toNumber = (value: string | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

// The range an amount must fall in before asking for a quote: the per-order range of the
// ramp narrowed by the person's level, so a refusal by the level is caught on the amount step.
export function p2pAmountBounds(
  order: { min_order_cop: number; max_order_cop: number },
  level: ClientLimitsHalf | null,
  service: ClientServiceLimits | null | undefined
): AmountBounds {
  let min = order.min_order_cop
  let max = order.max_order_cop
  const opMin = toNumber(service?.min_per_operation)
  const opMax = toNumber(service?.max_per_operation)
  if (opMin !== null) min = Math.max(min, opMin)
  if (opMax !== null) max = Math.min(max, opMax)
  let remaining: number | null = null
  if (service && service.limit_kind !== 'soft') {
    const day = toNumber(service.day?.remaining)
    const month = toNumber(service.month?.remaining)
    remaining = day === null ? month : month === null ? day : Math.min(day, month)
  }
  const blocked = !!level?.blocked || service?.available === false
  return { min, max, remaining, blocked }
}

export function isAmountInBounds(amount: number, bounds: AmountBounds): boolean {
  if (bounds.blocked) return false
  if (amount < bounds.min || amount > bounds.max) return false
  return bounds.remaining === null || amount <= bounds.remaining
}
