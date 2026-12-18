// How many words the restore check autocorrected, so WalletRestored can say so once.
// Module memory only, and only a count: never the phrase or the words.
let correctedWords = 0

export const phraseCorrectionNotice = {
  set(count: number) {
    correctedWords = count
  },
  clear() {
    correctedWords = 0
  },
  // Returns the count once, then forgets it.
  consume(): number {
    const count = correctedWords
    correctedWords = 0
    return count
  },
}

export function countChangedWords(original: string, corrected: string): number {
  const before = original.split(' ')
  const after = corrected.split(' ')
  const length = Math.max(before.length, after.length)
  let changed = 0
  for (let i = 0; i < length; i++) {
    if (before[i] !== after[i]) changed++
  }
  return changed
}
