import { BottomSheetBackdrop, BottomSheetBackdropProps } from '@gorhom/bottom-sheet'
import {
  NativeStackNavigationOptions,
  createNativeStackNavigator,
} from '@react-navigation/native-stack'
import { createBottomSheetNavigator } from '@th3rdwave/react-navigation-bottom-sheet'
import * as React from 'react'
import { Platform } from 'react-native'
import SplashScreen from 'react-native-splash-screen'
import AccountKeyEducation from 'src/account/AccountKeyEducation'
import AccountSetupFailureScreen from 'src/account/AccountSetupFailureScreen'
import LegalSubmenu from 'src/account/LegalSubmenu'
import Licenses from 'src/account/Licenses'
import PreferencesSubmenu from 'src/account/PreferencesSubmenu'
import Profile from 'src/account/Profile'
import ProfileSubmenu from 'src/account/ProfileSubmenu'
import SecuritySubmenu from 'src/account/SecuritySubmenu'
import WalletRemovalConfirm from 'src/account/WalletRemovalConfirm'
import WalletRemovalIntro from 'src/account/WalletRemovalIntro'
import StoreWipeRecoveryScreen from 'src/account/StoreWipeRecoveryScreen'
import Support from 'src/account/Support'
import SupportContact from 'src/account/SupportContact'
import AppLoading from 'src/app/AppLoading'
import ErrorScreen from 'src/app/ErrorScreen'
import SanctionedCountryErrorScreen from 'src/app/SanctionedCountryErrorScreen'
import UpgradeScreen from 'src/app/UpgradeScreen'
import BackupComplete from 'src/backup/BackupComplete'
import BackupIntroduction from 'src/backup/BackupIntroduction'
import BackupPhrase, { navOptionsForBackupPhrase } from 'src/backup/BackupPhrase'
import BackupQuiz, { navOptionsForQuiz } from 'src/backup/BackupQuiz'
import EarnConfirmationScreen from 'src/earn/EarnConfirmationScreen'
import EarnBeforeDepositScreen from 'src/earn/EarnBeforeDepositScreen'
import EarnWithdrawChooseScreen from 'src/earn/EarnWithdrawChooseScreen'
import EarnEnterAmount from 'src/earn/EarnEnterAmount'
import EarnHome from 'src/earn/EarnHome'
import GoldBuyConfirmation from 'src/gold/GoldBuyConfirmation'
import GoldBuyEnterAmount from 'src/gold/GoldBuyEnterAmount'
import GoldBuyPayWith from 'src/gold/GoldBuyPayWith'
import GoldHome from 'src/gold/GoldHome'
import GoldInfoScreen from 'src/gold/GoldInfoScreen'
import GoldPriceAlerts from 'src/gold/GoldPriceAlerts'
import GoldSellConfirmation from 'src/gold/GoldSellConfirmation'
import GoldSellEnterAmount from 'src/gold/GoldSellEnterAmount'
import GoldSellReceive from 'src/gold/GoldSellReceive'
import MarranitoStaking from 'src/earn/marranitos/MarranitoStaking'
import MarranitoWithdrawReviewScreen from 'src/earn/marranitos/MarranitoWithdrawReviewScreen'
import EarnPoolInfoScreen from 'src/earn/poolInfoScreen/EarnPoolInfoScreen'
import NeeruManagePositionScreen from 'src/earn/neeru/NeeruManagePositionScreen'
import NeeruVaultDetailScreen from 'src/earn/neeru/NeeruVaultDetailScreen'
import NeeruWithdrawChooseScreen from 'src/earn/neeru/NeeruWithdrawChooseScreen'
import NeeruWithdrawReviewScreen from 'src/earn/neeru/NeeruWithdrawReviewScreen'
import DirectOrderDetailScreen from 'src/fiatExchanges/DirectOrderDetailScreen'
import RampLevelScreen from 'src/fiatExchanges/RampLevelScreen'
import { currentLanguageSelector } from 'src/i18n/selectors'
import ImportWallet from 'src/import/ImportWallet'
import ImportWalletProgress from 'src/import/ImportWalletProgress'
import WalletRestored from 'src/import/WalletRestored'
import KeylessBackupIntro from 'src/keylessBackup/KeylessBackupIntro'
import KeylessBackupPhoneCodeInput from 'src/keylessBackup/KeylessBackupPhoneCodeInput'
import KeylessBackupPhoneInput from 'src/keylessBackup/KeylessBackupPhoneInput'
import KeylessBackupProgress from 'src/keylessBackup/KeylessBackupProgress'
import LinkPhoneNumber from 'src/keylessBackup/LinkPhoneNumber'
import SignInWithEmail from 'src/keylessBackup/SignInWithEmail'
import WalletSecurityPrimer from 'src/keylessBackup/WalletSecurityPrimer'
import { KeylessBackupFlow, KeylessBackupOrigin } from 'src/keylessBackup/types'
import Language from 'src/language/Language'
import SelectLocalCurrency from 'src/localCurrency/SelectLocalCurrency'
import {
  emptyHeader,
  headerWithBackButton,
  noHeader,
  noHeaderGestureDisabled,
  nuxNavigationOptions,
} from 'src/navigator/Headers'
import QRNavigator from 'src/navigator/QRNavigator'
import ReceiveFromExchange from 'src/qrcode/ReceiveFromExchange'
import ReceiveTokens from 'src/qrcode/ReceiveTokens'
import { Screens } from 'src/navigator/Screens'
import SettingsMenu from 'src/navigator/SettingsMenu'
import TabNavigator from 'src/navigator/TabNavigator'
import TabWallet from 'src/tokens/TabWallet'
import AlianzasScreen from 'src/alianzas/AlianzasScreen'
import { getInitialRoute } from 'src/navigator/initialRoute'
import { walletAddressSelector } from 'src/web3/selectors'
import { StackParamList } from 'src/navigator/types'
import NftsInfoCarousel from 'src/nfts/NftsInfoCarousel'
import ChooseYourAdventure from 'src/onboarding/ChooseYourAdventure'
import EnableBiometry from 'src/onboarding/registration/EnableBiometry'
import ImportSelect from 'src/onboarding/registration/ImportSelect'
import OnboardingRecoveryPhrase from 'src/onboarding/registration/OnboardingRecoveryPhrase'
import ProtectWallet from 'src/onboarding/registration/ProtectWallet'
import RegulatoryTerms from 'src/onboarding/registration/RegulatoryTerms'
import SelectCountry from 'src/onboarding/registration/SelectCountry'
import OnboardingSuccessScreen from 'src/onboarding/success/OnboardingSuccessScreen'
import Welcome from 'src/onboarding/welcome/Welcome'
import PincodeEnter from 'src/pincode/PincodeEnter'
import PincodeSet from 'src/pincode/PincodeSet'
import { RootState } from 'src/redux/reducers'
import { store } from 'src/redux/store'
import ReFiColombiaSubsidiesScreen from 'src/subsidies/ReFiColombiaSubsidiesScreen'
import SendConfirmation, { sendConfirmationScreenNavOptions } from 'src/send/SendConfirmation'
import SendStatus from 'src/send/SendStatus'
import SendEnterAmount from 'src/send/SendEnterAmount'
import SendSelectRecipient from 'src/send/SendSelectRecipient'
import SendEnterAddress from 'src/send/SendEnterAddress'
import SendConfirmAddress from 'src/send/SendConfirmAddress'
import SendSelectToken from 'src/send/SendSelectToken'
import ValidateRecipientAccount, {
  validateRecipientAccountScreenNavOptions,
} from 'src/send/ValidateRecipientAccount'
import ValidateRecipientIntro, {
  validateRecipientIntroScreenNavOptions,
} from 'src/send/ValidateRecipientIntro'
import variables from 'src/styles/variables'
import SwapEnterAmount from 'src/swap/SwapEnterAmount'
import SwapReview from 'src/swap/SwapReview'
import SwapFinish from 'src/swap/twoStep/SwapFinish'
import SwapScreen from 'src/swap/SwapScreen'
import TokenDetailsScreen from 'src/tokens/TokenDetails'
import TransactionDetailsScreen from 'src/transactions/feed/TransactionDetailsScreen'
import TransactionSuccessScreen from 'src/transactions/TransactionSuccessScreen'
import EarthquakeDonationAmountScreen from 'src/donation/earthquake/EarthquakeDonationAmountScreen'
import EarthquakeDonationIntroScreen from 'src/donation/earthquake/EarthquakeDonationIntroScreen'
import EarthquakeDonationReviewScreen from 'src/donation/earthquake/EarthquakeDonationReviewScreen'
import EarthquakeDonationSuccessScreen from 'src/donation/earthquake/EarthquakeDonationSuccessScreen'
import Logger from 'src/utils/Logger'
import { ExtractProps } from 'src/utils/typescript'
import VerificationCodeInputScreen from 'src/verify/VerificationCodeInputScreen'
import VerificationStartScreen from 'src/verify/VerificationStartScreen'
import WalletConnectSessionDetail from 'src/walletConnect/screens/SessionDetail'
import WalletConnectSessionsScreen from 'src/walletConnect/screens/Sessions'
import WalletConnectResult from 'src/walletConnect/screens/WalletConnectResult'
import RampReturnResult from 'src/fiatExchanges/RampReturnResult'
import WalletConnectRequest from 'src/walletConnect/screens/WalletConnectRequest'
import SelectRampProvider from 'src/fiatExchanges/SelectRampProvider'
import BridgeRampFlow from 'src/bridgeramp/BridgeRampFlow'
import DepositArrived from 'src/bridgeramp/DepositArrived'
import DepositKey from 'src/bridgeramp/DepositKey'
import DepositReceiveChoice from 'src/bridgeramp/DepositReceiveChoice'
import BridgeRampPayScreen from 'src/bridgeramp/pay/BridgeRampPayScreen'
import i18n from 'src/i18n'
import TuCOPRampOfframpFlow from 'src/tucopramp/TuCOPRampOfframpFlow'
import WithdrawAddBreBKey from 'src/fiatExchanges/WithdrawAddBreBKey'
import WithdrawBankAccount from 'src/fiatExchanges/WithdrawBankAccount'
import WithdrawDestination from 'src/fiatExchanges/WithdrawDestination'
import WithdrawEnterAmount from 'src/fiatExchanges/WithdrawEnterAmount'
import WithdrawMethod from 'src/fiatExchanges/WithdrawMethod'
import WithdrawRecipient from 'src/fiatExchanges/WithdrawRecipient'
import TuCOPRampOnrampFlow from 'src/tucopramp/TuCOPRampOnrampFlow'
import TuCOPRampOrderDetailScreen from 'src/tucopramp/TuCOPRampOrderDetailScreen'
import TuCOPRampOrdersScreen from 'src/tucopramp/TuCOPRampOrdersScreen'
import TuCOPRampUpdateCedulaScreen from 'src/tucopramp/TuCOPRampUpdateCedulaScreen'
import WebViewScreen from 'src/webview/WebViewScreen'

