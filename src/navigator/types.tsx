import { SendOrigin, WalletConnectPairingOrigin } from 'src/analytics/types'
import { EarnActiveMode, EarnTabType } from 'src/earn/types'
import { DirectOrderRef } from 'src/fiatExchanges/rampHistory'
import { RampDirection } from 'src/fiatExchanges/rampProviders'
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
import { SerializableTransactionRequest } from 'src/viem/preparedTransactionSerialization'
import { ActionRequestProps } from 'src/walletConnect/screens/ActionRequest'
import { SessionRequestProps } from 'src/walletConnect/screens/SessionRequest'
import { WalletConnectRequestType } from 'src/walletConnect/types'
import { StatusPillVariant } from 'src/components/StatusPill'
import type { HomeNotice } from 'src/home/SystemNotices'
import { LookalikeRecipient } from 'src/send/addressValidation'
import type { ExchangeOrigin } from 'src/swap/types'
import {
  DirectWithdrawPrefill,
  P2POfframpPrefill,
  WithdrawDestinationChoice,
  WithdrawDraft,
  WithdrawDraftWithDestination,
} from 'src/fiatExchanges/withdrawDraft'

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
  // Steps in this send: 4 with the currency step, 3 without it.
  totalSteps?: number
  // The amount came inside a scanned code or link (s2-34): no step label.
  amountFromCode?: boolean
}

type SendEnterAmountParams = {
  recipient: Recipient & { address: string }
  isFromScan: boolean
  origin: SendOrigin
  forceTokenId?: boolean
  defaultTokenIdOverride?: string
  // True when the user picked the currency on its own step. The step count no
  // longer depends on it (always 4); kept for old navigation params.
  tokenStepShown?: boolean
  // Token amount to prefill ("Cambiar monto" from a code with an amount).
  initialAmount?: string
}

interface ValidateRecipientParams {
  requesterAddress?: string
  origin: SendOrigin
  recipient: Recipient
  forceTokenId?: boolean
  defaultTokenIdOverride?: string
}

// Where a backup flow started, so it can return there.
export type BackupOrigin = 'settings' | 'home'

