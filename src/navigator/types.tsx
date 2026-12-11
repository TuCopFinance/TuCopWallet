import { KycSchema } from '@fiatconnect/fiatconnect-types'
import { SendOrigin, WalletConnectPairingOrigin } from 'src/analytics/types'
import { EarnActiveMode, EarnTabType } from 'src/earn/types'
import { ExternalExchangeProvider } from 'src/fiatExchanges/ExternalExchanges'
import { DirectOrderRef } from 'src/fiatExchanges/rampHistory'
import { RampDirection } from 'src/fiatExchanges/rampProviders'
import FiatConnectQuote from 'src/fiatExchanges/quotes/FiatConnectQuote'
import { CICOFlow, FiatExchangeFlow, SimplexQuote } from 'src/fiatExchanges/utils'
import { Props as KycLandingProps } from 'src/fiatconnect/KycLanding'
import { FiatAccount } from 'src/fiatconnect/slice'
import { KeylessBackupFlow, KeylessBackupOrigin } from 'src/keylessBackup/types'
import { Screens } from 'src/navigator/Screens'
import { Nft } from 'src/nfts/types'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { EarnPosition } from 'src/positions/types'
import { Recipient } from 'src/recipients/recipient'
import { QrCode, TransactionDataInput } from 'src/send/types'
import { AssetTabType } from 'src/tokens/types'
import { NetworkId, TokenTransaction } from 'src/transactions/types'
import { Countries } from 'src/utils/Countries'
import { Currency } from 'src/utils/currencies'
import { SerializableTransactionRequest } from 'src/viem/preparedTransactionSerialization'
import { ActionRequestProps } from 'src/walletConnect/screens/ActionRequest'
import { SessionRequestProps } from 'src/walletConnect/screens/SessionRequest'
import { WalletConnectRequestType } from 'src/walletConnect/types'

// Typed nested navigator params
type NestedNavigatorParams<ParamList> = {
  [K in keyof ParamList]: undefined extends ParamList[K]
    ? { screen: K; params?: ParamList[K] }
    : { screen: K; params: ParamList[K] }
}[keyof ParamList]

interface SendConfirmationParams {
  origin: SendOrigin
  transactionData: TransactionDataInput
  isFromScan: boolean
}

type SendEnterAmountParams = {
  recipient: Recipient & { address: string }
  isFromScan: boolean
  origin: SendOrigin
  forceTokenId?: boolean
  defaultTokenIdOverride?: string
}

interface ValidateRecipientParams {
  requesterAddress?: string
  origin: SendOrigin
  recipient: Recipient
  forceTokenId?: boolean
  defaultTokenIdOverride?: string
}

