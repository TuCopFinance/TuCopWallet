// One-shot title/subtitle for the next PincodeEnter screen. In memory only.
export interface PinPrompt {
  title?: string
  subtitle?: string
}

let nextPrompt: PinPrompt | null = null

export function setNextPinPrompt(prompt: PinPrompt | null) {
  nextPrompt = prompt
}

export function consumePinPrompt(): PinPrompt | null {
  const prompt = nextPrompt
  nextPrompt = null
  return prompt
}
