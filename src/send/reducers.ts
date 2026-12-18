import { Actions as AppActions, UpdateConfigValuesAction } from 'src/app/actions'
import { REMOTE_CONFIG_VALUES_DEFAULTS } from 'src/firebase/remoteConfigValuesDefaults'
import { Recipient, areRecipientsEquivalent } from 'src/recipients/recipient'
import { REHYDRATE, RehydrateAction, getRehydratePayload } from 'src/redux/persist-helper'
import { ActionTypes, Actions } from 'src/send/actions'
import { timeDeltaInHours } from 'src/utils/time'

// Sets the limit of recent recipients we want to store
const RECENT_RECIPIENTS_TO_STORE = 8

// We need to know the last 24 hours of payments (for compliance reasons)
export interface PaymentInfo {
  timestamp: number
  amount: number
}

// A name the user gave to an address, kept only on this phone.
export interface SavedRecipient {
  address: string // lower case
  name: string
  savedAt: number
}

export interface LastSentInfo {
  tokenId: string
  amount: string // token units
  timestamp: number
}

export const MAX_SAVED_RECIPIENTS = 50
export const MAX_LAST_SENT_ENTRIES = 50
export const MAX_SAVED_RECIPIENT_NAME_LENGTH = 30

interface State {
  isSending: boolean
  recentRecipients: Recipient[]
  // Keep a list of recent (last 24 hours) payments
  recentPayments: PaymentInfo[]
  inviteRewardsVersion: string
  lastUsedTokenId?: string
  encryptedComment: string | null
  isEncryptingComment: boolean
  savedRecipients: SavedRecipient[]
  // Last successful send per lower case address, for the recipient list.
  lastSentByAddress: Record<string, LastSentInfo>
}

const initialState = {
  isSending: false,
  recentRecipients: [],
  recentPayments: [],
  inviteRewardsVersion: REMOTE_CONFIG_VALUES_DEFAULTS.inviteRewardsVersion,
  encryptedComment: null,
  isEncryptingComment: false,
  savedRecipients: [],
  lastSentByAddress: {},
}

export const sendReducer = (
  state: State = initialState,
  action: ActionTypes | RehydrateAction | UpdateConfigValuesAction
): State => {
  switch (action.type) {
    case REHYDRATE: {
      // Ignore some persisted properties
      return {
        ...state,
        ...getRehydratePayload(action, 'send'),
        isSending: false,
        encryptedComment: null,
        isEncryptingComment: false,
      }
    }
    case Actions.SEND_PAYMENT:
      return {
        ...state,
        isSending: true,
      }
    case Actions.SEND_PAYMENT_SUCCESS:
      const now = Date.now()
      // Keep only the last 24 hours
      const paymentsLast24Hours = state.recentPayments.filter(
        (p: PaymentInfo) => timeDeltaInHours(now, p.timestamp) < 24
      )
      const latestPayment: PaymentInfo = { amount: action.amount.toNumber(), timestamp: now }
      // Recents are written only once the send succeeded, so a failed send
      // never shows up as someone you already sent to.
      const withRecent = action.recipient
        ? storeLastSent(storeLatestRecentReducer(state, action.recipient), action, now)
        : state
      return {
        ...withRecent,
        isSending: false,
        recentPayments: [...paymentsLast24Hours, latestPayment],
        lastUsedTokenId: action.tokenId,
        encryptedComment: null,
      }
    case Actions.SEND_PAYMENT_FAILURE:
      return {
        ...state,
        isSending: false,
        encryptedComment: null,
      }
    case Actions.RECIPIENT_SAVED: {
      const address = action.address.toLowerCase()
      const name = action.name.trim().slice(0, MAX_SAVED_RECIPIENT_NAME_LENGTH)
      if (!name) {
        return state
      }
      const existing = state.savedRecipients.find((saved) => saved.address === address)
      const others = state.savedRecipients.filter((saved) => saved.address !== address)
      return {
        ...state,
        savedRecipients: [
          { address, name, savedAt: existing?.savedAt ?? Date.now() },
          ...others,
        ].slice(0, MAX_SAVED_RECIPIENTS),
      }
    }
    case Actions.RECIPIENT_REMOVED: {
      const address = action.address.toLowerCase()
      return {
        ...state,
        savedRecipients: state.savedRecipients.filter((saved) => saved.address !== address),
      }
    }
    case AppActions.UPDATE_REMOTE_CONFIG_VALUES:
      return {
        ...state,
        inviteRewardsVersion: action.configValues.inviteRewardsVersion,
      }
    default:
      return state
  }
}

const storeLastSent = (
  state: State,
  action: { amount: { toString: () => string }; tokenId: string; recipient: Recipient },
  now: number
): State => {
  const address = action.recipient.address?.toLowerCase()
  if (!address) {
    return state
  }
  // Only addresses still listed (recent or saved) keep their line.
  const listed = new Set([
    ...state.recentRecipients.map((recent) => recent.address?.toLowerCase()),
    ...state.savedRecipients.map((saved) => saved.address),
  ])
  const lastSentByAddress: Record<string, LastSentInfo> = {}
  for (const [key, value] of Object.entries(state.lastSentByAddress)) {
    if (listed.has(key)) {
      lastSentByAddress[key] = value
    }
  }
  lastSentByAddress[address] = {
    tokenId: action.tokenId,
    amount: action.amount.toString(),
    timestamp: now,
  }
  const newestFirst = Object.entries(lastSentByAddress)
    .sort(([, a], [, b]) => b.timestamp - a.timestamp)
    .slice(0, MAX_LAST_SENT_ENTRIES)
  return { ...state, lastSentByAddress: Object.fromEntries(newestFirst) }
}

const storeLatestRecentReducer = (state: State, newRecipient: Recipient) => {
  const recentRecipients = [
    newRecipient,
    ...state.recentRecipients.filter(
      (existingRecipient) => !areRecipientsEquivalent(newRecipient, existingRecipient)
    ),
  ].slice(0, RECENT_RECIPIENTS_TO_STORE)

  return {
    ...state,
    recentRecipients,
  }
}