export type StackParamList = {
  [Screens.BackupComplete]: { isAccountRemoval?: boolean } | undefined
  [Screens.BackupIntroduction]: {} | undefined
  [Screens.AccountKeyEducation]:
    | undefined
    | {
        nextScreen?: keyof StackParamList
        origin?: 'cabOnboarding'
      }
  [Screens.AccountSetupFailureScreen]: undefined
  [Screens.BackupPhrase]: { isAccountRemoval?: boolean } | undefined
  [Screens.BackupQuiz]: { isAccountRemoval?: boolean } | undefined
  [Screens.FiatDetailsScreen]: {
    quote: FiatConnectQuote
    flow: CICOFlow
  }
  [Screens.BidaliScreen]: { currency?: Currency }
  [Screens.CoinbasePayScreen]: { uri: string }
  [Screens.CashInSuccess]: { provider?: string }
  [Screens.ChooseYourAdventure]: undefined
  [Screens.ConsumerIncentivesHomeScreen]: undefined
  [Screens.DappShortcutsRewards]: undefined
  [Screens.DappShortcutTransactionRequest]: {
    rewardId: string
  }
  [Screens.DappsScreen]: undefined
  [Screens.DebugImages]: undefined
  [Screens.EarnInfoScreen]: undefined
  [Screens.EarnEnterAmount]: {
    pool: EarnPosition
    mode?: Extract<EarnActiveMode, 'deposit' | 'swap-deposit' | 'withdraw'>
  }
  [Screens.EarnConfirmationScreen]: {
    pool: EarnPosition
    mode: Extract<EarnActiveMode, 'claim-rewards' | 'exit' | 'withdraw'>
    inputAmount?: string
    useMax: boolean
  }
  [Screens.EarnHome]: { activeEarnTab?: EarnTabType } | undefined
  [Screens.EarnPoolInfoScreen]: { pool: EarnPosition }
  [Screens.NeeruVaultDetail]: { pool: EarnPosition }
  [Screens.NeeruManagePosition]: { position: NeeruIndividualPosition; pool: EarnPosition }
  [Screens.ErrorScreen]: {
    errorMessage?: string
  }
  [Screens.ExternalExchanges]: {
    tokenId: string
    exchanges: ExternalExchangeProvider[]
  }
  [Screens.ExchangeQR]: {
    flow: CICOFlow
    exchanges?: ExternalExchangeProvider[]
  }
  [Screens.FiatExchangeAmount]: {
    tokenId: string
    flow: CICOFlow
    tokenSymbol: string
  }
  [Screens.FiatExchangeCurrency]: {
    flow: FiatExchangeFlow
  }
  [Screens.FiatExchangeCurrencyBottomSheet]: {
    flow: FiatExchangeFlow
    networkId?: NetworkId
  }
  [Screens.FiatConnectLinkAccount]: {
    quote: FiatConnectQuote
    flow: CICOFlow
  }
  [Screens.FiatConnectReview]: {
    flow: CICOFlow
    normalizedQuote: FiatConnectQuote
    fiatAccount: FiatAccount
    shouldRefetchQuote?: boolean
  }
  [Screens.FiatConnectRefetchQuote]: {
    providerId: string
    kycSchema: KycSchema
  }
  [Screens.FiatConnectTransferStatus]: {
    flow: CICOFlow
    normalizedQuote: FiatConnectQuote
    fiatAccount: FiatAccount
  }
  [Screens.KeylessBackupPhoneCodeInput]: {
    keylessBackupFlow: KeylessBackupFlow
    e164Number: string
    origin: KeylessBackupOrigin
  }
  [Screens.KeylessBackupPhoneInput]: {
    keylessBackupFlow: KeylessBackupFlow
    selectedCountryCodeAlpha2?: string
    origin: KeylessBackupOrigin
  }
  [Screens.KeylessBackupProgress]: {
    keylessBackupFlow: KeylessBackupFlow
    origin: KeylessBackupOrigin
  }
  [Screens.KeylessBackupIntro]: {
    keylessBackupFlow: KeylessBackupFlow
  }
  [Screens.KycDenied]: {
    flow: CICOFlow
    quote: FiatConnectQuote
    retryable: boolean
  }
  [Screens.KycExpired]: {
    flow: CICOFlow
    quote: FiatConnectQuote
  }
  [Screens.KycPending]: {
    flow: CICOFlow
    quote: FiatConnectQuote
  }
  [Screens.Simplex]: {
    simplexQuote: SimplexQuote
    tokenId: string
  }
  [Screens.GoldEducation]: undefined
  [Screens.ImportSelect]: undefined
  [Screens.ImportWallet]:
    | {
        clean: boolean
        showZeroBalanceModal?: boolean
      }
    | undefined
  [Screens.EnableBiometry]: undefined
  [Screens.Language]:
    | {
        nextScreen: keyof StackParamList
      }
    | undefined
  [Screens.LanguageModal]:
    | {
        nextScreen: keyof StackParamList
      }
    | undefined
  [Screens.Licenses]: undefined
  [Screens.LinkPhoneNumber]: undefined
  [Screens.Main]: undefined
  [Screens.MainModal]: undefined
  [Screens.MultichainBeta]: undefined
  [Screens.NotificationCenter]: undefined
  [Screens.NftsInfoCarousel]: { nfts: Nft[]; networkId: NetworkId }
  [Screens.KycLanding]: KycLandingProps
  [Screens.PincodeEnter]: {
    withVerification?: boolean
    onSuccess: (pin: string) => void
    onCancel: () => void
    account?: string
  }
  [Screens.PincodeSet]:
    | {
        changePin?: boolean
        choseToRestoreAccount?: boolean
        registrationStep?: { step: number; totalSteps: number }
        showGuidedOnboarding?: boolean
      }
    | undefined
  [Screens.PointsHome]: undefined
  [Screens.PointsIntro]: undefined
  [Screens.ProtectWallet]: undefined
  [Screens.OnboardingRecoveryPhrase]:
    | {
        origin?: 'cabOnboarding'
      }
    | undefined
  [Screens.Profile]: undefined
  [Screens.ProfileSubmenu]: undefined
  [Screens.LegalSubmenu]: undefined
  [Screens.PreferencesSubmenu]: undefined
  [Screens.SecuritySubmenu]: { promptConfirmRemovalModal?: boolean } | undefined
  [Screens.SettingsMenu]: undefined
  [Screens.QRNavigator]: NestedNavigatorParams<QRTabParamList> | undefined
  [Screens.RegulatoryTerms]: undefined
  [Screens.ReFiColombiaSubsidies]: undefined
  [Screens.SanctionedCountryErrorScreen]: undefined
  [Screens.SelectCountry]: {
    countries: Countries
    selectedCountryCodeAlpha2: string
    onSelectCountry(countryCode: string): void
  }
  [Screens.SelectLocalCurrency]: undefined
  [Screens.SelectProvider]: {
    flow: CICOFlow
    tokenId: string
    amount: {
      crypto: number
      fiat: number
    }
  }
  [Screens.SendSelectRecipient]:
    | {
        forceTokenId?: boolean
        defaultTokenIdOverride?: string
      }
    | undefined
  [Screens.SendConfirmation]: SendConfirmationParams
  [Screens.SendConfirmationModal]: SendConfirmationParams
  [Screens.SendEnterAmount]: SendEnterAmountParams
  [Screens.SignInWithEmail]: {
    keylessBackupFlow: KeylessBackupFlow
    origin: KeylessBackupOrigin
  }
  [Screens.Spend]: undefined
  [Screens.StoreWipeRecoveryScreen]: undefined
  [Screens.Support]: undefined
  [Screens.SupportContact]:
    | {
        prefilledText: string
      }
    | undefined
  [Screens.SwapScreenWithBack]:
    | {
        fromTokenId?: string
        toTokenId?: string
        toTokenNetworkId?: NetworkId
      }
    | undefined
  [Screens.TabDiscover]: {} | undefined
  [Screens.TabHome]: {} | undefined
  [Screens.TabActivity]: {} | undefined
  [Screens.TabWallet]: { activeAssetTab?: AssetTabType } | undefined
  [Screens.TabNavigator]: {
    initialScreen?: Screens.TabHome | Screens.TabWallet | Screens.TabDiscover
  }
  [Screens.TabEarn]: { activeEarnTab?: EarnTabType } | undefined
  [Screens.TokenDetails]: { tokenId: string }
  [Screens.TokenImport]: undefined
  [Screens.TransactionDetailsScreen]: {
    transaction: TokenTransaction
  }
  [Screens.TransactionSuccessScreen]: {
    fromTokenId: string
    toTokenId: string
    fromAmount: string
    toAmount: string
    transactionHash: string
    networkId: NetworkId
    type: 'swap' | 'goldBuy' | 'goldSell' | 'send' | 'earnDeposit' | 'earnWithdraw' | 'earnClaim'
    recipientAddress?: string
    recipientName?: string
    poolName?: string
    // Optional per-leg breakdown for aggregate flows (Dolares -> Pesos with N
    // dollar tokens combined). When present, TransactionSuccessScreen renders
    // an aggregate at the top and a list of concrete legs below.
    legs?: Array<{
      fromTokenId: string
      fromAmount: string
      toAmount: string
      transactionHash: string
      appFeeUsd?: string
    }>
    // Squid integrator fee in USD (already deducted from the delivered
    // amount by Squid at quote time). Passed so the success screen can
    // render a separate "Tarifa de app" row instead of hiding the ~1% cut
    // inside the delivered amount. Aggregated across legs for multi-swap.
    appFeeUsd?: string
  }
  [Screens.EarthquakeDonationSuccessScreen]: {
    amountWhole: string
    transactionHash: string
    networkId: NetworkId
  }
  [Screens.UpgradeScreen]: undefined
  [Screens.ValidateRecipientIntro]: ValidateRecipientParams
  [Screens.ValidateRecipientAccount]: ValidateRecipientParams
  [Screens.VerificationStartScreen]:
    | {
        hasOnboarded?: boolean
        selectedCountryCodeAlpha2?: string
      }
    | undefined
  [Screens.VerificationCodeInputScreen]: {
    registrationStep?: { step: number; totalSteps: number }
    e164Number: string
    countryCallingCode: string
    verificationCompletionScreen: keyof StackParamList
  }
  [Screens.OnboardingSuccessScreen]: undefined
  [Screens.WalletConnectRequest]:
    | { type: WalletConnectRequestType.Loading; origin: WalletConnectPairingOrigin }
    | ({
        type: WalletConnectRequestType.Action
      } & ActionRequestProps)
    | ({
        type: WalletConnectRequestType.Session
      } & SessionRequestProps)
    | { type: WalletConnectRequestType.TimeOut }
  [Screens.WalletConnectSessions]: undefined
  [Screens.WalletSecurityPrimer]: undefined
  [Screens.WebViewScreen]: { uri: string }
  [Screens.Welcome]: undefined
  [Screens.WithdrawSpend]: undefined
  [Screens.MarranitoStaking]: {
    pool: any
    tokenBalance: string
    walletAddress: string
  }
  [Screens.MarranitosMyStakes]: undefined
  [Screens.SelectRampProvider]: { direction: RampDirection }
  [Screens.BridgeRampFlow]: { direction: RampDirection }
  [Screens.BridgeRampPay]: undefined
  [Screens.TuCOPRampOfframpFlow]: undefined
  [Screens.TuCOPRampOnrampFlow]: undefined
  [Screens.TuCOPRampUpdateCedulaScreen]: undefined
  [Screens.TuCOPRampOrdersScreen]: undefined
  [Screens.TuCOPRampOrderDetailScreen]: { orderId: string }
  [Screens.DirectOrderDetailScreen]: DirectOrderRef
  // Digital Gold (XAUt0)
  [Screens.GoldHome]: undefined
  [Screens.GoldInfoScreen]: undefined
  [Screens.GoldBuyEnterAmount]: { fromTokenId?: string } | undefined
  [Screens.GoldBuyConfirmation]: {
    fromTokenId: string
    fromAmount: string
    xautAmount: string
    pricePerOz: string
    estimatedGasFee?: string
    gasFeeTokenId?: string
    preparedTransactions?: SerializableTransactionRequest[]
    toTokenId?: string
    swapProvider?: string
    appFeePercentageIncludedInPrice?: string
  }
  [Screens.GoldSellEnterAmount]: undefined
  [Screens.GoldSellConfirmation]: {
    toTokenId: string
    xautAmount: string
    toAmount: string
    pricePerOz: string
    estimatedGasFee?: string
    gasFeeTokenId?: string
    preparedTransactions?: SerializableTransactionRequest[]
    fromTokenId?: string
    swapProvider?: string
  }
  [Screens.GoldPriceAlerts]: undefined
}

export type QRTabParamList = {
  [Screens.QRCode]:
    | {
        showSecureSendStyling?: true
      }
    | undefined
  [Screens.QRScanner]:
    | {
        showSecureSendStyling?: true
        onQRCodeDetected?: (qrCode: QrCode) => void
        defaultTokenIdOverride?: string
      }
    | undefined
}
