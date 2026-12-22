// Names for the revert selectors seen on gold and swap routes, so analytics
// carries a readable name without shipping every ABI. Unknown selectors stay
// unnamed; the selector itself still goes to Sentry.
const REVERT_NAMES: Record<string, string> = {
  '0x08c379a0': 'Error',
  '0x4e487b71': 'Panic',
  '0xd81b2f2e': 'AllowanceExpired',
  '0x5c0dee5d': 'CallFailed',
  '0x8b063d73': 'V4TooLittleReceived',
  '0xe450d38c': 'ERC20InsufficientBalance',
  '0xfb8f41b2': 'ERC20InsufficientAllowance',
}

export function revertNameForSelector(selector: string | undefined): string | undefined {
  if (!selector) return undefined
  return REVERT_NAMES[selector.toLowerCase()]
}
