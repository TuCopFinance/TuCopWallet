// Holds the recovery phrase between the phrase screen and the restore step.
// Module memory only: never redux, navigation params, action payloads or logs.
let pendingPhrase: string | null = null

export const pendingImport = {
  set(phrase: string) {
    pendingPhrase = phrase
  },
  get(): string | null {
    return pendingPhrase
  },
  clear() {
    pendingPhrase = null
  },
}
