import { REHYDRATE } from 'redux-persist'
import reducer, {
  depositBaselineUpdated,
  depositConvertAmountAdjusted,
  depositDetected,
  depositReady,
  depositRebaselined,
  depositSettled,
  depositReceiveChosen,
  depositArrivedInDollars,
  depositDoneDismissed,
  initialState,
  MAX_RECORDED_PAYMENTS,
  MAX_SAVED_PAYEES,
  onboardingFailed,
  payeeSaved,
  payPendingCleared,
  payPendingSaved,
  payRecordDropped,
  swapBroadcast,
  swapConfirmed,
  swapFailed,
  swapSubmitting,
  withdrawCreating,
  withdrawFailed,
  withdrawReady,
  withdrawReset,
  withdrawTransferPlanned,
} from 'src/bridgeramp/slice'

const submitting = swapSubmitting({
  flowId: 'flow-1',
  direction: 'copmToUsdc',
  amountIn: '800000000000000000000000',
  quotedAmountOut: '247338318',
  recipient: '0xe2d21f9bd38d4555c340395d31af39ee3b11a995',
})

describe('bridgeramp slice', () => {
  it('walks submitting -> broadcast -> confirmed', () => {
    let state = reducer(initialState, submitting)
    expect(state.swap.status).toBe('submitting')
    expect(state.swap.flowId).toBe('flow-1')

    state = reducer(state, swapBroadcast({ approveTxHash: '0x1', swapTxHash: '0x2' }))
    expect(state.swap.status).toBe('broadcast')
    expect(state.swap.swapTxHash).toBe('0x2')

    state = reducer(state, swapConfirmed({ confirmedAt: 1_791_600_000 }))
    expect(state.swap.status).toBe('confirmed')
    expect(state.swap.swapTxHash).toBe('0x2')
  })

  it('records the error code on failure and clears it on the next attempt', () => {
    let state = reducer(initialState, submitting)
    state = reducer(state, swapFailed({ code: 'reverted' }))
    expect(state.swap.status).toBe('failed')
    expect(state.swap.errorCode).toBe('reverted')

    state = reducer(state, submitting)
    expect(state.swap.status).toBe('submitting')
    expect(state.swap.errorCode).toBeNull()
  })

  it('tags a failure before signing with its flow', () => {
    const state = reducer(initialState, swapFailed({ code: 'market_closed', flowId: 'dep-1' }))
    expect(state.swap).toMatchObject({
      status: 'failed',
      errorCode: 'market_closed',
      flowId: 'dep-1',
    })
  })

  it('does not rehydrate the in-flight swap', () => {
    const persisted = {
      swap: { ...initialState.swap, status: 'broadcast', swapTxHash: '0x2' },
    }
    const state = reducer(initialState, {
      type: REHYDRATE,
      key: 'root',
      payload: { bridgeramp: persisted },
    } as any)
    expect(state.swap).toEqual(initialState.swap)
    expect(state).not.toHaveProperty('lastCompletedSwap')
  })

  it('keeps the onboarding request id for support', () => {
    const state = reducer(
      initialState,
      onboardingFailed({ code: 'party_identity_not_proven', requestId: 'req_1' })
    )
    expect(state.party.onboarding).toEqual({
      status: 'error',
      errorCode: 'party_identity_not_proven',
      errorRequestId: 'req_1',
    })
  })
})

