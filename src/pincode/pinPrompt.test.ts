import { consumePinPrompt, setNextPinPrompt } from 'src/pincode/pinPrompt'

describe('pinPrompt', () => {
  afterEach(() => setNextPinPrompt(null))

  it('returns null when nothing was set', () => {
    expect(consumePinPrompt()).toBeNull()
  })

  it('hands the prompt out once', () => {
    setNextPinPrompt({ title: 'Confirma con tu PIN', subtitle: 'Vas a restaurar tu billetera' })
    expect(consumePinPrompt()).toEqual({
      title: 'Confirma con tu PIN',
      subtitle: 'Vas a restaurar tu billetera',
    })
    expect(consumePinPrompt()).toBeNull()
  })

  it('can be cleared before it is used', () => {
    setNextPinPrompt({ title: 'x' })
    setNextPinPrompt(null)
    expect(consumePinPrompt()).toBeNull()
  })
})
