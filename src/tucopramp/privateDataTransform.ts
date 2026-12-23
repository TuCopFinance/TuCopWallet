import { createTransform } from 'redux-persist'
import type { State } from 'src/tucopramp/slice'

// The buyer profile (/me) and the saved payout profiles carry name, cedula,
// email, phone, bank account and Bre-B key. Once they are in the keychain
// (see privateDataSaga) they stay out of the redux-persist file. Until then
// they keep going to disk as before, so a keychain failure loses nothing.
let privateDataInKeychain = false

export function setTucoprampPrivateDataInKeychain(value: boolean) {
  privateDataInKeychain = value
}

// Only what the tucopramp REHYDRATE handler reads back is written to disk.
// The rest (orders, order detail, last payout, flow status) never survives a
// restart anyway, and some of it holds payout details.
export function tucoprampPersistedState(state: State, secured: boolean) {
  return {
    banks: state.banks,
    receivingAccount: state.receivingAccount,
    userProfile: secured ? null : state.userProfile,
    limits: state.limits,
    offramp: {
      pendingIdempotencyKey: state.offramp.pendingIdempotencyKey,
      pendingRequestFingerprint: state.offramp.pendingRequestFingerprint,
      savedPayoutProfiles: secured ? [] : state.offramp.savedPayoutProfiles,
    },
    onramp: {
      pendingIdempotencyKey: state.onramp.pendingIdempotencyKey,
      pendingRequestFingerprint: state.onramp.pendingRequestFingerprint,
    },
  }
}

export const tucoprampPrivateDataTransform = createTransform<State, any>(
  (inboundState) =>
    inboundState ? tucoprampPersistedState(inboundState, privateDataInKeychain) : inboundState,
  (outboundState) => outboundState,
  { whitelist: ['tucopramp'] }
)
