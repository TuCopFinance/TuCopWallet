export enum StatsigDynamicConfigs {
  USERNAME_BLOCK_LIST = 'username_block_list',
  WALLET_NETWORK_TIMEOUT_SECONDS = 'wallet_network_timeout_seconds',
  DAPP_WEBVIEW_CONFIG = 'dapp_webview_config',
  SWAP_CONFIG = 'swap_config',
  CICO_TOKEN_INFO = 'cico_token_info',
  NFT_CELEBRATION_CONFIG = 'nft_celebration_config',
  EARN_STABLECOIN_CONFIG = 'earn_stablecoin_config',
  APP_CONFIG = 'app_config',
  EARN_CONFIG = 'earn_config',
  // Copy + destination address + preset amounts + social links for the
  // 2026-08-10 Colombia earthquake donation campaign. Server-side so we
  // can retarget cities, tune the match copy, rotate the Safe destination,
  // or extend the campaign without shipping a wallet release.
  EARTHQUAKE_DONATION_CONFIG = 'earthquake_donation_config',
  // Backend origin pair (primary + fallback) so an infrastructure move is a
  // config flip instead of an app release. Values are validated against a
  // compiled host allowlist in src/web3/backendHosts.ts before use.
  BACKEND_HOSTS = 'backend_hosts',
  // Per-operation dollar range of our TuCOP Ramp integrator tier (withdraw,
  // deposit, pay), so a tier change needs no store release.
  RAMP_USDC_LIMITS = 'ramp_usdc_limits',
}

// Separating into different enum from StatsigDynamicConfigs to allow for more strict typing
export enum StatsigMultiNetworkDynamicConfig {
  MULTI_CHAIN_FEATURES = 'multi_chain_features',
}