describe('bridgeramp withdraw', () => {
  const withdrawal = { id: 'wdr_1', deposit: { address: '0xabc' } } as any
  const quote = { id: 'qte_1' } as any

  function inReview() {
    let state = reducer(initialState, withdrawCreating({ copmAmountIn: '1' }))
    state = reducer(
      state,
      withdrawReady({
        quote,
        withdrawal,
        estimatedCop: '5000',
        knownPayoutIds: [],
        attemptId: 'a1',
      })
    )
    return state
  }

  it('keeps a failed start apart from a failed payout', () => {
    let state = reducer(initialState, withdrawCreating({ copmAmountIn: '1' }))
    state = reducer(state, withdrawFailed({ code: 'quote_failed', requestId: 'req_9' }))
    expect(state.withdraw).toMatchObject({
      status: 'start_failed',
      errorCode: 'quote_failed',
      errorRequestId: 'req_9',
    })
  })

  it('stores the attempt id and the hash of the swap that funds the withdrawal', () => {
    let state = inReview()
    expect(state.withdraw.attemptId).toBe('a1')
    state = reducer(state, submitting)
    state = reducer(state, swapBroadcast({ approveTxHash: '0x1', swapTxHash: '0x2' }))
    expect(state.withdraw.swapTxHash).toBe('0x2')
  })

  it('does not take the hash of a deposit conversion', () => {
    let state = inReview()
    state = reducer(
      state,
      swapSubmitting({
        flowId: 'dep-1',
        direction: 'usdcToCopm',
        amountIn: '1',
        quotedAmountOut: '1',
        recipient: '0xuser',
      })
    )
    state = reducer(state, swapBroadcast({ approveTxHash: null, swapTxHash: '0x9' }))
    expect(state.withdraw.swapTxHash).toBeNull()
  })

  it('forgets the hash of a reverted withdraw swap so the next Confirm signs again', () => {
    let state = inReview()
    state = reducer(state, submitting)
    state = reducer(state, swapBroadcast({ approveTxHash: '0x1', swapTxHash: '0x2' }))
    state = reducer(state, swapFailed({ code: 'receipt_unknown' }))
    expect(state.withdraw.swapTxHash).toBe('0x2')
    state = reducer(state, submitting)
    state = reducer(state, swapBroadcast({ approveTxHash: '0x1', swapTxHash: '0x2' }))
    state = reducer(state, swapFailed({ code: 'reverted' }))
    expect(state.withdraw.swapTxHash).toBeNull()
  })

  it('keeps the swap and the transfer of a pesos withdraw apart', () => {
    const toWallet = swapSubmitting({
      flowId: 'wdr_1:a1',
      direction: 'copmToUsdc',
      amountIn: '1',
      quotedAmountOut: '1',
      recipient: '0xuser',
    })
    const toAddress = swapSubmitting({
      flowId: 'usdcramp-wdr_1:a1',
      direction: 'copmToUsdc',
      amountIn: '5',
      quotedAmountOut: '5',
      recipient: '0xABC',
    })
    let state = inReview()
    state = reducer(state, withdrawTransferPlanned({ usdc: '5' }))
    state = reducer(state, toWallet)
    state = reducer(state, swapBroadcast({ approveTxHash: '0x1', swapTxHash: '0x2' }))
    state = reducer(state, swapConfirmed({ confirmedAt: 1 }))
    state = reducer(state, toAddress)
    state = reducer(state, swapBroadcast({ approveTxHash: null, swapTxHash: '0x3' }))
    expect(state.withdraw).toMatchObject({
      swapTxHash: '0x2',
      transferUsdc: '5',
      transferTxHash: '0x3',
    })
    // A reverted transfer: the USDC is still in the wallet, only the transfer goes again.
    state = reducer(state, swapFailed({ code: 'reverted' }))
    expect(state.withdraw).toMatchObject({
      swapTxHash: '0x2',
      transferUsdc: '5',
      transferTxHash: null,
    })
  })

  it('forgets the planned transfer when the swap itself reverted', () => {
    let state = inReview()
    state = reducer(state, withdrawTransferPlanned({ usdc: '5' }))
    state = reducer(state, submitting)
    state = reducer(state, swapBroadcast({ approveTxHash: '0x1', swapTxHash: '0x2' }))
    state = reducer(state, swapFailed({ code: 'reverted' }))
    expect(state.withdraw).toMatchObject({ swapTxHash: null, transferUsdc: null })
  })

  it('starts over on reset', () => {
    let state = inReview()
    state = reducer(state, submitting)
    state = reducer(state, withdrawReset())
    expect(state.withdraw).toEqual(initialState.withdraw)
    expect(state.swap).toEqual(initialState.swap)
  })
})

