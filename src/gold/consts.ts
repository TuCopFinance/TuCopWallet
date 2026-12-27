// Smallest gold buy: below these the route fails its minimum-input checks.
export const MIN_COPM_AMOUNT = 50
export const MIN_AMOUNT_USD = 0.009

// Gold error state value when the send-time check refused to sign because the
// spent token cannot cover amount + fee. The confirm screen maps it to copy.
export const SPEND_BALANCE_SHORT = 'spend_balance_short'

// Fixed price used only when every price source fails. Never a market price:
// older builds saved it as one, so it is dropped on load.
export const FALLBACK_GOLD_PRICE_USD = 3050