const TAG = 'Navigator'

const Stack = createNativeStackNavigator<StackParamList>()

// Retirar v5 steps share the header title.
const withdrawHeader = (): NativeStackNavigationOptions => ({
  ...headerWithBackButton,
  headerTitle: i18n.t('tokenDetails.actions.withdraw') ?? '',
})
// Retirar's service step keeps the Retirar title; a top-up says Recargar.
const bridgeRampFlowHeader = ({
  route,
}: {
  route: { params?: { direction?: string } }
}): NativeStackNavigationOptions => ({
  ...headerWithBackButton,
  headerTitle:
    (route.params?.direction === 'onramp'
      ? i18n.t('rampProviders.onramp.title')
      : i18n.t('tokenDetails.actions.withdraw')) ?? '',
})
// P2P TuCOP buy opens from Recargar, as its sale keeps the Retirar title.
const onrampHeader = (): NativeStackNavigationOptions => ({
  ...headerWithBackButton,
  headerTitle: i18n.t('rampProviders.onramp.title') ?? '',
})
const myMoneyHeader = (): NativeStackNavigationOptions => ({
  ...headerWithBackButton,
  headerTitle: i18n.t('myMoney.title') ?? '',
})
const payHeader = (): NativeStackNavigationOptions => ({
  ...headerWithBackButton,
  headerTitle: i18n.t('rampProviders.actions.pay') ?? '',
})
const ordersHeader = (): NativeStackNavigationOptions => ({
  ...headerWithBackButton,
  headerTitle: i18n.t('rampOrders.title') ?? '',
})
const ModalStack = createNativeStackNavigator<StackParamList>()
const RootStack = createBottomSheetNavigator<StackParamList>()