describe('bridgeramp deposit', () => {
  const account = { id: 'dep_1', deposit_instructions: { bre_b_key: '@K' } } as any

  it('keeps the first baseline across account refreshes', () => {
    let state = reducer(initialState, depositReady({ account, usdcBaseline: '5', at: 1 }))
    state = reducer(state, depositReady({ account, usdcBaseline: '105', at: 2 }))
    expect(state.deposit.usdcBaseline).toBe('5')
  })

  it('waits for a known balance before setting the baseline', () => {
    let state = reducer(initialState, depositReady({ account, usdcBaseline: null, at: 1 }))
    expect(state.deposit.usdcBaseline).toBeNull()
    state = reducer(state, depositReady({ account, usdcBaseline: '7', at: 2 }))
    expect(state.deposit.usdcBaseline).toBe('7')
    state = reducer(state, depositBaselineUpdated({ usdcBaseline: '3' }))
    expect(state.deposit.usdcBaseline).toBe('3')
  })

  it('tracks a detected deposit until it settles', () => {
    let state = reducer(initialState, depositReady({ account, usdcBaseline: '5', at: 1 }))
    state = reducer(state, depositDetected({ usdcAmount: '100', flowId: 'f' }))
    expect(state.deposit.pending).toEqual({ usdcAmount: '100', flowId: 'f' })
    state = reducer(state, depositSettled({ usdcBaseline: '6', at: 9 }))
    expect(state.deposit.pending).toBeNull()
    expect(state.deposit.usdcBaseline).toBe('6')
    expect(state.deposit.settledAt).toBe(9)
    expect(state.deposit.instructionsShownAt).toBe(9)
  })

  it('stores the receive choice and the finished deposit until it is seen', () => {
    let state = reducer(initialState, depositReady({ account, usdcBaseline: '5', at: 1 }))
    state = reducer(state, depositReceiveChosen({ receive: 'dollars' }))
    expect(state.deposit.receive).toBe('dollars')
    state = reducer(state, depositArrivedInDollars({ usdcAmount: '10', usdcBaseline: '15', at: 4 }))
    expect(state.deposit).toMatchObject({
      usdcBaseline: '15',
      done: { kind: 'dollars', usdcAmount: '10', arrivedAt: 4, at: 4 },
    })
    state = reducer(state, depositDoneDismissed())
    expect(state.deposit.done).toBeNull()
    state = reducer(state, depositDetected({ usdcAmount: '100', flowId: 'f', detectedAt: 6 }))
    state = reducer(
      state,
      depositSettled({
        usdcBaseline: '15',
        at: 9,
        done: { usdcAmount: '100', copmAmount: '400', txHash: '0x1', arrivedAt: 6 },
      })
    )
    expect(state.deposit.done).toEqual({
      kind: 'pesos',
      usdcAmount: '100',
      copmAmount: '400',
      txHash: '0x1',
      arrivedAt: 6,
      at: 9,
    })
    state = reducer(state, depositReceiveChosen({ receive: 'pesos' }))
    expect(state.deposit.done).toBeNull()
  })

  it('records when the baseline was taken and moves it on a re-baseline', () => {
    let state = reducer(initialState, depositReady({ account, usdcBaseline: '5', at: 1 }))
    expect(state.deposit.instructionsShownAt).toBe(1)
    state = reducer(state, depositSettled({ usdcBaseline: '5', at: 2 }))
    state = reducer(state, depositRebaselined({ usdcBaseline: '50', at: 3 }))
    expect(state.deposit).toMatchObject({
      usdcBaseline: '50',
      instructionsShownAt: 3,
      settledAt: null,
    })
  })

  it('records a reduced conversion only for the pending deposit', () => {
    let state = reducer(initialState, depositDetected({ usdcAmount: '100', flowId: 'f' }))
    state = reducer(state, depositConvertAmountAdjusted({ flowId: 'other', usdcAmount: '90' }))
    expect(state.deposit.pending?.convertAmount).toBeUndefined()
    state = reducer(state, depositConvertAmountAdjusted({ flowId: 'f', usdcAmount: '90' }))
    expect(state.deposit.pending).toEqual({ usdcAmount: '100', flowId: 'f', convertAmount: '90' })
  })

  it('does not rehydrate a running conversion', () => {
    const state = reducer(initialState, {
      type: REHYDRATE,
      key: 'root',
      payload: {
        bridgeramp: {
          deposit: {
            ...initialState.deposit,
            account,
            usdcBaseline: '5',
            instructionsShownAt: 7,
            settledAt: 8,
            converting: true,
          },
        },
      },
    } as any)
    expect(state.deposit).toMatchObject({
      instructionsShownAt: 7,
      settledAt: 8,
      converting: false,
    })
  })

  it('rehydrates the account, baseline and pending conversion', () => {
    const state = reducer(initialState, {
      type: REHYDRATE,
      key: 'root',
      payload: {
        bridgeramp: {
          deposit: {
            status: 'creating',
            account,
            errorCode: null,
            errorRequestId: null,
            usdcBaseline: '5',
            pending: { usdcAmount: '100', flowId: 'f' },
          },
        },
      },
    } as any)
    expect(state.deposit).toEqual({
      status: 'ready',
      account,
      errorCode: null,
      errorRequestId: null,
      usdcBaseline: '5',
      instructionsShownAt: null,
      settledAt: null,
      pending: { usdcAmount: '100', flowId: 'f' },
      converting: false,
      receive: 'pesos',
      done: null,
    })
  })

  it('drops an account stored before deposit_instructions but keeps the pending conversion', () => {
    const state = reducer(initialState, {
      type: REHYDRATE,
      key: 'root',
      payload: {
        bridgeramp: {
          deposit: {
            status: 'ready',
            account: { id: 'dep_1', instructions: { bre_b_key: '@K' } },
            errorCode: null,
            errorRequestId: null,
            usdcBaseline: '5',
            pending: { usdcAmount: '100', flowId: 'f' },
          },
        },
      },
    } as any)
    expect(state.deposit.account).toBeNull()
    expect(state.deposit.status).toBe(initialState.deposit.status)
    expect(state.deposit.usdcBaseline).toBe('5')
    expect(state.deposit.pending).toEqual({ usdcAmount: '100', flowId: 'f' })
  })
})

