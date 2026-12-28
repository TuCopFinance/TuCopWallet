import _ from 'lodash'
import {
  FinclusiveKycStatus,
  RecoveryPhraseInOnboardingStatus,
  PincodeType,
} from 'src/account/reducer'
import { MultichainBetaStatus } from 'src/app/actions'
import { DEFAULT_SENTRY_NETWORK_ERRORS, DEFAULT_SENTRY_TRACES_SAMPLE_RATE } from 'src/config'
import { Dapp } from 'src/dapps/types'
import { CachedQuoteParams, SendingFiatAccountStatus } from 'src/fiatconnect/slice'
import { REMOTE_CONFIG_VALUES_DEFAULTS } from 'src/firebase/remoteConfigValuesDefaults'
import { AddressToDisplayNameType } from 'src/identity/reducer'
import { LocalCurrencyCode } from 'src/localCurrency/consts'
import { Screens } from 'src/navigator/Screens'
import { Position } from 'src/positions/types'
import { Recipient } from 'src/recipients/recipient'
import { Network, NetworkId, StandbyTransaction, TokenTransaction } from 'src/transactions/types'
import { CiCoCurrency } from 'src/utils/currencies'
import networkConfig from 'src/web3/networkConfig'
import { ONBOARDING_FEATURES_ENABLED } from 'src/config'
import { ToggleableOnboardingFeatures } from 'src/onboarding/types'

export function updateCachedQuoteParams(cachedQuoteParams: {
  [providerId: string]: {
    [kycSchema: string]: any
  }
}) {
  const newCachedQuoteParams: {
    [providerId: string]: {
      [kycSchema: string]: CachedQuoteParams
    }
  } = {}

  Object.entries(cachedQuoteParams).forEach(([providerId, kycSchemas]) => {
    newCachedQuoteParams[providerId] = {}
    Object.entries(kycSchemas).forEach(([kycSchema, cachedParams]) => {
      newCachedQuoteParams[providerId][kycSchema] = {
        ...cachedParams,
        // Historical migration check: at the time this ran, Currency.Celo's
        // value was 'cGLD'. The internal enum has since been rebranded to
        // Currency.Celo = 'CELO', so we hardcode the literal 'cGLD' to keep
        // matching the values that real wallets had persisted at v106.
        cryptoType:
          cachedParams.cryptoType === 'cGLD' ? CiCoCurrency.CELO : cachedParams.cryptoType,
      }
    })
  })
  return newCachedQuoteParams
}

const DEFAULT_DAILY_PAYMENT_LIMIT_CUSD_LEGACY = 1000

export const exchangeInitialState = {
  history: {
    celoGoldExchangeRates: [],
    aggregatedExchangeRates: [],
    granularity: 60,
    range: 30 * 24 * 60 * 60 * 1000, // 30 days
    lastTimeUpdated: 0,
  },
}

