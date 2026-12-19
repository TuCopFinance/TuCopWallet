import { WalletConnectPairingOrigin } from 'src/analytics/types'

// Kept in memory on purpose: a cancelled or in-flight pairing only matters for this app session.
const origins = new Map<string, WalletConnectPairingOrigin>()
const cancelledTopics = new Set<string>()
let lastTopic: string | null = null
let loadingCancelled = false

export function startPairingLoading() {
  loadingCancelled = false
  lastTopic = null
}

export function recordPairing(topic: string, origin: WalletConnectPairingOrigin) {
  origins.set(topic, origin)
  lastTopic = topic
  if (loadingCancelled) {
    cancelledTopics.add(topic)
  }
}

export function cancelPairing() {
  loadingCancelled = true
  if (lastTopic) {
    cancelledTopics.add(lastTopic)
  }
}

export function isPairingLoadingCancelled() {
  return loadingCancelled
}

export function isPairingCancelled(topic: string) {
  return cancelledTopics.has(topic)
}

export function getPairingOrigin(topic: string) {
  return origins.get(topic)
}

export function _resetPairingState() {
  origins.clear()
  cancelledTopics.clear()
  lastTopic = null
  loadingCancelled = false
}
