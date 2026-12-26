import type { TFunction } from 'i18next'

// Appends TuCOPRamp's request id, when there is one, so support can find the
// call.
export function withSupportCode(
  t: TFunction,
  message: string,
  requestId: string | null | undefined
): string {
  return requestId ? `${message}\n${t('bridgeramp.supportCode', { requestId })}` : message
}