export type StackParamList = {
  [Screens.BackupComplete]: { isAccountRemoval?: boolean; origin?: BackupOrigin } | undefined
  [Screens.BackupIntroduction]: { origin?: BackupOrigin } | undefined
  [Screens.AccountKeyEducation]:
    | undefined
    | {
        nextScreen?: keyof StackParamList
        origin?: 'cabOnboarding'
      }
  [Screens.AccountSetupFailureScreen]: undefined
  [Screens.BackupPhrase]:
    | { isAccountRemoval?: boolean; origin?: BackupOrigin; revokePhone?: boolean }
    | undefined
  [Screens.BackupQuiz]:
    | {
        isAccountRemoval?: boolean
        origin?: 'onboarding' | BackupOrigin
        revokePhone?: boolean
      }
    | undefined
  [Screens.ChooseYourAdventure]: undefined
  [Screens.EarnBeforeDeposit]: { pool: EarnPosition }
  [Screens.EarnWithdrawChoose]: { pool: EarnPosition }
  [Screens.EarnEnterAmount]: {
    pool: EarnPosition
    mode?: Extract<EarnActiveMode, 'deposit' | 'swap-deposit' | 'withdraw'>
    step?: { current: number; total: number }
    // 'detail': the flow started on NeeruVaultDetail and "Listo" goes back there.
    returnTo?: 'detail'
  }
  [Screens.EarnConfirmationScreen]: {
    pool: EarnPosition
    mode: EarnActiveMode
    inputAmount?: string
    inputTokenId?: string
    useMax: boolean
    step?: { current: number; total: number }
    returnTo?: 'detail'
  }
  [Screens.EarnHome]: { activeEarnTab?: EarnTabType } | undefined
  [Screens.EarnPoolInfoScreen]: { pool: EarnPosition }
  [Screens.NeeruVaultDetail]: { pool: EarnPosition }
  [Screens.NeeruManagePosition]: { position: NeeruIndividualPosition; pool: EarnPosition }
  [Screens.NeeruWithdrawChoose]: { pool: EarnPosition }
  [Screens.NeeruWithdrawReview]: {
    position: NeeruIndividualPosition
    pool: EarnPosition
    amountOnly?: boolean
  }
  [Screens.ErrorScreen]: {
    errorMessage?: string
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
  [Screens.ImportSelect]: undefined
  [Screens.ImportWallet]:
    | {
        clean: boolean
        showZeroBalanceModal?: boolean
      }
    | undefined
  [Screens.ImportWalletProgress]: { phase: 'checking' | 'restoring' }
  [Screens.WalletRestored]: { origin: 'import' | 'storeWipe' }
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
  [Screens.NftsInfoCarousel]: { nfts: Nft[]; networkId: NetworkId }
  [Screens.PincodeEnter]: {
    withVerification?: boolean
    onSuccess: (pin: string) => void
    onCancel: () => void
    account?: string
    title?: string
    subtitle?: string
  }
  [Screens.PincodeSet]:
    | {
        changePin?: boolean
        choseToRestoreAccount?: boolean
        importFlow?: boolean
        registrationStep?: { step: number; totalSteps: number }
        showGuidedOnboarding?: boolean
      }
    | undefined
  [Screens.ProtectWallet]: undefined
  [Screens.OnboardingRecoveryPhrase]:
    | {
        origin?: 'cabOnboarding'
      }
    | undefined
  [Screens.Profile]: undefined
  [Screens.ProfileSubmenu]: { notice?: 'nameSaved' } | undefined
  [Screens.LegalSubmenu]: undefined
  [Screens.PreferencesSubmenu]: { notice?: 'currencyChanged' } | undefined
  [Screens.SecuritySubmenu]:
    | { promptConfirmRemovalModal?: boolean; notice?: 'pinNotChanged' | 'backupSkipped' }
    | undefined
  [Screens.SettingsMenu]: undefined
  [Screens.QRNavigator]: NestedNavigatorParams<QRTabParamList> | undefined
  [Screens.ReceiveFromExchange]: undefined
  [Screens.ReceiveTokens]: undefined
  [Screens.RegulatoryTerms]: undefined
  [Screens.ReFiColombiaSubsidies]: undefined
  [Screens.SanctionedCountryErrorScreen]: undefined
  [Screens.SelectCountry]: {
    countries: Countries
    selectedCountryCodeAlpha2: string
    onSelectCountry(countryCode: string): void
  }
  [Screens.SelectLocalCurrency]: undefined
  [Screens.SendSelectRecipient]:
    | {
        forceTokenId?: boolean
        defaultTokenIdOverride?: string
      }
    | undefined
  [Screens.SendConfirmation]: SendConfirmationParams
  [Screens.SendConfirmationModal]: SendConfirmationParams
  [Screens.SendStatus]: {
    tokenId: string
    amount: string
    recipientName?: string
    // Set right before the send is dispatched; picks this send's in-flight flow.
    startedAt: number
  }
  [Screens.SendEnterAmount]: SendEnterAmountParams
  [Screens.SendEnterAddress]:
    | {
        forceTokenId?: boolean
        defaultTokenIdOverride?: string
        prefillAddress?: string
      }
    | undefined
  [Screens.SendSelectToken]: SendEnterAmountParams
  [Screens.SendConfirmAddress]: {
    address: string
    lookalike?: LookalikeRecipient
    isFromScan: boolean
    forceTokenId?: boolean
    defaultTokenIdOverride?: string
    // Set when the code carried an amount: confirming this address opens the review.
    confirmation?: SendConfirmationParams
  }
  [Screens.SignInWithEmail]: {
    keylessBackupFlow: KeylessBackupFlow
    origin: KeylessBackupOrigin
  }
  [Screens.StoreWipeRecoveryScreen]: undefined
  [Screens.Support]: undefined
  [Screens.SupportContact]:
    | {
        prefilledText?: string
        order?: {
          id: string
          summary?: string
          status?: { label: string; variant: StatusPillVariant }
        }
      }
    | undefined
  [Screens.SwapEnterAmount]: {
    fromTokenId: string
    toTokenId: string
    // Prefill, processing format ("1234.5"): retry of a failed swap.
    amount?: string
    origin: ExchangeOrigin
    // 3 from the pair step, 2 when the pair came with the route.
    totalSteps?: 2 | 3
  }
  [Screens.SwapFinish]: { id: string }
  [Screens.SwapReview]: {
    fromTokenId: string
    toTokenId: string
    // Processing format ("1234.5").
    amount: string
    origin: ExchangeOrigin
    totalSteps?: 2 | 3
  }
  [Screens.SwapScreenWithBack]:
    | {
        fromTokenId?: string
        toTokenId?: string
        toTokenNetworkId?: NetworkId
        // Where the swap result offers to go next (Pagar without USDC).
        returnTo?: Screens.BridgeRampPay
      }
    | undefined
  [Screens.TabHome]: { notice?: HomeNotice } | undefined
  [Screens.TabActivity]: {} | undefined
  [Screens.TabInvest]: undefined
  [Screens.TabSwap]: StackParamList[Screens.SwapScreenWithBack]
  [Screens.MyMoney]: { activeAssetTab?: AssetTabType } | undefined
  [Screens.Alianzas]: undefined
  [Screens.TabNavigator]: {
    initialScreen?: Screens.TabHome | Screens.TabSwap | Screens.TabInvest | Screens.TabActivity
  }
  [Screens.TokenDetails]: { tokenId: string }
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
    // Swap and gold only: where "Listo" goes (see finishExchange).
    origin?: ExchangeOrigin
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
  [Screens.EarthquakeDonationIntro]: undefined
  [Screens.EarthquakeDonationAmount]: undefined
  [Screens.EarthquakeDonationReview]: { amountWhole: string }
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
  [Screens.WalletRemovalIntro]: { revokePhone: boolean }
  [Screens.WalletRemovalConfirm]: { revokePhone: boolean }
  [Screens.WalletConnectRequest]:
    | {
        type: WalletConnectRequestType.Loading
        origin: WalletConnectPairingOrigin
        cancellable?: boolean
      }
    | ({
        type: WalletConnectRequestType.Action
      } & ActionRequestProps)
    | ({
        type: WalletConnectRequestType.Session
      } & SessionRequestProps)
    | { type: WalletConnectRequestType.TimeOut }
  [Screens.WalletConnectSessions]:
    | { notice?: { kind: 'connected' | 'disconnected'; dappName: string } }
    | undefined
  [Screens.WalletConnectSessionDetail]: { topic: string }
  [Screens.RampReturnResult]: undefined
  [Screens.WalletConnectResult]: {
    status: 'sent' | 'failed'
    dappName: string
    amountLabel?: string
  }
  [Screens.WalletSecurityPrimer]: undefined
  [Screens.WebViewScreen]: { uri: string }
  [Screens.Welcome]: undefined
  [Screens.MarranitoWithdrawReview]: { stakeIndex: number }
  [Screens.MarranitoStaking]: {
    pool: any
    tokenBalance: string
    walletAddress: string
  }
  [Screens.SelectRampProvider]: { direction: RampDirection; useDollars?: number }
  [Screens.BridgeRampFlow]: { direction: RampDirection; prefill?: DirectWithdrawPrefill }
  [Screens.DepositArrived]: undefined
  [Screens.DepositKey]: { receive: 'pesos' | 'dollars'; skippedChoice?: boolean }
  [Screens.DepositReceiveChoice]: undefined
  [Screens.BridgeRampPay]: undefined
  [Screens.TuCOPRampOfframpFlow]: { prefill?: P2POfframpPrefill } | undefined
  [Screens.WithdrawEnterAmount]: undefined
  [Screens.WithdrawDestination]: {
    draft: WithdrawDraft
    added?: WithdrawDestinationChoice
    // Opens the choice of a new key or account, as the first time.
    addNew?: boolean
  }
  [Screens.WithdrawAddBreBKey]: { draft: WithdrawDraft }
  [Screens.WithdrawBankAccount]: {
    draft: WithdrawDraft
    step: 'bank' | 'type' | 'number'
    bankCode?: string
    bankName?: string
    accountType?: 'savings' | 'checking'
  }
  [Screens.WithdrawMethod]: { draft: WithdrawDraftWithDestination }
  [Screens.WithdrawRecipient]: undefined
  [Screens.TuCOPRampOnrampFlow]: { lateProofOrderId?: string; orderId?: string } | undefined
  [Screens.TuCOPRampUpdateCedulaScreen]: undefined
  [Screens.TuCOPRampOrdersScreen]: undefined
  [Screens.TuCOPRampOrderDetailScreen]: { orderId: string }
  [Screens.DirectOrderDetailScreen]: DirectOrderRef
  [Screens.RampLevelScreen]: undefined
  // Digital Gold (XAUt0)
  [Screens.GoldHome]: undefined
  [Screens.GoldInfoScreen]: { origin?: 'goldHome' } | undefined
  [Screens.GoldBuyPayWith]: undefined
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
  // priceUsd: the gold price step 1 converted pesos with, so later steps show the same pesos.
  [Screens.GoldSellReceive]: { xautAmount: string; priceUsd?: string }
  [Screens.GoldSellConfirmation]: {
    toTokenId: string
    xautAmount: string
    priceUsd?: string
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