const commonScreens = (Navigator: typeof Stack) => {
  return (
    <>
      <Navigator.Screen name={Screens.ErrorScreen} component={ErrorScreen} options={noHeader} />
      <Navigator.Screen
        name={Screens.UpgradeScreen}
        component={UpgradeScreen}
        options={UpgradeScreen.navigationOptions}
      />
      <Navigator.Screen
        name={Screens.WebViewScreen}
        component={WebViewScreen}
        options={emptyHeader}
      />
      <Navigator.Screen
        name={Screens.SanctionedCountryErrorScreen}
        component={SanctionedCountryErrorScreen}
        options={SanctionedCountryErrorScreen.navigationOptions}
      />
      <Navigator.Screen
        name={Screens.QRNavigator}
        component={QRNavigator}
        options={QRNavigator.navigationOptions}
      />
      <Navigator.Screen
        name={Screens.ReceiveFromExchange}
        component={ReceiveFromExchange}
        options={ReceiveFromExchange.navigationOptions}
      />
      <Navigator.Screen
        name={Screens.ReceiveTokens}
        component={ReceiveTokens}
        options={ReceiveTokens.navigationOptions}
      />
    </>
  )
}

const verificationScreens = (Navigator: typeof Stack) => {
  return (
    <>
      <Navigator.Screen
        name={Screens.VerificationStartScreen}
        component={VerificationStartScreen}
        options={nuxNavigationOptions}
      />
      <Navigator.Screen
        name={Screens.VerificationCodeInputScreen}
        component={VerificationCodeInputScreen}
        options={nuxNavigationOptions}
      />
    </>
  )
}

const nuxScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen
      name={Screens.Welcome}
      component={Welcome}
      options={Welcome.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.ProtectWallet}
      component={ProtectWallet}
      options={ProtectWallet.navOptions}
    />
    <Navigator.Screen
      name={Screens.OnboardingRecoveryPhrase}
      component={OnboardingRecoveryPhrase}
      options={OnboardingRecoveryPhrase.navOptions}
    />
    <Navigator.Screen
      name={Screens.PincodeSet}
      component={PincodeSet}
      options={PincodeSet.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.ImportSelect}
      component={ImportSelect}
      options={ImportSelect.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.ImportWallet}
      component={ImportWallet}
      options={ImportWallet.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.ImportWalletProgress}
      component={ImportWalletProgress}
      options={ImportWalletProgress.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.WalletRestored}
      component={WalletRestored}
      options={WalletRestored.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.EnableBiometry}
      component={EnableBiometry}
      options={EnableBiometry.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.OnboardingSuccessScreen}
      component={OnboardingSuccessScreen}
      options={OnboardingSuccessScreen.navigationOptions}
    />
  </>
)

const sendScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen
      name={Screens.SendSelectRecipient}
      component={SendSelectRecipient}
      options={SendSelectRecipient.navigationOptions as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.SendEnterAddress}
      component={SendEnterAddress}
      options={SendEnterAddress.navigationOptions as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.SendConfirmAddress}
      component={SendConfirmAddress}
      options={SendConfirmAddress.navigationOptions as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.SendSelectToken}
      component={SendSelectToken}
      options={SendSelectToken.navigationOptions as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.SendConfirmation}
      component={SendConfirmation}
      options={sendConfirmationScreenNavOptions as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.SendStatus}
      component={SendStatus}
      options={SendStatus.navigationOptions as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.ValidateRecipientIntro}
      component={ValidateRecipientIntro}
      options={validateRecipientIntroScreenNavOptions}
    />
    <Navigator.Screen
      name={Screens.ValidateRecipientAccount}
      component={ValidateRecipientAccount}
      options={validateRecipientAccountScreenNavOptions}
    />
    <Navigator.Screen
      name={Screens.SendEnterAmount}
      component={SendEnterAmount}
      options={noHeader}
    />
  </>
)

const backupScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen
      name={Screens.BackupPhrase}
      component={BackupPhrase}
      options={navOptionsForBackupPhrase}
    />
    <Navigator.Screen
      name={Screens.BackupQuiz}
      component={BackupQuiz}
      options={navOptionsForQuiz}
    />
    <Navigator.Screen
      name={Screens.BackupComplete}
      component={BackupComplete}
      options={noHeaderGestureDisabled}
    />
    <Navigator.Screen
      name={Screens.StoreWipeRecoveryScreen}
      component={StoreWipeRecoveryScreen}
      options={StoreWipeRecoveryScreen.navOptions}
    />
    <Navigator.Screen
      name={Screens.AccountSetupFailureScreen}
      component={AccountSetupFailureScreen}
      options={AccountSetupFailureScreen.navOptions}
    />
    <Navigator.Screen
      name={Screens.BackupIntroduction}
      component={BackupIntroduction}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.AccountKeyEducation}
      component={AccountKeyEducation}
      options={AccountKeyEducation.navigationOptions as NativeStackNavigationOptions}
    />
  </>
)

const settingsScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen
      options={Profile.navigationOptions}
      name={Screens.Profile}
      component={Profile}
    />
    <Navigator.Screen options={noHeader} name={Screens.ProfileSubmenu} component={ProfileSubmenu} />
    <Navigator.Screen options={noHeader} name={Screens.LegalSubmenu} component={LegalSubmenu} />
    <Navigator.Screen
      options={noHeader}
      name={Screens.PreferencesSubmenu}
      component={PreferencesSubmenu}
    />
    <Navigator.Screen
      name={Screens.SecuritySubmenu}
      component={SecuritySubmenu}
      options={noHeader}
    />
    <Navigator.Screen
      name={Screens.WalletRemovalIntro}
      component={WalletRemovalIntro}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.WalletRemovalConfirm}
      component={WalletRemovalConfirm}
      options={WalletRemovalConfirm.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.Language}
      component={Language}
      options={Language.navigationOptions()}
    />
    <Navigator.Screen
      name={Screens.SelectLocalCurrency}
      component={SelectLocalCurrency}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.WalletConnectSessions}
      component={WalletConnectSessionsScreen}
      options={WalletConnectSessionsScreen.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.WalletConnectSessionDetail}
      component={WalletConnectSessionDetail}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.WalletConnectResult}
      component={WalletConnectResult}
      options={noHeaderGestureDisabled}
    />
    <Navigator.Screen
      name={Screens.RampReturnResult}
      component={RampReturnResult}
      options={noHeaderGestureDisabled}
    />
    <Navigator.Screen
      options={Licenses.navigationOptions}
      name={Screens.Licenses}
      component={Licenses}
    />
    <Navigator.Screen
      options={headerWithBackButton}
      name={Screens.SupportContact}
      component={SupportContact}
    />
    <Navigator.Screen
      name={Screens.WalletSecurityPrimer}
      options={headerWithBackButton}
      component={WalletSecurityPrimer}
    />
    <Navigator.Screen
      name={Screens.KeylessBackupIntro}
      options={KeylessBackupIntro.navigationOptions}
      component={KeylessBackupIntro}
    />
    <Navigator.Screen
      name={Screens.SignInWithEmail}
      options={noHeader}
      component={SignInWithEmail}
      initialParams={{
        keylessBackupFlow: KeylessBackupFlow.Setup,
        origin: KeylessBackupOrigin.Onboarding,
      }}
    />
    <Navigator.Screen
      name={Screens.KeylessBackupPhoneInput}
      options={noHeader}
      component={KeylessBackupPhoneInput}
    />
    <Navigator.Screen
      name={Screens.KeylessBackupPhoneCodeInput}
      options={noHeader}
      component={KeylessBackupPhoneCodeInput}
    />
    <Navigator.Screen
      name={Screens.KeylessBackupProgress}
      options={noHeader}
      component={KeylessBackupProgress}
    />
    <Navigator.Screen
      name={Screens.LinkPhoneNumber}
      options={{ headerStyle: {} }}
      component={LinkPhoneNumber}
    />
  </>
)

const generalScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen
      name={Screens.ChooseYourAdventure}
      component={ChooseYourAdventure}
      options={ChooseYourAdventure.navOptions}
    />
    <Navigator.Screen
      name={Screens.TransactionDetailsScreen}
      component={TransactionDetailsScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.TransactionSuccessScreen}
      component={TransactionSuccessScreen}
      options={TransactionSuccessScreen.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.EarthquakeDonationIntro}
      component={EarthquakeDonationIntroScreen}
      options={noHeader}
    />
    <Navigator.Screen
      name={Screens.EarthquakeDonationAmount}
      component={EarthquakeDonationAmountScreen}
      options={noHeader}
    />
    <Navigator.Screen
      name={Screens.EarthquakeDonationReview}
      component={EarthquakeDonationReviewScreen}
      options={noHeader}
    />
    <Navigator.Screen
      name={Screens.EarthquakeDonationSuccessScreen}
      component={EarthquakeDonationSuccessScreen}
      options={EarthquakeDonationSuccessScreen.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.SettingsMenu}
      component={SettingsMenu}
      options={SettingsMenu.navigationOptions as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.ReFiColombiaSubsidies}
      component={ReFiColombiaSubsidiesScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen name={Screens.Support} component={Support} options={noHeader} />
  </>
)

const earnScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen name={Screens.EarnHome} component={EarnHome} options={headerWithBackButton} />
    <Navigator.Screen name={Screens.MyMoney} component={TabWallet} options={myMoneyHeader} />
    <Navigator.Screen name={Screens.Alianzas} component={AlianzasScreen} options={noHeader} />
    <Navigator.Screen
      name={Screens.EarnConfirmationScreen}
      component={EarnConfirmationScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.MarranitoWithdrawReview}
      component={MarranitoWithdrawReviewScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.EarnEnterAmount}
      component={EarnEnterAmount}
      options={noHeader}
    />
    <Navigator.Screen
      name={Screens.EarnPoolInfoScreen}
      component={EarnPoolInfoScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.NeeruVaultDetail}
      component={NeeruVaultDetailScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.NeeruManagePosition}
      component={NeeruManagePositionScreen}
      options={noHeader}
    />
    <Navigator.Screen
      name={Screens.NeeruWithdrawReview}
      component={NeeruWithdrawReviewScreen}
      options={noHeader}
    />
    <Navigator.Screen
      name={Screens.NeeruWithdrawChoose}
      component={NeeruWithdrawChooseScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.EarnBeforeDeposit}
      component={EarnBeforeDepositScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.EarnWithdrawChoose}
      component={EarnWithdrawChooseScreen}
      options={headerWithBackButton}
    />
  </>
)

const swapScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen name={Screens.SwapScreenWithBack} component={SwapScreen} options={noHeader} />
    <Navigator.Screen
      name={Screens.SwapEnterAmount}
      component={SwapEnterAmount}
      options={noHeader}
    />
    <Navigator.Screen name={Screens.SwapReview} component={SwapReview} options={noHeader} />
    <Navigator.Screen name={Screens.SwapFinish} component={SwapFinish} options={noHeader} />
  </>
)

const nftScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen
      name={Screens.NftsInfoCarousel}
      component={NftsInfoCarousel}
      options={NftsInfoCarousel.navigationOptions as NativeStackNavigationOptions}
    />
  </>
)

const assetScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen
      name={Screens.TokenDetails}
      component={TokenDetailsScreen}
      options={TokenDetailsScreen.navigationOptions}
    />
  </>
)

const rampScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen
      name={Screens.SelectRampProvider}
      component={SelectRampProvider}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.BridgeRampFlow}
      component={BridgeRampFlow}
      options={bridgeRampFlowHeader}
    />
    <Navigator.Screen
      name={Screens.DepositReceiveChoice}
      component={DepositReceiveChoice}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.DepositKey}
      component={DepositKey}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.DepositArrived}
      component={DepositArrived}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.BridgeRampPay}
      component={BridgeRampPayScreen}
      options={payHeader}
    />
    <Navigator.Screen
      name={Screens.TuCOPRampOfframpFlow}
      component={TuCOPRampOfframpFlow}
      options={withdrawHeader}
    />
    <Navigator.Screen
      name={Screens.WithdrawEnterAmount}
      component={WithdrawEnterAmount}
      options={withdrawHeader}
    />
    <Navigator.Screen
      name={Screens.WithdrawDestination}
      component={WithdrawDestination}
      options={withdrawHeader}
    />
    <Navigator.Screen
      name={Screens.WithdrawAddBreBKey}
      component={WithdrawAddBreBKey}
      options={withdrawHeader}
    />
    <Navigator.Screen
      name={Screens.WithdrawBankAccount}
      component={WithdrawBankAccount}
      options={withdrawHeader}
    />
    <Navigator.Screen
      name={Screens.WithdrawMethod}
      component={WithdrawMethod}
      options={withdrawHeader}
    />
    <Navigator.Screen
      name={Screens.WithdrawRecipient}
      component={WithdrawRecipient}
      options={withdrawHeader}
    />
    <Navigator.Screen
      name={Screens.TuCOPRampOnrampFlow}
      component={TuCOPRampOnrampFlow}
      options={onrampHeader}
    />
    <Navigator.Screen
      name={Screens.TuCOPRampUpdateCedulaScreen}
      component={TuCOPRampUpdateCedulaScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.TuCOPRampOrdersScreen}
      component={TuCOPRampOrdersScreen}
      options={ordersHeader}
    />
    <Navigator.Screen
      name={Screens.TuCOPRampOrderDetailScreen}
      component={TuCOPRampOrderDetailScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.DirectOrderDetailScreen}
      component={DirectOrderDetailScreen}
      options={headerWithBackButton}
    />
    <Navigator.Screen
      name={Screens.RampLevelScreen}
      component={RampLevelScreen}
      options={headerWithBackButton}
    />
  </>
)

const goldScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen
      name={Screens.GoldInfoScreen}
      component={GoldInfoScreen}
      options={GoldInfoScreen.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.GoldHome}
      component={GoldHome}
      options={GoldHome.navigationOptions}
    />
    <Navigator.Screen name={Screens.GoldBuyPayWith} component={GoldBuyPayWith} options={noHeader} />
    <Navigator.Screen
      name={Screens.GoldSellReceive}
      component={GoldSellReceive}
      options={noHeader}
    />
    <Navigator.Screen
      name={Screens.GoldBuyEnterAmount}
      component={GoldBuyEnterAmount}
      options={GoldBuyEnterAmount.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.GoldBuyConfirmation}
      component={GoldBuyConfirmation}
      options={GoldBuyConfirmation.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.GoldSellEnterAmount}
      component={GoldSellEnterAmount}
      options={GoldSellEnterAmount.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.GoldSellConfirmation}
      component={GoldSellConfirmation}
      options={GoldSellConfirmation.navigationOptions}
    />
    <Navigator.Screen
      name={Screens.GoldPriceAlerts}
      component={GoldPriceAlerts}
      options={GoldPriceAlerts.navigationOptions}
    />
  </>
)

const mapStateToProps = (state: RootState) => {
  return {
    language: currentLanguageSelector(state),
    acceptedTerms: state.account.acceptedTerms,
    pincodeType: state.account.pincodeType,
    lastOnboardingStepScreen: state.account.lastOnboardingStepScreen as keyof StackParamList,
    onboardingCompleted: state.account.onboardingCompleted,
    choseToRestoreAccount: !!state.account.choseToRestoreAccount,
    walletAddress: walletAddressSelector(state),
  }
}

type InitialRouteName = ExtractProps<typeof Stack.Navigator>['initialRouteName']

