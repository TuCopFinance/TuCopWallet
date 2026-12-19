// Error class name only. viem errors can embed the RPC URL (and any key in
// it) in their message, and warn logs end up as Sentry breadcrumbs.
export function errorNameOnly(error: unknown): string {
  return error instanceof Error ? error.name : typeof error
}