describe('bridgeramp withdraw rehydration', () => {
  it('drops a withdraw stored before the reusable address', () => {
    const state = reducer(initialState, {
      type: REHYDRATE,
      key: 'root',
      payload: {
        bridgeramp: {
          withdraw: {
            status: 'awaiting_payout',
            copmAmountIn: '1',
            quote: null,
            withdrawal: { id: 'wd_1' },
            errorCode: null,
            errorRequestId: null,
          },
        },
      },
    } as any)
    expect(state.withdraw).toEqual(initialState.withdraw)
  })

  function rehydrateWithdraw(withdraw: object) {
    return reducer(initialState, {
      type: REHYDRATE,
      key: 'root',
      payload: { bridgeramp: { withdraw } },
    } as any)
  }

  it('keeps a funded withdraw so the payout is still followed', () => {
    const persisted = {
      ...initialState.withdraw,
      status: 'awaiting_payout',
      withdrawal: { id: 'wdr_1' },
      knownPayoutIds: ['drn_old'],
      estimatedCop: '778136',
      attemptId: 'a1',
      swapTxHash: '0x2',
    }
    expect(rehydrateWithdraw(persisted).withdraw).toEqual(persisted)
  })

  it('keeps a review whose swap was broadcast so its status can be checked again', () => {
    const persisted = {
      ...initialState.withdraw,
      status: 'review',
      withdrawal: { id: 'wdr_1' },
      knownPayoutIds: [],
      attemptId: 'a1',
      swapTxHash: '0x2',
    }
    expect(rehydrateWithdraw(persisted).withdraw).toEqual(persisted)
  })

  it.each(['completed', 'failed', 'start_failed', 'review'])(
    'drops a %s withdraw so reopening the screen starts fresh',
    (status) => {
      const state = rehydrateWithdraw({
        ...initialState.withdraw,
        status,
        withdrawal: { id: 'wdr_1' },
        knownPayoutIds: ['drn_old'],
        errorCode: status === 'failed' ? 'payout_returned' : null,
      })
      expect(state.withdraw).toEqual(initialState.withdraw)
    }
  )
})

describe('bridgeramp recorded payments', () => {
  const WALLET = '0xAbC0000000000000000000000000000000000001'

  it('records every funded payment for its wallet, newest first, and keeps it after it ends', () => {
    let state = reducer(
      initialState,
      payPendingSaved({ paymentId: 'pay_1', createdAt: 1, walletAddress: WALLET })
    )
    state = reducer(state, payPendingCleared({ paymentId: 'pay_1' }))
    state = reducer(
      state,
      payPendingSaved({ paymentId: 'pay_2', createdAt: 2, walletAddress: WALLET })
    )
    expect(state.pendingPayment).toEqual({ paymentId: 'pay_2', createdAt: 2, txHash: null })
    expect(state.payments).toEqual([
      { paymentId: 'pay_2', createdAt: 2, walletAddress: WALLET.toLowerCase() },
      { paymentId: 'pay_1', createdAt: 1, walletAddress: WALLET.toLowerCase() },
    ])
  })

  it('keeps one entry per payment and caps the list', () => {
    let state = initialState
    for (let i = 0; i < MAX_RECORDED_PAYMENTS + 5; i++) {
      state = reducer(
        state,
        payPendingSaved({ paymentId: `pay_${i}`, createdAt: i, walletAddress: WALLET })
      )
    }
    state = reducer(
      state,
      payPendingSaved({
        paymentId: `pay_${MAX_RECORDED_PAYMENTS + 4}`,
        createdAt: 99,
        walletAddress: WALLET,
      })
    )
    expect(state.payments).toHaveLength(MAX_RECORDED_PAYMENTS)
    expect(state.payments[0]).toMatchObject({
      paymentId: `pay_${MAX_RECORDED_PAYMENTS + 4}`,
      createdAt: 99,
    })
    expect(new Set(state.payments.map((p) => p.paymentId)).size).toBe(MAX_RECORDED_PAYMENTS)
  })

  it('does not record a payment without the funding wallet', () => {
    const state = reducer(initialState, payPendingSaved({ paymentId: 'pay_1', createdAt: 1 }))
    expect(state.pendingPayment?.paymentId).toBe('pay_1')
    expect(state.payments).toEqual([])
  })

  it('rehydrates the recorded payments and drops malformed ones', () => {
    const state = reducer(initialState, {
      type: REHYDRATE,
      key: 'root',
      payload: {
        bridgeramp: {
          payments: [
            { paymentId: 'pay_1', walletAddress: WALLET, createdAt: 5 },
            { paymentId: 7, walletAddress: WALLET, createdAt: 5 },
            null,
          ],
        },
      },
    } as any)
    expect(state.payments).toEqual([
      { paymentId: 'pay_1', walletAddress: WALLET.toLowerCase(), createdAt: 5 },
    ])
    const fresh = reducer(initialState, {
      type: REHYDRATE,
      key: 'root',
      payload: { bridgeramp: {} },
    } as any)
    expect(fresh.payments).toEqual([])
  })
})