function MainStackScreen() {
  const [initialRouteName, setInitialRoute] = React.useState<InitialRouteName>(undefined)

  React.useEffect(() => {
    const {
      language,
      acceptedTerms,
      pincodeType,
      onboardingCompleted,
      lastOnboardingStepScreen,
      choseToRestoreAccount,
      walletAddress,
    } = mapStateToProps(store.getState())

    const initialRoute: InitialRouteName = getInitialRoute({
      language,
      acceptedTerms,
      pincodeType,
      onboardingCompleted,
      lastOnboardingStepScreen,
      choseToRestoreAccount,
      walletAddress,
    })

    setInitialRoute(initialRoute)
    Logger.info(`${TAG}@MainStackScreen`, `Initial route: ${initialRoute}`)

    // Wait for next frame to avoid slight gap when hiding the splash
    requestAnimationFrame(() => SplashScreen.hide())
  }, [])

  if (!initialRouteName) {
    return <AppLoading />
  }

  return (
    <Stack.Navigator initialRouteName={initialRouteName} screenOptions={emptyHeader}>
      <Stack.Screen name={Screens.TabNavigator} component={TabNavigator} options={noHeader} />
      {commonScreens(Stack)}
      {sendScreens(Stack)}
      {nuxScreens(Stack)}
      {verificationScreens(Stack)}
      {backupScreens(Stack)}
      {settingsScreens(Stack)}
      {generalScreens(Stack)}
      {swapScreens(Stack)}
      {earnScreens(Stack)}
      {nftScreens(Stack)}
      {assetScreens(Stack)}
      {rampScreens(Stack)}
      {goldScreens(Stack)}
      <Stack.Screen
        name={Screens.MarranitoStaking}
        component={MarranitoStaking}
        options={headerWithBackButton}
      />
    </Stack.Navigator>
  )
}

const modalAnimatedScreens = (Navigator: typeof Stack) => (
  <>
    <Navigator.Screen
      name={Screens.PincodeEnter}
      component={PincodeEnter}
      options={PincodeEnter.navigationOptions as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.RegulatoryTerms}
      // @ts-expect-error class component instead of functional component
      component={RegulatoryTerms}
      options={RegulatoryTerms.navigationOptions as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.LanguageModal}
      component={Language}
      options={Language.navigationOptions() as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.SelectCountry}
      component={SelectCountry}
      options={SelectCountry.navigationOptions as NativeStackNavigationOptions}
    />
    <Navigator.Screen
      name={Screens.SendConfirmationModal}
      component={SendConfirmation}
      options={sendConfirmationScreenNavOptions as NativeStackNavigationOptions}
    />
  </>
)

const mainScreenNavOptions = () => ({
  headerShown: false,
})

function nativeBottomSheets(BottomSheet: typeof RootStack) {
  // Note: scrolling views inside bottom sheet screens should use the relevant
  // components from gorhom/react-native-bottom-sheet instead of directly from
  // react-native

  return (
    <>
      <BottomSheet.Screen name={Screens.WalletConnectRequest} component={WalletConnectRequest} />
    </>
  )
}

function ModalStackScreen() {
  return (
    <ModalStack.Navigator
      screenOptions={Platform.select({
        // iOS 13 modal presentation
        ios: {
          presentation: 'modal',
        },
      })}
    >
      <ModalStack.Screen
        name={Screens.Main}
        component={MainStackScreen}
        options={mainScreenNavOptions as NativeStackNavigationOptions}
      />
      {modalAnimatedScreens(ModalStack)}
    </ModalStack.Navigator>
  )
}

function RootStackScreen() {
  const renderBackdrop = React.useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop opacity={0.25} appearsOnIndex={0} disappearsOnIndex={-1} {...props} />
    ),
    []
  )

  return (
    <RootStack.Navigator
      screenOptions={{
        backdropComponent: renderBackdrop,
        enableDynamicSizing: true,
        // use max height (similar as 90% snap point) for screens. when bottom sheets
        // take up the whole screen, it is no longer obvious that they are a bottom
        // sheet / how to navigate away
        maxDynamicContentSize: variables.height * 0.9,
      }}
    >
      <RootStack.Screen name={Screens.MainModal} component={ModalStackScreen} />
      {nativeBottomSheets(RootStack)}
    </RootStack.Navigator>
  )
}

export default RootStackScreen
