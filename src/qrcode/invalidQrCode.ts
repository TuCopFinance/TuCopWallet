// The scanner shows an inline notice for a code it cannot use (s2-08). The
// saga that parses the code tells the mounted scanner through this listener
// instead of a top banner. Nothing is persisted.
type Listener = () => void

const listeners = new Set<Listener>()

export function onInvalidQrCode(listener: Listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Returns false when no scanner is listening, so the caller can fall back.
export function notifyInvalidQrCode(): boolean {
  listeners.forEach((listener) => listener())
  return listeners.size > 0
}