export enum StatsigFeatureGates {
  SHOW_POSITIONS = 'show_positions',
  SHOW_CLAIM_SHORTCUTS = 'show_claim_shortcuts',
  ALLOW_HOOKS_PREVIEW = 'allow_hooks_preview',
  APP_REVIEW = 'app_review',
  SHOW_IMPORT_TOKENS_FLOW = 'show_import_tokens_flow',
  CLEVERTAP_INBOX = 'clevertap_inbox',
  SHOW_SWAP_TOKEN_FILTERS = 'show_swap_token_filters',
  SHUFFLE_SWAP_TOKENS_ORDER = 'shuffle_swap_tokens_order',
  SHOW_NFT_CELEBRATION = 'show_nft_celebration',
  SHOW_NFT_REWARD = 'show_nft_reward',
  SHOW_POINTS = 'show_points',
  SUBSIDIZE_STABLECOIN_EARN_GAS_FEES = 'subsidize_stablecoin_earn_gas_fees',
  ALLOW_CROSS_CHAIN_SWAPS = 'allow_cross_chain_swaps',
  SHOW_ONBOARDING_PHONE_VERIFICATION = 'show_onboarding_phone_verification',
  SHOW_SWAP_AND_DEPOSIT = 'show_swap_and_deposit',
  SHOW_UK_COMPLIANT_VARIANT = 'show_uk_compliant_variant',
  SHOW_NEERU_VAULTS = 'show_neeru_vaults',
  WRI_PREFLIGHT_SWAP_SIMULATION = 'wri_preflight_swap_simulation',
  WRI_DOLLARS_SPEND_7702_V1 = 'wri_dollars_spend_7702_v1',
  // Cambiar may activate the wallet (EIP-7702, via the relay) inside the
  // person's one confirmation, so a two-contract route runs as one batch.
  // Off stops only new activations.
  SWAP_ONE_STEP_ACTIVATION = 'swap_one_step_activation',
  // Flip the transaction feed source from Valora's getWalletTransactions to
  // TuCop's own indexer (which classifies EIP-7702 atomic batches that Valora
  // ignores). Coordinated with backend's INDEXER_ENABLED=true; do not roll
  // out the wallet flag until the backend indexer is live AND has caught up
  // to the latest block. See tasks/plans/wri-tx-feed-tucop.md.
  WRI_TX_FEED_TUCOP_V1 = 'wri_tx_feed_tucop_v1',
  // Pre-approve the CIP-64 fee adapters for USDC/USDT (one-time MAX_UINT256
  // grants) so users without CELO or Mento stables can still pay gas with
  // their dollar balances. Decoupled from the feed flag — bootstrap is a
  // wallet-only action with no feed dependency.
  WRI_COPM_FEE_BOOTSTRAP_V1 = 'wri_copm_fee_bootstrap_v1',
  // Kill-switch for the 2026-08-10 Colombia earthquake donation feature.
  // When ON, the wallet shows the donation popup once per app-open session
  // AND renders a permanent card in the TabHome entrypoint list. When OFF
  // (default), neither surface renders — safe to keep this always ready
  // to enable/disable server-side without a release.
  SHOW_EARTHQUAKE_DONATION_2026_08 = 'show_earthquake_donation_2026_08',
  // Runtime switch for the token catalog + price source. When ON, the wallet
  // reads /api/tokens/info from the TuCop backend (multi-source stack: DIA
  // -> CoinGecko -> Mento oracle -> hardcoded 1.0). When OFF (default), the
  // wallet keeps hitting the legacy Valora cloud function inherited from the
  // fork (api.mainnet.valora.xyz/getTokensInfoWithPrices) which has been
  // returning priceUsd: null for all Celo stablecoins as of 2026-08-14.
  // Kept as a gate + default OFF so backend can validate the new endpoint
  // in prod with individual overrides / ramp % before flipping to 100%.
  USE_TUCOP_BACKEND_TOKENS_INFO = 'use_tucop_backend_tokens_info',
  // PostHog product analytics rollout switch. When ON, AppAnalytics.init
  // initializes the PostHog RN SDK and every existing track() / identify()
  // / page() callsite fans out to PostHog. When OFF (default), the SDK
  // stays uninitialized so events short-circuit before hitting any network.
  // Server-side ramp so we can go 5% -> 25% -> 100% without a release.
  POSTHOG_TRACKING_ENABLED = 'posthog_tracking_enabled',
  // PostHog session replay + mobile heatmap rollout. Independent of
  // POSTHOG_TRACKING_ENABLED so we can run product analytics broadly
  // without replay (data-heavy, privacy-sensitive) or vice versa. When ON,
  // the SDK initializes with sessionReplayConfig.maskAllTextInputs +
  // maskAllImages + maskAllSandboxedViews (defensive defaults) and screens
  // known to render financial data (balances, addresses, mnemonics) opt in
  // to per-view masking via <PostHogMaskView>. Heatmaps on the PostHog
  // dashboard are aggregated from replay tap events — enabling replay
  // also unlocks the heatmap surface. Default OFF; ramp per-cohort once
  // the masking pass covers every surface.
  POSTHOG_SESSION_REPLAY_ENABLED = 'posthog_session_replay_enabled',
  // Surfaces the TuCOPRamp off-ramp entry (COPm -> COP via Bre-B) in the
  // SelectRampProvider screen. Default OFF; ramps once the Phase 5
  // real-deposit smoke passes against the prod proxy.
  SHOW_TUCOPRAMP_OFFRAMP = 'show_tucopramp_offramp',
  // Surfaces the TuCOPRamp on-ramp entry (COP via Bre-B -> COPm) in the
  // on-ramp entry point. Default OFF; independent of the off-ramp flag so
  // we can ramp scopes separately.
  SHOW_TUCOPRAMP_ONRAMP = 'show_tucopramp_onramp',
  // Offers payout to a Bre-B key in the TuCOP Ramp P2P off-ramp, next to the
  // bank account. Default OFF: TuCOP Ramp has that payout method paused
  // (its service p2p_offramp_bre_b_key), so the wallet only offers a bank
  // account. Turn it on when the service is back, without a release.
  SHOW_TUCOPRAMP_OFFRAMP_BREB_KEY = 'show_tucopramp_offramp_breb_key',
  // Surfaces the TuCOP Ramp (Bridge) card (COPm -> USDC on Mento -> COP via Bridge
  // to the user's own Bre-B key) next to TuCOP Ramp in SelectRampProvider.
  // Default OFF until TuCOPRamp ships /v1/withdraw for the wallet consumer.
  SHOW_BRIDGERAMP_OFFRAMP = 'show_bridgeramp_offramp',
  // Surfaces the TuCOP Ramp (Bridge) card for deposits (COP via Bre-B -> USDC on
  // Celo -> COPm on Mento). Default OFF until TuCOPRamp ships /v1/deposit.
  SHOW_BRIDGERAMP_ONRAMP = 'show_bridgeramp_onramp',
  // TuCOP Ramp in dollars: withdraw USDC to the user's Bre-B key, or receive
  // USDC from a Bre-B deposit, with no Mento conversion. Default OFF.
  SHOW_USDCRAMP_OFFRAMP = 'show_usdcramp_offramp',
  SHOW_USDCRAMP_ONRAMP = 'show_usdcramp_onramp',
  // TuCOP pays the network fee for an empty wallet (redesign v5 screens).
  // Default OFF: stays off until the backend gas relay for these flows is
  // reviewed. Off shows the existing not-enough-for-fee blocker.
  SPONSORED_NETWORK_FEE = 'sponsored_network_fee',
  // Paying another person's Bre-B key (Pagar). Follows SHOW_USDCRAMP_OFFRAMP while Statsig
  // has no value for it.
  SHOW_BREB_PAYMENTS = 'show_breb_payments',
  // Off switches, ON by default (see serviceGates.ts). Off stops new operations only: what
  // the user already has stays visible and can always be taken out.
  SHOW_SWAP = 'show_swap',
  // Buying gold. Selling stays.
  SHOW_GOLD = 'show_gold',
  // Investing in dollar funds. SHOW_NEERU_VAULTS covers the Pesos terms.
  SHOW_DOLLAR_FUNDS = 'show_dollar_funds',
  SHOW_SUBSIDY = 'show_subsidy',
  // Connecting new apps. Apps already connected keep working.
  SHOW_WALLET_CONNECT = 'show_wallet_connect',
}

export enum StatsigExperiments {
  ONBOARDING_TERMS_AND_CONDITIONS = 'onboarding_terms_and_conditions',
  // Onboarding: prompt phone verification upfront (control) vs deferred
  // until first-send (variant). Hypothesis: deferring lifts D1 retention.
  // Wire needed in the onboarding flow when we run this — parameter name
  // is `promptTiming` with values 'upfront' | 'deferred_until_send'.
  ONBOARDING_PHONE_VERIFY_TIMING = 'onboarding_phone_verify_timing',
  // Gold confirm screen layout: compact (control, only "Recibes" card +
  // details) vs verbose (variant, from-to cards + arrow + details).
  // Parameter name is `layout` with values 'compact' | 'verbose'.
  GOLD_CONFIRM_LAYOUT = 'gold_confirm_layout',
  // Swap confirm CTA copy: neutral "Confirmar" (control) vs action
  // "Cambiar ahora" (variant). Parameter name is `cta` with values
  // 'confirmar' | 'cambiar_ahora'. Wired in SwapScreen submit button.
  SWAP_CONFIRM_CTA_COPY = 'swap_confirm_cta_copy',
}

export type StatsigParameter =
  | string
  | number
  | boolean
  | StatsigParameter[]
  | { [key: string]: StatsigParameter }