export const migrations = {
  0: (state: any) => {
    const e164NumberToAddressOld = state.identity.e164NumberToAddress
    const e164NumberToAddress: any = {}
    Object.keys(e164NumberToAddressOld).map((e164) => {
      e164NumberToAddress[e164] = [e164NumberToAddressOld[e164]]
    })
    return {
      ...state,
      identity: {
        ...state.identity,
        e164NumberToAddress,
      },
    }
  },
  1: (state: any) => {
    const invitees = Object.entries(state.invite.invitees).map(([address, e164Number]) => ({
      timestamp: Date.now(),
      e164Number,
      tempWalletAddress: address,
      tempWalletPrivateKey: 'fakePrivateKey',
      tempWalletRedeemed: false,
      inviteCode: 'fakeInviteCode',
      inviteLink: 'fakeInviteLink',
    }))

    return {
      ...state,
      invite: {
        ...state.invite,
        invitees,
      },
    }
  },
  2: (state: any) => {
    return {
      ...state,
      app: {
        ...state.app,
        numberVerified: false,
      },
    }
  },
  3: (state: any) => {
    return {
      ...state,
      send: {
        ...state.send,
        recentPayments: [],
      },
      account: {
        ...state.account,
        hasMigratedToNewBip39: false,
      },
    }
  },
  4: (state: any) => {
    return {
      ...state,
      identity: {
        ...state.identity,
        acceptedAttestationCodes: [],
      },
    }
  },
  5: (state: any) => {
    return {
      ...state,
      paymentRequest: {
        incomingPaymentRequests: state.account.incomingPaymentRequests || [],
        outgoingPaymentRequests: state.account.outgoingPaymentRequests || [],
      },
      account: {
        ...state.account,
        incomingPaymentRequests: undefined,
        outgoingPaymentRequests: undefined,
      },
      web3: {
        ...state.web3,
        dataEncryptionKey: state.web3.commentKey,
        commentKey: undefined,
      },
    }
  },
  6: (state: any) => {
    return {
      ...state,
      invite: {
        ...state.invite,
        redeemComplete: !!state.web3.account,
      },
    }
  },
  7: (state: any) => {
    const newAddressToDisplayName = Object.keys(state.identity.addressToDisplayName || {}).reduce(
      (newMapping: AddressToDisplayNameType, address: string) => {
        newMapping[address] = {
          name: state.identity.addressToDisplayName[address],
          imageUrl: null,
        }
        return newMapping
      },
      {}
    )
    return {
      ...state,
      identity: {
        ...state.identity,
        addressToDisplayName: newAddressToDisplayName,
      },
    }
  },
  8: (state: any) => {
    const lastUsedProvider = state.fiatExchanges?.lastUsedProvider
    if (!lastUsedProvider || !lastUsedProvider.name) {
      return state
    }

    const providerDisplayInfo = {
      Moonpay: {
        name: 'Moonpay',
        icon: 'https://firebasestorage.googleapis.com/v0/b/celo-mobile-mainnet.appspot.com/o/images%2Fmoonpay.png?alt=media',
      },
      Ramp: {
        name: 'Ramp',
        icon: 'https://firebasestorage.googleapis.com/v0/b/celo-mobile-mainnet.appspot.com/o/images%2Framp.png?alt=media',
      },
      Simplex: {
        name: 'Simplex',
        icon: 'https://firebasestorage.googleapis.com/v0/b/celo-mobile-mainnet.appspot.com/o/images%2Fsimplex.jpg?alt=media',
      },
      Transak: {
        name: 'Transak',
        icon: 'https://firebasestorage.googleapis.com/v0/b/celo-mobile-mainnet.appspot.com/o/images%2Ftransak.png?alt=media',
      },
      Xanpool: {
        name: 'Xanpool',
        icon: 'https://firebasestorage.googleapis.com/v0/b/celo-mobile-mainnet.appspot.com/o/images%2Fxanpool.png?alt=media',
      },
    }

    const lastProvider = Object.entries(providerDisplayInfo).find(
      ([, providerInfo]) => providerInfo.name.toLowerCase() === lastUsedProvider.name.toLowerCase()
    )
    return {
      ...state,
      fiatExchanges: {
        ...state.fiatExchanges,
        lastUsedProvider: lastProvider?.[0] ?? null,
      },
    }
  },
  9: (state: any) => {
    if (state.account.dailyLimitCusd >= DEFAULT_DAILY_PAYMENT_LIMIT_CUSD_LEGACY) {
      return state
    }

    return {
      ...state,
      account: {
        ...state.account,
        dailyLimitCusd: DEFAULT_DAILY_PAYMENT_LIMIT_CUSD_LEGACY,
      },
    }
  },
  10: (state: any) => {
    return {
      ...state,
      identity: _.omit(
        state.identity,
        'feelessAttestationCodes',
        'feelessProcessingInputCode',
        'feelessAcceptedAttestationCodes',
        'feelessNumCompleteAttestations',
        'feelessVerificationStatus',
        'verificationState',
        'feelessVerificationState',
        'feelessLastRevealAttempt'
      ),
    }
  },
  11: (state: any) => {
    return {
      ...state,
      app: _.omit(state.app, 'pontoEnabled', 'kotaniEnabled', 'bitfyUrl', 'flowBtcUrl'),
    }
  },
  12: (state: any) => {
    // Removing the exchange rate history because it's very likely that it's repeated a bunch of times.
    return {
      ...state,
      exchange: {
        ...state.exchange,
        history: { ...exchangeInitialState.history },
      },
    }
  },
  13: (state: any) => {
    return {
      ...state,
      identity: {
        ..._.omit(
          state.identity,
          'attestationCodes',
          'acceptedAttestationCodes',
          'attestationInputStatus',
          'numCompleteAttestations',
          'verificationStatus',
          'hasSeenVerificationNux',
          'lastRevealAttempt'
        ),
      },
      verify: {
        ..._.omit(
          state.verify,
          'TEMPORARY_override_withoutVerification',
          'withoutRevealing',
          'retries'
        ),
        seenVerificationNux: state.identity.hasSeenVerificationNux ?? false,
      },
    }
  },
  14: (state: any) => ({
    ...state,
    networkInfo: {
      ...state.networkInfo,
      userLocationData: {
        countryCodeAlpha2: null,
        region: null,
        ipAddress: null,
      },
    },
  }),
  15: (state: any) => {
    return {
      ...state,
      identity: {
        ...state.identity,
        attestationsCode: [],
        acceptedAttestationCodes: [],
        attestationInputStatus: ['Inputting', 'Disabled', 'Disabled'],
        numCompleteAttestations: 0,
        verificationStatus: 0,
        hasSeenVerificationNux: state.verify.seenVerificationNux,
        lastRevealAttempt: null,
      },
      verify: {
        ..._.omit(
          state.verify,
          'seenVerificationNux',
          'revealStatuses',
          'attestationCodes',
          'lastRevealAttempt',
          'acceptedAttestationCodes',
          'attestationInputStatus'
        ),
        TEMPORARY_override_withoutVerification: undefined,
        withoutRevealing: false,
        retries: 0,
      },
    }
  },
  16: (state: any) => ({
    ...state,
    localCurrency: {
      ...state.localCurrency,
      exchangeRate: undefined,
      // Historical migration: at v16, Currency enum values were 'cUSD', 'cEUR',
      // 'cGLD'. Hardcoded as literals because the enum was later rebranded to
      // USDm/EURm/CELO and downstream migrations (e.g. v146) read these keys
      // expecting the legacy strings.
      exchangeRates: {
        cUSD: state.localCurrency.exchangeRate,
        cEUR: null,
        cGLD: null,
      },
    },
    stableToken: {
      ...state.stableToken,
      balance: undefined,
      balances: {
        cUSD: state.stableToken.balance,
        cEUR: null,
      },
    },
    escrow: {
      isReclaiming: false,
      sentEscrowedPayments: [],
    },
  }),
  17: (state: any) => ({
    ...state,
    fiatExchanges: _.omit(state.fiatExchanges, 'lastUsedProvider'),
  }),
  18: (state: any) => ({
    ...state,
    walletConnect: {
      v2: _.omit(state.walletConnect, 'pairings'),
    },
  }),
  19: (state: any) => {
    // Fixes migration 18 when state.walletConnect is undefined and results
    // in state.walletConnect.v2 to be an empty object and hence not using the reducer initial state
    // See https://github.com/valora-inc/wallet/issues/1270
    if (state.walletConnect?.v2?.sessions === undefined) {
      return {
        ...state,
        walletConnect: {
          ...state.walletConnect,
          v2: undefined,
        },
      }
    }
    return state
  },
  20: (state: any) => state,
  21: (state: any) => state,
  22: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      language: undefined,
    },
    i18n: {
      language: state.app.language,
      allowOtaTranslations: false,
      otaTranslationsLastUpdate: 0,
      otaTranslationsAppVersion: '0',
      otaTranslationsLanguage: '',
    },
  }),
  23: (state: any) => state,
  24: (state: any) => ({
    ...state,
    invite: undefined,
  }),
  25: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      sentryTracesSampleRate: DEFAULT_SENTRY_TRACES_SAMPLE_RATE,
    },
  }),
  26: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      rampCashInButtonExpEnabled: false,
    },
  }),
  27: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      superchargeButtonType: 'PILL_REWARDS',
    },
  }),
  28: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      dappListApiUrl: null,
    },
  }),
  29: (state: any) => ({
    ...state,
    web3: {
      ...state.web3,
      // Move everybody to forno, i.e. disables the light client
      fornoMode: true,
      hadFornoDisabled: state.web3.fornoMode === false,
    },
  }),
  30: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      sentryNetworkErrors: DEFAULT_SENTRY_NETWORK_ERRORS,
    },
  }),
  31: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      biometryEnabled: false,
      supportedBiometryType: null,
    },
    account: {
      ...state.account,
      isSettingPin: undefined,
    },
  }),
  32: (state: any) => ({
    ...state,
    account: {
      ...state.account,
      hasLinkedBankAccount: false,
    },
  }),
  33: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      ranVerificationMigrationAt: null,
    },
  }),
  34: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      superchargeApy: 12,
      superchargeTokens: [],
      rewardsPercent: undefined,
      rewardsStartDate: undefined,
      rewardsMax: undefined,
      rewardsMin: undefined,
      rewardsABTestThreshold: undefined,
    },
  }),
  35: (state: any) => state,
  36: (state: any) => ({
    ...state,
    account: {
      ...state.account,
      finclusiveKycStatus: FinclusiveKycStatus.NotSubmitted,
    },
    app: {
      ...state.app,
      maxNumRecentDapps: 0,
      recentDapps: [],
    },
  }),
  37: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      showPriceChangeIndicatorInBalances: false,
    },
  }),
  38: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      skipVerification: false,
    },
  }),
  39: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      paymentDeepLinkHandler: '',
    },
  }),
  40: (state: any) => {
    return {
      ...(_.omit(state, ['medianator', 'invite']) as any),
      account: {
        ..._.omit(state.account, [
          'pincodeSet',
          'isSettingPin',
          'backupDelayedTime',
          'socialBackupCompleted',
          'incomingPaymentRequests',
          'outgoingPaymentRequests',
          'dismissedInviteFriends',
          'dismissedEarnRewards',
        ]),
      },
      app: {
        ..._.omit(state.app, [
          'loading',
          'inviteCodeEntered',
          'error',
          'dismissErrorAfter',
          'language',
          'doingBackupFlow',
          'message',
          'dismissMessageAfter',
          'lockWithPinEnabled',
          'rewardsPercent',
          'rewardsStartDate',
          'rewardsMax',
          'rewardsMin',
          'rewardsABTestThreshold',
          'shortVerificationCodesEnabled',
          'walletConnectEnabled',
        ]),
      },
      escrow: {
        ..._.omit(state.escrow, ['suggestedFee']),
      },
      exchange: {
        ..._.omit(state.exchange, ['exchangeRatePair']),
        history: {
          ..._.omit(state.exchange.history, ['isLoading']),
        },
      },
      home: {
        ...state.home,
        ...(Array.isArray(state.home.notifications) ? { notifications: {} } : undefined),
      },
      identity: {
        ..._.omit(state.identity, [
          'verificationFailed',
          'startedVerification',
          'isLoadingImportContacts',
          'contactMappingProgress',
          'attestationsCode',
        ]),
      },
      localCurrency: {
        ..._.omit(state.localCurrency, ['exchangeRate', 'fetchRateFailed']),
      },
      recipients: {
        ..._.omit(state.recipients, ['recipientCache']),
      },
      send: {
        ..._.omit(state.send, ['recipientCache']),
      },
      stableToken: {
        ..._.omit(state.stableToken, ['balance']),
      },
      tokens: {
        ..._.omit(state.tokens, ['lastSuccessfulFetch']),
      },
      walletConnect: {
        ...(state.walletConnect?.v2?.sessions === undefined
          ? _.omit(state.walletConnect, 'v2')
          : state.walletConnect),
      },
      web3: {
        ..._.omit(state.web3, ['commentKey', 'gasPriceLastUpdated', 'contractKitReady']),
      },
    }
  },
  41: (state: any) => state,
  42: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      skipProfilePicture: false,
    },
  }),
  43: (state: any) => state,
  44: (state: any) => ({
    ...state,
    account: {
      ...state.account,
      finclusiveRegionSupported: false,
    },
    app: {
      ...state.app,
      finclusiveUnsupportedStates: ['NY', 'TX'],
    },
  }),
  45: (state: any) => state,
  46: (state: any) => ({
    ...state,
    cloudFunctionsApi: undefined,
  }),
  47: (state: any) => {
    return {
      ...state,
      app: _.omit(
        state.app,
        'multiTokenUseSendFlow',
        'multiTokenUseUpdatedFeed',
        'multiTokenShowHomeBalances'
      ),
    }
  },
  48: (state: any) => {
    return {
      ...(_.omit(state, ['cloudFunctionsApi']) as any),
      supercharge: {
        ...state.supercharge,
        fetchAvailableRewardsLoading: false,
        fetchAvailableRewardsError: false,
        availableRewards: [],
      },
    }
  },
  49: (state: any) => {
    return {
      ...state,
      account: {
        ...state.account,
        dismissedKeepSupercharging: false,
        dismissedStartSupercharging: false,
      },
    }
  },
  50: (state: any) => ({
    ...state,
    walletConnect: {
      ..._.omit(state.walletConnect, ['v2']),
    },
  }),
  51: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      celoWithdrawalEnabledInExchange: true,
    },
  }),
  52: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      fiatConnectCashInEnabled: REMOTE_CONFIG_VALUES_DEFAULTS.fiatConnectCashInEnabled,
      fiatConnectCashOutEnabled: REMOTE_CONFIG_VALUES_DEFAULTS.fiatConnectCashOutEnabled,
    },
  }),
  53: (state: any) => ({
    ...(_.omit(state, 'geth') as any),
    account: _.omit(state.account, 'promptFornoIfNeeded', 'retryVerificationWithForno'),
    web3: _.omit(state.web3, 'syncProgress', 'latestBlockNumber', 'fornoMode', 'hadFornoDisabled'),
  }),
  54: (state: any) => ({
    ...state,
    dapps: {
      dappsWebViewEnabled: state.app.dappsWebViewEnabled ?? false,
      activeDapp: state.app.activeDapp ?? null,
      maxNumRecentDapps: state.app.maxNumRecentDapps,
      recentDapps: state.app.recentDapps,
      dappListApiUrl: state.app.dappListApiUrl,
    },
    app: _.omit(
      state.app,
      'dappsWebViewEnabled',
      'maxNumRecentDapps',
      'recentDapps',
      'dappListApiUrl',
      'activeDapp'
    ),
  }),
  55: (state: any) => ({
    ...state,
    dapps: {
      ...state.dapps,
      dappsList: [],
      dappsListLoading: false,
      dappsListError: null,
      dappsCategories: [],
    },
  }),
  56: (state: any) => ({
    ...state,
    dapps: {
      ...state.dapps,
      dappConnectInfo: 'default',
    },
  }),
  57: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      visualizeNFTsEnabledInHomeAssetsPage: false,
    },
  }),
  58: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      coinbasePayEnabled: REMOTE_CONFIG_VALUES_DEFAULTS.coinbasePayEnabled,
    },
  }),
  59: (state: any) => ({
    ...state,
    transactions: {
      ...state.transactions,
      transactions: (state.transactions.transactions || []).filter(
        (transaction: TokenTransaction) => Object.keys(transaction).length > 0
      ),
    },
  }),
  60: (state: any) => ({
    ...state,
    fiatConnect: {
      quotes: [],
      quotesLoading: false,
      quotesError: null,
    },
  }),
  61: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      showSwapMenuInDrawerMenu: REMOTE_CONFIG_VALUES_DEFAULTS.showSwapMenuInDrawerMenu,
    },
  }),
  62: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      transfer: null,
    },
  }),
  63: (state: any) => ({
    ...state,
    app: {
      ..._.omit(state.app, 'superchargeTokens'),
      superchargeTokenConfigByToken: {},
    },
  }),
  64: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      providers: null,
    },
  }),
  65: (state: any) => state,
  66: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      cachedFiatAccountUses: [],
      attemptReturnUserFlowLoading: false,
    },
  }),
  67: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      selectFiatConnectQuoteLoading: false,
    },
  }),
  68: (state: any) => ({
    ...state,
    app: _.omit(
      state.app,
      'linkBankAccountEnabled',
      'linkBankAccountStepTwoEnabled',
      'finclusiveUnsupportedStates'
    ),
    account: _.omit(
      state.account,
      'hasLinkedBankAccount',
      'finclusiveRegionSupported',
      'finclusiveKycStatus',
      'kycStatus'
    ),
  }),
  69: (state: any) => ({
    ...state,
    recipients: {
      ...state.recipients,
      coinbasePaySenders: [],
    },
  }),
  70: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      createAccountCopyTestType: 'ACCOUNT',
    },
  }),
  71: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      maxSwapSlippagePercentage: REMOTE_CONFIG_VALUES_DEFAULTS.maxSwapSlippagePercentage,
      swapFeeEnabled: false,
      swapFeePercentage: false,
    },
  }),
  72: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      shouldShowRecoveryPhraseInSettings: false,
    },
  }),
  73: (state: any) => state,
  74: (state: any) => ({
    ...state,
    identity: _.omit(state.identity, 'matchedContacts'),
  }),
  75: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'showRaiseDailyLimitTarget'),
    account: _.omit(state.account, 'dailyLimitRequestStatus', 'dailyLimitCusd'),
  }),
  76: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      showGuidedOnboardingCopy: false,
    },
  }),
  77: (state: any) => state,
  78: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      sendingFiatAccount: false,
    },
  }),
  79: (state: any) => ({
    ...state,
    fiatConnect: {
      ..._.omit(state.fiatConnect, 'sendingFiatAccount'),
      sendingFiatAccountStatus: SendingFiatAccountStatus.NotSending,
    },
  }),
  80: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      kycTryAgainLoading: false,
    },
  }),
  81: (state: any) => state,
  82: (state: any) => ({
    ...state,
    swap: {
      swapState: 'quote',
      swapInfo: null,
      swapUserInput: null,
    },
  }),
  83: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      cachedQuoteParams: {},
    },
  }),
  84: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      schemaCountryOverrides: {},
    },
  }),
  85: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'swapFeeEnabled', 'swapFeePercentage'),
  }),
  86: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      cachedFiatAccountUses: [],
    },
  }),
  87: (state: any) => state,
  88: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      networkTimeoutSeconds: REMOTE_CONFIG_VALUES_DEFAULTS.networkTimeoutSeconds,
    },
  }),
  89: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'superchargeButtonType'),
  }),
  90: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'biometryEnabled'),
  }),
  91: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      personaInProgress: false,
    },
  }),
  92: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'celoWithdrawalEnabledInExchange'),
  }),
  93: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      transfer: null,
    },
  }),
  94: (state: any) => ({
    ...state,
    walletConnect: {
      ...state.walletConnect,
      v2: {
        sessions: [],
        pendingSessions: [],
        pendingActions: [],
      },
    },
    app: {
      ...state.app,
      walletConnectV2Enabled: true,
    },
  }),
  95: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      providers: null,
    },
  }),
  96: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'paymentDeepLinkHandler'),
  }),
  97: (state: any) => ({
    ...state,
    dapps: {
      ...state.dapps,
      dappFavoritesEnabled: false,
      favoriteDapps: [],
    },
  }),
  98: (state: any) => state,
  99: (state: any) => ({
    ...state,
    dapps: {
      ..._.omit(state.dapps, 'recentDapps', 'favoriteDapps'),
      recentDappIds: state.dapps.recentDapps.map((dapp: Dapp) => dapp.id),
      favoriteDappIds: state.dapps.favoriteDapps.map((dapp: Dapp) => dapp.id),
    },
  }),
  100: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'celoNewsEnabled'),
  }),
  101: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'inviteMethod', 'inviteModalVisible'),
  }),
  102: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'centralPhoneVerificationEnabled', 'hideVerification'),
  }),
  103: (state: any) => ({
    ..._.omit(state, 'verify'),
    _persist: state._persist,
    identity: _.omit(
      state.identity,
      'attestationCodes',
      'acceptedAttestationCodes',
      'attestationInputStatus',
      'numCompleteAttestations',
      'verificationStatus',
      'lastRevealAttempt'
    ),
    app: _.omit(
      state.app,
      'komenciAllowedDeployers',
      'komenciUseLightProxy',
      'ranVerificationMigrationAt'
    ),
  }),
  104: (state: any) => ({
    ...(_.omit(state, ['goldToken', 'stableToken']) as any),
    account: {
      ...state.account,
      celoEducationCompleted: state.goldToken.educationCompleted,
    },
  }),
  105: (state: any) => ({
    ...state,
    web3: {
      ...state.web3,
      twelveWordMnemonicEnabled: false,
    },
  }),
  106: (state: any) => state,
  107: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      cachedFiatAccountUses: state.fiatConnect.cachedFiatAccountUses.map(
        // Historical migration: at v106 the persisted cryptoType could be the
        // legacy literal 'cGLD' (Currency.Celo's old value before the internal
        // rebrand to 'CELO'). Hardcoded so future-changes to the enum value
        // do not silently break the upgrade path for wallets stuck at v106.
        (use: { cryptoType: string }) => ({
          ...use,
          cryptoType: use.cryptoType === 'cGLD' ? CiCoCurrency.CELO : use.cryptoType,
        })
      ),
      cachedQuoteParams: updateCachedQuoteParams(state.fiatConnect.cachedQuoteParams),
    },
  }),
  108: (state: any) => ({
    ...state,
    fiatConnect: {
      ...state.fiatConnect,
      cachedTransfers: {},
    },
  }),
  109: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      paymentDeepLinkHandler: '',
    },
  }),
  110: (state: any) => ({
    ...state,
    swap: {
      ...state.swap,
      guaranteedSwapPriceEnabled: false,
    },
  }),
  111: (state: any) => state,
  112: (state: any) => ({
    ...state,
    dapps: {
      ...state.dapps,
      dappsFilterEnabled: false,
      dappsSearchEnabled: false,
    },
  }),
  113: (state: any) => ({
    ...state,
    app: _.omit(
      state.app,
      'skipProfilePicture',
      'showGuidedOnboardingCopy',
      'createAccountCopyTestType'
    ),
  }),
  114: (state: any) => state,
  115: (state: any) => ({
    ...state,
    account: {
      ...state.account,
      dismissedGetVerified:
        state.app.numberVerified && !state.app.phoneNumberVerified
          ? false
          : state.account.dismissedGetVerified,
    },
    app: {
      ...state.app,
      requireCPV: false,
    },
  }),
  116: (state: any) => ({
    ...state,
    account: {
      ...state.account,
      startOnboardingTime: undefined,
    },
  }),
  117: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'cashInButtonExpEnabled'),
  }),
  118: (state: any) => ({
    ...state,
    send: {
      ..._.omit(state.send, 'inviteRewardsEnabled'),
      inviteRewardsVersion: 'none',
    },
  }),
  119: (state: any) => state,
  120: (state: any) => state,
  121: (state: any) => state,
  122: (state: any) => ({
    ...state,
    account: {
      ...state.account,
      recoveryPhraseInOnboardingStatus: RecoveryPhraseInOnboardingStatus.NotStarted,
    },
  }),
  123: (state: any) => ({
    ...state,
    dapps: _.omit(state.dapps, 'dappsFilterEnabled', 'dappsSearchEnabled'),
  }),
  124: (state: any) => state,
  125: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      celoNews: _.omit(state.app.celoNews, 'enabled'),
    },
  }),
  126: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      inAppReviewLastInteractionTimestamp: null,
    },
  }),
  127: (state: any) => state,
  128: (state: any) => ({
    ...state,
    positions: {
      ...state.positions,
      positions: [],
    },
  }),
  129: (state: any) => state,
  130: (state: any) => state,
  131: (state: any) => ({
    ...state,
    dapps: {
      ...state.dapps,
      dappsList: state.dapps.dappsList.map(
        (dapp: Dapp | (Omit<Dapp, 'categories'> & { categoryId: string })) => ({
          ...dapp,
          categories: 'categories' in dapp ? dapp.categories : [dapp.categoryId],
        })
      ),
      activeDapp: state.dapps.activeDapp
        ? {
            ...state.dapps.activeDapp,
            categories: state.dapps.activeDapp.categories ?? [state.dapps.activeDapp.categoryId],
          }
        : null,
    },
  }),
  132: (state: any) => ({
    ...state,
    positions: {
      ...state.positions,
      positions: state.positions.positions.map((position: Position) => ({
        ...position,
        availableShortcutIds: [],
      })),
      shortcuts: [],
      shortcutsStatus: 'idle',
    },
  }),
  133: (state: any) => ({
    ...state,
    nfts: {
      nfts: [],
      nftsLoading: false,
      nftsError: null,
    },
  }),
  134: (state: any) => ({
    ...state,
    positions: {
      ...state.positions,
      previewApiUrl: null,
    },
  }),
  135: (state: any) => state,
  136: (state: any) => ({
    ...state,
    account: _.omit(state.account, 'backupRequiredTime'),
  }),
  137: (state: any) => ({
    ...state,
    walletConnect: {
      ..._.omit(state.walletConnect, 'v1', 'v2'),
      sessions: state.walletConnect.v2.sessions,
      pendingActions: state.walletConnect.v2.pendingActions,
      pendingSessions: state.walletConnect.v2.pendingSessions,
    },
  }),
  138: (state: any) => state,
  139: (state: any) => state,
  140: (state: any) => state,
  141: (state: any) => state,
  142: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'shouldShowRecoveryPhraseInSettings'),
  }),
  143: (state: any) => ({
    ...state,
    account: {
      ...state.account,
      cloudBackupCompleted: false,
    },
  }),
  144: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      // set this to a non null value for existing users so that they do not get
      // prompted for push notification permissions again
      pushNotificationRequestedUnixTime: 1692878055000,
    },
  }),
  145: (state: any) => ({
    ...state,
    transactions: {
      ...state.transactions,
      standbyTransactions: (state.transactions.standbyTransactions as StandbyTransaction[]).map(
        (tx) => {
          return { ...tx, network: Network.Celo }
        }
      ),
      transactions: (state.transactions.transactions as TokenTransaction[]).map((tx) => {
        const __typename = // @ts-ignore
          tx.__typename === 'TokenTransferV2'
            ? 'TokenTransferV3' // @ts-ignore
            : tx.__typename === 'NftTransferV2'
              ? 'NftTransferV3'
              : 'TokenExchangeV3'
        return {
          ...tx,
          __typename,
          network: Network.Celo,
        }
      }),
    },
  }),
  146: (state: any) => ({
    ...state,
    localCurrency: {
      ..._.omit(state.localCurrency, 'exchangeRates'),
      // We were previously fetching cUSD to local, but blockchain-api was returning USD to local
      // assuming cUSD == USD, so it's correct to keep this rate here
      // Historical: v16 wrote exchangeRates['cUSD']. Hardcoded literal so this
      // migration stays correct if Currency.Dollar's value is rebranded later.
      usdToLocalRate: state.localCurrency.exchangeRates.cUSD,
    },
  }),
  147: (state: any) => ({
    ...state,
    transactions: {
      ...state.transactions,
      standbyTransactions: (
        state.transactions.standbyTransactions as (StandbyTransaction & { network: Network })[]
      ).map((tx) => {
        return {
          ..._.omit(tx, 'network'),
          networkId: networkConfig.networkToNetworkId[tx.network],
        }
      }),
      transactions: (
        state.transactions.transactions as (TokenTransaction & { network: Network })[]
      ).map((tx) => {
        return {
          ..._.omit(tx, 'network'),
          networkId: networkConfig.networkToNetworkId[tx.network],
        }
      }),
    },
  }),
  148: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      showNotificationSpotlight: true, // true for all upgrading users
    },
  }),
  149: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      activeScreen: Object.values(Screens).includes(state.app.activeScreen)
        ? state.app.activeScreen
        : 'Main', // same as initial state. should be very rare, since removed screens were not present in prev app version.
    },
  }),
  150: (state: any) => ({
    ...state,
    tokens: {
      ...state.tokens,
      tokenBalances: {},
    },
  }),
  151: (state: any) => ({
    ...state,
    tokens: {
      ...state.tokens,
      tokenBalances: {},
    },
  }),
  152: (state: any) => state,
  153: (state: any) => ({
    ...state,
    exchange: _.omit(state.exchange, 'isLoading'),
  }),
  154: (state: any) => ({
    ...state,
    exchange: {
      ..._.omit(state.exchange, 'exchangeRates', 'tobinTax'),
    },
  }),
  155: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'paymentDeepLinkHandler'),
  }),
  156: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'requireCPV'),
  }),
  157: (state: any) => ({
    ...state,
    transactions: {
      ...state.transactions,
      standbyTransactions: [],
      transactions: [],
    },
  }),
  158: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'decentralizedVerificationEnabled'),
  }),
  159: (state: any) => ({
    ...state,
    transactions: _.omit(state.transactions, 'standbyTransactionsLegacy'),
  }),
  160: (state: any) => {
    const output = {
      ...state,
      app: {
        ...state.app,
        activeScreen: Object.values(Screens).includes(state.app.activeScreen)
          ? state.app.activeScreen
          : 'Main', // since PaymentRequestConfirmation screen was deleted
      },
    }
    delete output.paymentRequest // doing this instead of output = {..._.omit(state, 'paymentRequest')} because _.omit removes underscore-prefixed properties too, like the required _persist key
    return output
  },
  161: (state: any) => ({
    ...state,
    transactions: {
      ...state.transactions,
      standbyTransactions: state.transactions.standbyTransactions.map((tx: any) => {
        const { value, tokenId, tokenAddress, comment, hash, ...rest } = tx
        return {
          ...rest,
          __typename: 'TokenTransferV3', // only transfers were previously supported
          transactionHash: hash,
          amount: {
            value,
            tokenId,
            tokenAddress,
          },
          metadata: {
            comment,
          },
        }
      }),
      transactions: state.transactions.transactions.map((tx: any) => {
        return {
          ...tx,
          status: 'Complete',
        }
      }),
    },
  }),
  162: (state: any) => ({
    ...state,
    transactions: {
      ...state.transactions,
      standbyTransactions: state.transactions.standbyTransactions.filter((tx: any) => {
        // this migration requires extra data on completed standby transactions
        // that we cannot recover, so we remove these from the store. this is
        // low risk since completed tx's will be returned by blockchain-api
        // eventually.
        return tx.status !== 'Complete'
      }),
    },
  }),
  163: (state: any) => ({
    ...state,
    send: { ..._.omit(state.send, 'lastUsedCurrency'), lastUsedTokenId: undefined },
  }),
  164: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'rampCashInButtonExpEnabled'),
  }),
  165: (state: any) => {
    const transactionsByNetworkId: any = {}
    for (const tx of state.transactions.transactions) {
      const txNetworkId = tx.networkId ?? networkConfig.defaultNetworkId
      transactionsByNetworkId[txNetworkId] = [...(transactionsByNetworkId[txNetworkId] ?? []), tx]
    }

    return {
      ...state,
      transactions: {
        ..._.omit(state.transactions, 'transactions'),
        transactionsByNetworkId,
      },
    }
  },
  166: (state: any) => ({ ...state, app: { ...state.app, hideHomeBalances: false } }),
  167: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      rampCashInButtonExpEnabled: false,
    },
  }),
  168: (state: any) => ({
    ...state,
    swap: _.omit(state.swap, 'swapUserInput'),
  }),
  169: (state: any) => state,
  170: (state: any) => ({
    ...state,
    supercharge: _.omit(state.supercharge, 'superchargeV2Enabled', 'superchargeV1Addresses'),
  }),
  171: (state: any) => ({
    ...state,
    app: {
      ...state.app,
      multichainBetaStatus: MultichainBetaStatus.NotSeen,
    },
  }),
  172: (state: any) => ({
    ...state,
    swap: {
      ..._.omit(state.swap, 'swapInfo'),
      currentSwap: null,
    },
  }),
  173: (state: any) => ({
    ...state,
    swap: _.omit(state.swap, 'swapState'),
  }),
  174: (state: any) => ({
    ...state,
    identity: {
      ...state.identity,
      addressToVerificationStatus: {},
    },
  }),
  175: (state: any) => ({
    ...state,
    tokens: {
      ...state.tokens,
      tokenBalances: _.mapValues(state.tokens.tokenBalances, (item: any) => {
        const newItem = _.omit(item, 'isCoreToken')
        if (item.isCoreToken !== undefined) {
          newItem.isFeeCurrency = item.isCoreToken
          newItem.canTransferWithComment = item.isCoreToken
        }
        return newItem
      }),
    },
  }),
  176: (state: any) => ({
    ...state,
    identity: {
      ...state.identity,
      lastSavedContactsHash: null,
    },
  }),
  177: (state: any) => ({
    ...state,
    swap: {
      ...state.swap,
      ...(state.swap.priceImpactWarningThreshold && {
        priceImpactWarningThreshold: state.swap.priceImpactWarningThreshold * 100,
      }),
    },
  }),
  178: (state: any) => ({
    ...state,
    swap: _.omit(state.swap, 'guaranteedSwapPriceEnabled'),
  }),
  179: (state: any) => ({
    ...state,
    priceHistory: {},
  }),
  180: (state: any) => ({
    ...state,
    send: {
      ...state.send,
      recentRecipients: state.send.recentRecipients.filter(
        (recentRecipient: Recipient) => !!recentRecipient.address
      ),
    },
  }),
  181: (state: any) => ({
    ...state,
    nfts: {
      ...state.nfts,
      nfts: [],
    },
  }),
  182: (state: any) => ({
    ...state,
    tokens: {
      ...state.tokens,
      importedTokens: {},
    },
  }),
  183: (state: any) => ({
    ...state,
    home: { ...state.home, cleverTapInboxMessages: [] },
  }),
  184: (state: any) => ({
    ...state,
    swap: { ...state.swap, lastSwapped: [] },
  }),
  185: (state: any) => ({
    ...state,
    tokens: _.omit(state.tokens, 'importedTokens'),
  }),
  186: (state: any) => ({
    ...state,
    home: { ...state.home, hasVisitedHome: !!state.web3.account },
    app: { ...state.app, pendingDeepLinks: [] },
  }),
  187: (state: any) => ({
    ...state,
    dapps: _.omit(
      state.dapps,
      'dappConnectInfo',
      'dappFavoritesEnabled',
      'dappsMinimalDisclaimerEnabled'
    ),
  }),
  188: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'celoEuroEnabled', 'rewardPillText'),
    send: _.omit(state.send, 'inviteRewardWeeklyLimit', 'inviteRewardCusd'),
  }),
  189: (state: any) => ({
    ...state,
    home: { ...state.home, nftCelebration: null },
  }),
  190: (state: any) => {
    // TuCop only supports COP and USD - map any other currency to COP as default
    const validCurrencies = ['COP', 'USD']
    const preferredCurrencyCode = validCurrencies.includes(
      state.localCurrency.preferredCurrencyCode
    )
      ? state.localCurrency.preferredCurrencyCode
      : LocalCurrencyCode.COP
    const fetchedCurrencyCode = validCurrencies.includes(state.localCurrency.fetchedCurrencyCode)
      ? state.localCurrency.fetchedCurrencyCode
      : LocalCurrencyCode.COP

    return {
      ...state,
      localCurrency: {
        ...state.localCurrency,
        preferredCurrencyCode,
        fetchedCurrencyCode,
      },
    }
  },
  191: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'walletConnectV1Enabled'),
  }),
  192: (state: any) => ({
    ...state,
    app: _.omit(state.app, [
      'showPriceChangeIndicatorInBalances',
      'visualizeNFTsEnabledInHomeAssetsPage',
    ]),
  }),
  193: (state: any) => state,
  194: (state: any) => ({
    ...state,
    send: {
      ..._.omit(state.send, 'showSendToAddressWarning'),
      encryptedComment: null,
      isEncryptingComment: false,
    },
  }),
  195: (state: any) => state,
  196: (state: any) => ({
    ...state,
    jumpstart: {
      claimStatus: 'idle',
    },
  }),
  197: (state: any) => ({
    ...state,
    web3: _.omit(state.web3, 'twelveWordMnemonicEnabled'),
  }),
  198: (state: any) => ({
    ...state,
    home: {
      ...state.home,
      nftCelebration: null,
    },
  }),
  199: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'rampCashInButtonExpEnabled'),
  }),
  200: (state: any) => ({
    ...state,
    jumpstart: {
      ...state.jumpstart,
      depositStatus: 'idle',
    },
  }),
  201: (state: any) => ({
    ...state,
    app: {
      ..._.omit(state.app, 'hideHomeBalances'),
      hideBalances: state.app.hideHomeBalances,
    },
  }),
  202: (state: any) => ({
    ...state,
    walletConnect: {
      ...state.walletConnect,
      pendingSessions: [],
    },
  }),
  203: (state: any) => ({
    ...state,
    jumpstart: {
      ...state.jumpstart,
      reclaimStatus: 'idle',
    },
  }),
  204: (state: any) => {
    function chooseNetworkId({ networkId, network }: { networkId?: NetworkId; network?: string }) {
      // hooks API has been returning 'networkId' since 4/2/2024, so users who have been active since then already have networkId in state
      if (networkId) {
        return networkId
      }
      // users inactive since before 4/2 have 'network' in their state - default everything to mainnet now
      return NetworkId['celo-mainnet']
    }

    function chooseNetworkIds({
      networkIds,
      networks,
    }: {
      networkIds?: NetworkId[]
      networks?: string[]
    }) {
      if (networkIds) {
        return networkIds
      }
      if (networks) {
        return networks.map(() => NetworkId['celo-mainnet'])
      }
      // should never happen, but only celo mainnet has been released so far
      return [NetworkId['celo-mainnet']]
    }

    return {
      ...state,
      positions: {
        ...state.positions,
        shortcuts: state.positions.shortcuts.map(
          (shortcut: { networks?: string[]; networkIds?: NetworkId[] }) => {
            return {
              ..._.omit(shortcut, 'networks'),
              networkIds: chooseNetworkIds(shortcut),
            }
          }
        ),
        positions: state.positions.positions.map(
          (position: {
            network?: string
            networkId?: NetworkId
            tokens: { network: string }[]
          }) => {
            // deliberately using types specific to this migration since they are frozen, whereas types used in the app
            //  can have breaking changes relevant to this migration
            type LegacyToken = {
              network?: string
              networkId?: NetworkId
              tokens?: LegacyToken[]
            }
            type UpdatedToken = { networkId: NetworkId; tokens?: UpdatedToken[] }

            function recursivelyUpdateToken(token: LegacyToken): UpdatedToken {
              const output: UpdatedToken = {
                ..._.omit(token, 'network', 'tokens'),
                networkId: chooseNetworkId(token),
              }
              if (token.tokens) {
                output.tokens = token.tokens.map(recursivelyUpdateToken)
              }
              return output
            }

            return {
              ..._.omit(position, 'network'),
              networkId: chooseNetworkId(position),
              tokens: position.tokens.map(recursivelyUpdateToken),
            }
          }
        ),
      },
    }
  },
  205: (state: any) => state,
  206: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'skipVerification'),
  }),
  207: (state: any) => ({
    ...state,
    points: {
      ...state.points,
      pointsConfig: { activitiesById: {} },
      pointsConfigStatus: 'idle',
    },
  }),
  208: (state: any) => ({
    ...state,
    identity: {
      ...state.identity,
      shouldRefreshStoredPasswordHash: true,
    },
  }),
  209: (state: any) => ({
    ...state,
    points: {
      ...state.points,
      pendingPointsEvents: [],
    },
  }),
  210: (state: any) => ({
    ...state,
    points: {
      ...state.points,
      pointsHistory: [],
    },
  }),
  211: (state: any) => ({
    ...(_.omit(state, 'exchange') as any),
  }),
  212: (state: any) => state,
  213: (state: any) => ({
    ...state,
    earn: {
      depositStatus: 'idle',
    },
  }),
  214: (state: any) => state,
  215: (state: any) => ({
    ...state,
    points: {
      ...state.points,
      introHasBeenDismissed: false,
    },
  }),
  216: (state: any) => ({
    ...state,
    earn: {
      depositStatus: 'idle',
      withdrawStatus: 'idle',
    },
  }),
  217: (state: any) => ({
    ...state,
    points: {
      ...state.points,
      trackOnceActivities: {
        'create-wallet': false,
      },
    },
  }),
  218: (state: any) => ({
    ...state,
    earn: {
      ...state.earn,
      poolInfoFetchStatus: 'idle',
    },
  }),
  219: (state: any) => ({
    ...state,
    positions: {
      ...state.positions,
      positions: [], // clear positions, they will be fetched again
    },
  }),
  220: (state: any) => state,
  221: (state: any) => state,
  222: (state: any) => ({
    ...state,
    positions: {
      ...state.positions,
      // Note: we're not clearing positions again here, even if we added positionId
      // because migration 219 already cleared positions, and positionIds were already returned by the hooks API
      earnPositionIds: [],
    },
  }),
  223: (state: any) => ({
    ...state,
    recipients: {
      ..._.omit(state.recipients, 'valoraRecipientCache'),
      appRecipientCache: state.recipients.valoraRecipientCache || {},
    },
  }),
  224: (state: any) => ({
    ...(_.omit(state, 'supercharge') as any),
    app: _.omit(state.app, 'superchargeApy', 'superchargeTokenConfigByToken'),
    account: _.omit(state.account, 'dismissedKeepSupercharging', 'dismissedStartSupercharging'),
  }),
  225: (state: any) => ({
    ...(_.omit(state, 'escrow') as any),
    transactions: _.omit(
      state.transactions,
      'recentTxRecipientsCache',
      'inviteTransactions',
      'knownFeedTransactions'
    ),
  }),
  226: (state: any) => ({
    ...(_.omit(state, 'fees') as any),
  }),
  227: (state: any) => ({
    ...state,
    account: _.omit(state.account, 'pictureUri'),
  }),
  228: (state: any) => ({
    ...state,
    identity: _.omit(
      state.identity,
      'walletToAccountAddress',
      'e164NumberToSalt',
      'addressToDataEncryptionKey'
    ),
    web3: _.omit(
      state.web3,
      'accountInWeb3Keystore',
      'dataEncryptionKey',
      'isDekRegistered',
      'mtwAddress'
    ),
  }),
  229: (state: any) => {
    const transactionsByNetworkId: any = {}
    for (const networkId of Object.keys(state.transactions.transactionsByNetworkId)) {
      const transactions = []
      for (const tx of state.transactions.transactionsByNetworkId[networkId]) {
        networkId === NetworkId['arbitrum-one'] && tx.providerId && tx.providerId === 'aave-v3'
          ? transactions.push({ ...tx, providerId: 'aave' })
          : transactions.push(tx)
      }
      transactionsByNetworkId[networkId] = transactions
    }
    return {
      ...state,
      transactions: {
        ...state.transactions,
        transactionsByNetworkId,
        standbyTransactions: state.transactions.standbyTransactions.map((tx: any) => {
          return tx.providerId && tx.providerId === 'aave-v3' ? { ...tx, providerId: 'aave' } : tx
        }),
      },
    }
  },
  230: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'minVersion'),
  }),
  231: (state: any) => ({
    ...state,
    jumpstart: {
      ...state.jumpstart,
      introHasBeenSeen: false,
    },
  }),
  232: (state: any) => ({
    ...state,
    app: _.omit(state.app, 'numberVerified'),
  }),
  233: (state: any) => state,
  234: (state: any) => ({
    ...state,
    transactions: {
      ...state.transactions,
      feedFirstPage: [],
    },
  }),
  235: (state: any) => state,
  236: (state: any) => ({
    ...state,
    tokens: _.omit(state.tokens, 'loading'),
  }),
  237: (state: any) => {
    // This migration is taken directly from the old initial route logic. The
    // only difference is that the multi-chain beta screen has been removed, since
    // it required fetching a feature gate.
    const lastOnboardingStepScreen = (() => {
      if (!state.i18n.language) {
        return Screens.Language
      } else if (!state.account.acceptedTerms || state.account.pincodeType === PincodeType.Unset) {
        return Screens.Welcome
      } else if (!state.web3.account) {
        return state.account.choseToRestoreAccount
          ? ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.CloudBackup]
            ? Screens.ImportSelect
            : Screens.ImportWallet
          : Screens.Welcome
      } else if (
        state.account.recoveryPhraseInOnboardingStatus ===
        RecoveryPhraseInOnboardingStatus.InProgress
      ) {
        return Screens.ProtectWallet
      } else if (
        !state.identity.hasSeenVerificationNux &&
        ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.PhoneVerification]
      ) {
        return Screens.VerificationStartScreen
      } else {
        return Screens.TabNavigator
      }
    })()
    const onboardingCompleted = lastOnboardingStepScreen === Screens.TabNavigator

    return {
      ...state,
      account: {
        ...state.account,
        onboardingCompleted,
        lastOnboardingStepScreen,
      },
      identity: _.omit(state.identity, 'hasSeenVerificationNux'),
    }
  },
  238: (state: any) => ({
    ...state,
    buckspay: {
      flowStatus: 'idle',
      lastBankDetails: null,
      transactionHash: null,
      bucksPayCode: null,
      bucksPayStatus: null,
      certificateUrl: null,
      error: null,
    },
  }),
  239: (state: any) => ({
    ...state,
    buckspay: {
      ...state.buckspay,
      // Reset BucksPay state (test transaction cleanup)
      flowStatus: 'idle',
      transactionHash: null,
      bucksPayCode: null,
      bucksPayStatus: null,
    },
  }),
  240: (state: any) => {
    // Historical migration retained for version continuity; deprecated test
    // networks were collapsed into Celo mainnet in a subsequent app release.
    return state
  },
  241: (state: any) => ({
    ...state,
    gold: {
      goldPriceUsd: null,
      goldPrice24hChange: null,
      goldPriceFetchedAt: null,
      buyStatus: 'idle',
      sellStatus: 'idle',
      priceFetchStatus: 'idle',
      buyTxHash: null,
      sellTxHash: null,
      priceAlerts: [],
      error: null,
    },
  }),
  242: (state: any) => ({
    ...state,
    buckspay: {
      ...state.buckspay,
      // Cleanup: reset test BucksPay transaction from migration 239
      flowStatus: 'idle',
      transactionHash: null,
      bucksPayCode: null,
      bucksPayStatus: null,
    },
  }),
  243: (state: any) => state,
  244: (state: any) => ({
    ...state,
    buckspay: {
      ...state.buckspay,
      // Cleanup: reset any pending BucksPay transaction
      flowStatus: 'idle',
      transactionHash: null,
      bucksPayCode: null,
      bucksPayStatus: null,
    },
  }),
  245: (state: any) => {
    // Historical: previously dropped a deprecated third-party slice from
    // persisted state. Now a no-op so the migration number stays reserved
    // without referencing the legacy key by name. autoMergeLevel2 ignores
    // any orphan top-level keys not registered in reducersList, so leaving
    // the old slice on disk for users that never re-installed is harmless.
    return state
  },
  246: (state: any) => {
    // Rename the misspelled "AccounSetupFailureScreen" persisted value
    // to "AccountSetupFailureScreen" so users mid-onboarding keep the
    // right resume target after the screen enum was corrected.
    if (state.account?.lastOnboardingStepScreen === 'AccounSetupFailureScreen') {
      return {
        ...state,
        account: {
          ...state.account,
          lastOnboardingStepScreen: 'AccountSetupFailureScreen',
        },
      }
    }
    return state
  },
  247: (state: any) => {
    // Phase 3 foundation: introduce the dollarsSpend slice for multi-step
    // Dolares swap orchestration. No prior shape exists; seed with the
    // initial state so the RootState schema validates.
    return {
      ...state,
      dollarsSpend: { inFlight: null },
    }
  },
  248: (state: any) => {
    // Track B Task 4: add `transitioning` flag to dollarsSpend so the
    // TransactionFlowShell can render a brief transitional state and avoid
    // the blank frame between multiSwapStepFailed and PartialSuccessSheet
    // committing. Default to false for existing persisted state.
    return {
      ...state,
      dollarsSpend: {
        ...state.dollarsSpend,
        transitioning: false,
      },
    }
  },
  249: (state: any) => {
    // Track A Task 4: seed the new `transactionInFlight` slice that backs the
    // useTransactionInFlight hook (the keystone abstraction for in-flight
    // transaction state across feature flows). No prior shape to migrate.
    return {
      ...state,
      transactionInFlight: {
        byFlow: {},
      },
    }
  },
  250: (state: any) => {
    // Track B Task 1: seed the new `sentTransactionLog` slice. This backs the
    // idempotency layer in `sendPreparedTransactions` so that a crash mid-batch
    // can be recovered on saga reentry without re-broadcasting transactions
    // that were already submitted to the network.
    return {
      ...state,
      sentTransactionLog: {
        byFlow: {},
      },
    }
  },
  251: (state: any) => {
    // Track C: dollarsSpend `inFlight.isAtomic` flag. If a user persisted an
    // in-flight from before the migration, default to false (legacy multi-step).
    if (!state.dollarsSpend?.inFlight) return state
    return {
      ...state,
      dollarsSpend: {
        ...state.dollarsSpend,
        inFlight: {
          ...state.dollarsSpend.inFlight,
          isAtomic: false,
        },
      },
    }
  },
  252: (state: any) => {
    // Neeru zero-exposure refactor renames the persisted position shape
    // (five fields renamed to opaque wire names). Rather than rewriting
    // every persisted entry, clear the cached positions on upgrade: the earn
    // screen refetches from the backend on mount, so the visible impact is a
    // single fetch cycle and no data loss.
    if (!state.neeru) return state
    return {
      ...state,
      neeru: {
        ...state.neeru,
        positions: [],
        optimisticPositions: [],
      },
    }
  },
  253: (state: any) => {
    // Firebase / Jumpstart / Invite teardown (PR #318). The `jumpstart`
    // reducer was removed; drop any persisted jumpstart state so the
    // additionalProperties:false schema validation stays happy on
    // rehydrate for users upgrading from a version that had the slice.
    if (!state || !('jumpstart' in state)) return state
    const { jumpstart: _jumpstart, ...rest } = state
    return rest
  },
  254: (state: any) => {
    // swap.feeMetadataByTxHash added so the tx-details 'Cambiar' screen can
    // render 'Tarifa del proveedor' on any tx we recorded on completion,
    // uniformly with the immediate success screen. Backfill an empty map
    // for users upgrading from a persisted state that predates the field;
    // sagas will populate it as new swaps happen.
    return {
      ...state,
      swap: {
        ...(state.swap ?? {}),
        feeMetadataByTxHash: state.swap?.feeMetadataByTxHash ?? {},
      },
    }
  },
  255: (state: any) => {
    // BucksPay teardown. The buckspay reducer, saga, screens, provider tile,
    // sentry taxonomy entry and networkConfig constants were all deleted.
    // Drop any persisted buckspay slice so the additionalProperties:false
    // RootState schema validation stays happy on rehydrate for users
    // upgrading from a version that had the slice.
    if (!state || !('buckspay' in state)) return state
    const { buckspay: _buckspay, ...rest } = state
    return rest
  },
  256: (state: any) => {
    // Redesign v5 Enviar/Pagar: names saved on this phone, the last send per
    // address and the Bre-B keys already paid.
    return {
      ...state,
      send: {
        ...(state.send ?? {}),
        savedRecipients: state.send?.savedRecipients ?? [],
        lastSentByAddress: state.send?.lastSentByAddress ?? {},
      },
      ...(state.bridgeramp
        ? {
            bridgeramp: {
              ...state.bridgeramp,
              savedPayees: state.bridgeramp.savedPayees ?? [],
            },
          }
        : {}),
    }
  },
  257: (state: any) => {
    // Recargar v5: the receive choice (Pesos or Dolares) and the last finished deposit
    // are stored with the deposit.
    if (!state?.bridgeramp?.deposit) return state
    return {
      ...state,
      bridgeramp: {
        ...state.bridgeramp,
        deposit: {
          ...state.bridgeramp.deposit,
          receive: state.bridgeramp.deposit.receive ?? 'pesos',
          done: state.bridgeramp.deposit.done ?? null,
        },
      },
    }
  },
  258: (state: any) => {
    // Inicio v5: the balance card the user brought to the front is remembered.
    return {
      ...state,
      app: {
        ...(state.app ?? {}),
        balanceCardFront: state.app?.balanceCardFront ?? 'pesos',
      },
    }
  },
  259: (state: any) => {
    // Cambiar/Oro v5: the last swap pair and the last gold sell choice.
    return {
      ...state,
      ...(state.swap ? { swap: { ...state.swap, lastPair: state.swap.lastPair ?? null } } : {}),
      ...(state.gold
        ? { gold: { ...state.gold, lastSellReceive: state.gold.lastSellReceive ?? null } }
        : {}),
    }
  },
  260: (state: any) => {
    // Retirar: a withdraw refused under the minimum keeps the minimum in dollars.
    if (!state?.bridgeramp?.withdraw) return state
    return {
      ...state,
      bridgeramp: {
        ...state.bridgeramp,
        withdraw: {
          ...state.bridgeramp.withdraw,
          errorMinimumUsd: state.bridgeramp.withdraw.errorMinimumUsd ?? null,
        },
      },
    }
  },
  261: (state: any) => {
    // The P2P receipt is no longer opened from a signed link kept in state:
    // drop any link a device still has stored.
    if (!state.tucopramp?.offramp) return state
    return {
      ...state,
      tucopramp: {
        ...state.tucopramp,
        offramp: _.omit(
          state.tucopramp.offramp,
          'proofUrl',
          'proofUrlLoading',
          'proofUrlErrorCode'
        ),
      },
    }
  },
  262: (state: any) => {
    // A receipt rejected for retry keeps the ramp's reason next to the flag.
    if (!state.tucopramp?.onramp) return state
    return {
      ...state,
      tucopramp: {
        ...state.tucopramp,
        onramp: {
          ...state.tucopramp.onramp,
          proofRejectedReason: state.tucopramp.onramp.proofRejectedReason ?? null,
        },
      },
    }
  },
  263: (state: any) => {
    if (!state.neeru) return state
    return {
      ...state,
      neeru: { ...state.neeru, closedPositionIds: state.neeru.closedPositionIds ?? [] },
    }
  },
  264: (state: any) => {
    if (!state.neeru) return state
    const now = Date.now()
    const ids: string[] = state.neeru.closedPositionIds ?? []
    return {
      ...state,
      neeru: {
        ...state.neeru,
        closedPositionAt: Object.fromEntries(ids.map((id) => [id, now])),
      },
    }
  },
  265: (state: any) => ({
    ...state,
    swap: { ...state.swap, activation: null },
    // Sessions still stored already block activation; with none stored the
    // last use is unknown before this version.
    walletConnect: state.walletConnect
      ? {
          ...state.walletConnect,
          ...((state.walletConnect.sessions ?? []).length > 0 && { lastUsedAt: Date.now() }),
        }
      : state.walletConnect,
  }),
  266: (state: any) => ({
    ...(_.omit(state, 'wriFeeAdapterBootstrap') as any),
  }),
}
