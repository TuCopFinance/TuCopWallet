import { useCallback, useEffect, useRef, useState } from 'react'
import { ProofKind, getProofFile } from 'src/tucopramp/api'
import { FetchedFile } from 'src/tucopramp/client'
import { TucopRampError } from 'src/tucopramp/types'
import { useTucopRampAuth } from 'src/tucopramp/useP2POrders'
import Logger from 'src/utils/Logger'

const TAG = 'tucopramp/proof'

type ProofFileKind = 'image' | 'pdf'

const FILE_KINDS: Record<string, ProofFileKind> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/heic': 'image',
  'application/pdf': 'pdf',
}

export interface ProofFile {
  kind: ProofFileKind
  contentType: string
  base64: string
}

type ProofFileState =
  | { status: 'loading' }
  | { status: 'ready'; file: ProofFile }
  // No receipt attached to the order yet: not an error.
  | { status: 'missing' }
  | { status: 'error' }

const MISSING_CODES: readonly string[] = ['proof_not_found', 'order_not_found']

function toProofFile(fetched: FetchedFile): ProofFile | null {
  const kind = FILE_KINDS[fetched.contentType]
  if (!kind || fetched.base64.length === 0) return null
  return { kind, contentType: fetched.contentType, base64: fetched.base64 }
}

// Loads one receipt file while `enabled`. The bytes live only in this hook's
// state: they are never stored, logged or put in Redux.
export function useProofFile(
  orderId: string,
  kind: ProofKind,
  enabled: boolean
): ProofFileState & { retry: () => void } {
  const resolveAuth = useTucopRampAuth()
  const [state, setState] = useState<ProofFileState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const current = useRef(0)

  useEffect(() => {
    if (!enabled) {
      setState({ status: 'loading' })
      return
    }
    const request = ++current.current
    setState({ status: 'loading' })
    resolveAuth()
      .then((auth) => getProofFile(auth, orderId, kind))
      .then((fetched) => {
        if (request !== current.current) return
        const file = toProofFile(fetched)
        if (!file) {
          Logger.warn(TAG, `unexpected proof file type ${fetched.contentType || 'none'}`)
          setState({ status: 'error' })
          return
        }
        setState({ status: 'ready', file })
      })
      .catch((err) => {
        if (request !== current.current) return
        const code = err instanceof TucopRampError ? err.code : 'unknown'
        if (MISSING_CODES.includes(code)) {
          setState({ status: 'missing' })
          return
        }
        Logger.warn(TAG, `proof file ${kind} failed: ${code}`)
        setState({ status: 'error' })
      })
    return () => {
      current.current++
    }
  }, [enabled, orderId, kind, attempt, resolveAuth])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { ...state, retry }
}