describe('bridgeramp dropped payments', () => {
  it('forgets a payment whose transfer never left the wallet', () => {
    const wallet = '0xabc0000000000000000000000000000000000001'
    let state = reducer(
      initialState,
      payPendingSaved({ paymentId: 'pay_1', createdAt: 1, walletAddress: wallet })
    )
    state = reducer(
      state,
      payPendingSaved({ paymentId: 'pay_2', createdAt: 2, walletAddress: wallet })
    )
    state = reducer(state, payRecordDropped({ paymentId: 'pay_2' }))
    expect(state.payments.map((p) => p.paymentId)).toEqual(['pay_1'])
  })
})

describe('bridgeramp savedPayees rehydrate', () => {
  function rehydrate(bridgeramp: object | undefined) {
    return reducer(initialState, {
      type: REHYDRATE,
      key: 'root',
      payload: bridgeramp ? { bridgeramp } : {},
    } as any)
  }

  it('keeps persisted payees, lower cases the wallet and drops broken rows', () => {
    const state = rehydrate({
      savedPayees: [
        { key: '@ana', name: 'Ana', walletAddress: '0xABC', lastPaidAt: 5 },
        { key: '@x', name: 'X' },
        null,
      ],
    })
    expect(state.savedPayees).toEqual([
      { key: '@ana', name: 'Ana', walletAddress: '0xabc', lastPaidAt: 5 },
    ])
  })

  it('starts empty for a store without the field', () => {
    expect(rehydrate({}).savedPayees).toEqual([])
    expect(rehydrate(undefined).savedPayees).toEqual([])
  })
})

describe('bridgeramp payeeSaved', () => {
  const rosa = {
    key: '@tienda.rosa',
    name: 'Rosa Martinez',
    walletAddress: '0xABC',
    lastPaidAt: 1,
    keyMasked: '@tie***osa',
    lastPaidUsdc: '20',
  }

  it('adds the payee first with the wallet lower cased', () => {
    const state = reducer(initialState, payeeSaved(rosa))
    expect(state.savedPayees).toEqual([{ ...rosa, walletAddress: '0xabc' }])
  })

  it('moves a payee paid again to the top with the new amount', () => {
    let state = reducer(initialState, payeeSaved(rosa))
    state = reducer(state, payeeSaved({ ...rosa, key: '@ana', name: 'Ana', lastPaidAt: 2 }))
    state = reducer(state, payeeSaved({ ...rosa, lastPaidAt: 3, lastPaidUsdc: '35' }))
    expect(state.savedPayees.map((p) => [p.key, p.lastPaidUsdc])).toEqual([
      ['@tienda.rosa', '35'],
      ['@ana', '20'],
    ])
  })

  it('keeps the same key saved by another wallet apart', () => {
    let state = reducer(initialState, payeeSaved(rosa))
    state = reducer(state, payeeSaved({ ...rosa, walletAddress: '0xdef' }))
    expect(state.savedPayees).toHaveLength(2)
  })

  it('keeps at most MAX_SAVED_PAYEES', () => {
    let state = initialState
    for (let i = 0; i < MAX_SAVED_PAYEES + 3; i++) {
      state = reducer(state, payeeSaved({ ...rosa, key: `@k${i}` }))
    }
    expect(state.savedPayees).toHaveLength(MAX_SAVED_PAYEES)
    expect(state.savedPayees[0].key).toBe(`@k${MAX_SAVED_PAYEES + 2}`)
  })
})
