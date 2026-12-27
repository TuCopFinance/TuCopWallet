import { useEffect, useState } from 'react'
import { LossOffer } from 'src/swap/quoteGuards'

// The loss the person accepted on the review, for the amount and pair on
// screen only. It lives in this hook's state: never saved, so a resumed or
// reopened review asks again.
export function useLossAcceptance(resetKey: string, offer: LossOffer | null, offerSource: unknown) {
  const [accepted, setAccepted] = useState<LossOffer | null>(null)
  const [lastAcceptedBps, setLastAcceptedBps] = useState<number | null>(null)

  useEffect(() => {
    setAccepted(null)
    setLastAcceptedBps(null)
  }, [resetKey])

  // A new refusal after accepting means the price moved: ask again.
  useEffect(() => {
    if (offer && accepted) setAccepted(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offerSource])

  return {
    accepted,
    changed: !!offer && lastAcceptedBps !== null && offer.totalBps > lastAcceptedBps,
    accept(next: LossOffer) {
      setAccepted(next)
      setLastAcceptedBps(next.totalBps)
    },
    unaccept() {
      setAccepted(null)
    },
  }
}
