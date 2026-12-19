// The claim window reverted with no reason and no claim history explains it: this week's
// claim may already exist. Retrying does not change that, and it is not an RPC failure.
export class ClaimWindowUnknownError extends Error {
  readonly code = 'claim_window_unknown'
  constructor() {
    super('subsidy claim window unknown: bare revert and no claim history')
    this.name = 'ClaimWindowUnknownError'
  }
}

export class StatusTimeoutError extends Error {
  constructor() {
    super('subsidy status read timed out')
    this.name = 'StatusTimeoutError'
  }
}
