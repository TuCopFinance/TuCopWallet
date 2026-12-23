// Smallest gold buy: below these the route fails its minimum-input checks.
export const MIN_COPM_AMOUNT = 50
export const MIN_AMOUNT_USD = 0.009

// Gold error state value when the send-time check refused to sign because the
// spent token cannot cover amount + fee. The confirm screen maps it to copy.
export const SPEND_BALANCE_SHORT = 'spend_balance_short'
