# Design System

The only design source for TuCop Wallet screens. If a screen and this file disagree, the screen changes.
Every piece below is a real component in `src/`. Do not create a new component for a job listed here.
Measured in points at 402, 360 and 320 wide. Basis: redesign B (approved December 2026).

Sources, in order of weight: product decisions, then research on other wallets, then team judgement (marked "(team)").

## 0. Words and numbers

- Currencies are always named "Pesos", "Dólares" and "Oro". No tickers (COPm, USDC, USDT, XAUt0) and no "dinero digital" in screens.
- Service names: "P2P TuCOP" and "Rampa Externa". Never name an outside provider in a screen.
- Amounts: `COP$948.500` (Pesos, no decimals) and `US$85,20` (Dólares, 2 decimals), Colombian separators whatever the phone language. Never a bare `$`. Signed or sent amounts are never rounded.
- One word per idea, the whole app (team):
  - "Comisión de red" for the network fee. Not "Tarifa de red", "Tarifa" or "Fee".
  - "Comisión" for any other charge. Not "Tarifa".
  - "No disponible por ahora" for a service that cannot be used right now.
- No times, schedules, limits or fees written as fixed text: they come from the live service or are not shown.
- Wallet addresses: complete, on one line, with `FullAddress`. Never cut in the middle or split in chunks (`AccountNumber` chunking is only for bank account numbers).
- Phone numbers are not shown anywhere.

## 1. Type and weight (`typeScale`, `src/styles/fonts.tsx`)

| Use                                                      | Style                                  | Size    |
| -------------------------------------------------------- | -------------------------------------- | ------- |
| Tab screen title (only when the tab has no header title) | `titleLarge`                           | 32      |
| Step question ("¿Cuánto quieres retirar?")               | `titleMedium`                          | 24      |
| State title inside `StateCard`                           | as the component sets                  | -       |
| Row title                                                | `labelMedium`                          | 16      |
| Body                                                     | `bodyMedium` / `bodySmall`             | 16 / 14 |
| Secondary line: help, time, fee, limit, note             | `bodyXSmall`, `Colors.gray4`           | 12      |
| Text link                                                | `labelSemiBoldSmall`, `Colors.primary` | 14      |
| Tab bar label                                            | `labelSemiBoldXSmall`                  | 12      |

- Nothing under 12 pt, except a full address that needs it to fit on one line.
- One main thing per screen (the amount, the choice or the status). It is the only text above 16 pt besides the header.
- Colors only from `src/styles/colors`. `gray4` for secondary text (`gray3` never on `gray1`). Error text `errorDark`.

## 2. Spacing (`Spacing`, `src/styles/styles.ts`; `Layout`, `src/styles/layout.ts`)

- One side margin: 16 (`Layout.screenMargin`). Never 24 or 30 at the screen edge.
- Content inside a card: 16 from the card edge (32 from the screen). With a 1-1.5 border, subtract it (tile: 14.5).
- 8 between cards that belong together (`Layout.cardGap`), 24 between sections (`Layout.sectionGap`).
- Right-aligned things (amounts, "Ver todos", chevrons, header buttons) end on the same edge as their block: 16 or 32.
- Exception: movement rows on Inicio and the Pesos/Dólares detail have the icon at 16 and the title at 72, with no card. In Movimientos they stay inside their card.

## 3. Headers

- `CustomHeader` on every screen with back: chevron at x=17, title centered exactly, `headerTitle` in primary blue, one line, no subtitle.
- Inicio: TuCOP logo at 16, scan + settings ending at 16.
- Cambiar, Invertir, Movimientos: the same centered title as inner screens. No back, no logo.
- Screens that close (sheets, Recibir): X where the chevron would be.
- Steps: `StepProgress` (bar + "Paso X de Y") under the header, 16 margins, in every multi-step flow. `RampStepBadge` draws it in ramp flows. `StepLabel` no longer exists.

## 4. Buttons

- Main action: `Button` (`BtnTypes.PRIMARY`, `BtnSizes.FULL`) inside `StickyCtaBottom`, fixed at the bottom, always visible. One per screen.
- Second action: `BtnTypes.SECONDARY` below the main one (8 apart), or a `TextButton`. Never above the main one.
- At most two actions for one problem: the one that works (main) and one way out (secondary or text link). A third action goes away or becomes a text link (team, from research).
- Text links: `TextButton` or link text, primary blue, not underlined except inside a paragraph.
- Destructive: `BtnTypes.DANGER`, only with a `ConfirmationSheet` or `Dialog` before it.

## 5. Option cards and rows

- `ChooserRow` (`src/fiatExchanges/ChooserRow.tsx`): the screen asks "which way?" and each card leads to a different flow (Recargar, Retirar method and recipient, Enviar step 1, Importar billetera, Retirar de Invertir). Card with border 1, radius 12, icon in a 40x40 light square, chevron, 12 between cards.
  - Subtitle: what it costs and how long it takes, nothing else ("Gratis, en minutos"), `bodyXSmall` gray4. What the service is goes behind the screen's question link (section 8).
- `OptionRow` (`src/components/OptionRow.tsx`): lists of things of the same kind (saved keys, Alianzas programs, settings, details). `plain` with no border, `card` for the Alianzas row.
- Currency rows (`ExchangeTokenRow`, `TokenBalanceItem`): only for picking which currency to pay or send with.
- Do not use `src/earn/components/OptionRow` (duplicate name). Do not use `SelectRecipientButton` for choosing a path.
- Feed rows: `FeedItem` family, avatar 40.

## 6. Notices and states

| Case                                                         | Component                                  | Notes                                                          |
| ------------------------------------------------------------ | ------------------------------------------ | -------------------------------------------------------------- |
| The whole screen is one state (success, failure, waiting)    | `StateCard` + `StickyCtaBottom`            | `compact` under 740 pt tall or when the card shares the screen |
| A list or tab with nothing in it yet                         | `EmptyState`                               | see the Empty line below                                       |
| A problem or warning inside a flow, the screen keeps working | `InLineNotification`                       | `NotificationVariant` by severity; one CTA at most             |
| Short confirmation after an action                           | `Toast` / `showToast`                      | never for errors that need a decision                          |
| Must confirm something that cannot be undone                 | `ConfirmationSheet` or `Dialog`            |                                                                |
| Loading a known layout                                       | `SkeletonPlaceholder` with the final shape | no full-screen spinner                                         |
| Offline                                                      | `OfflineState` / `OfflineBar`              |                                                                |

- Every error says what happened, what to do, and offers one button. Never "Algo salió mal" alone. If the money did not move, say "Tu plata no se movió."
- Empty: inside the same block, one sentence and one action (Inicio with no balance: a white "Recargar").
- Empty list or tab (Cambiar, Movimientos and its filters, Invertir, Mis órdenes, Alianzas): `EmptyState` (`src/components/EmptyState.tsx`). The section's own icon in primary blue (tab icon, about 32), a title in `labelSemiBoldMedium` black, at most one line in `bodySmall` gray4, centered, no card, no border, no colored circle. A button only when there is something to do (Cambiar with no balance: "Recargar" in `StickyCtaBottom`); a link to another list (Mis órdenes, "Ver todos") goes as a `TextButton` child. Never the info icon (it means "more information") and never the celebration image.
- When `EmptyState` may show: only after every source of the list answered and the real amounts are zero (a value of 0 in Pesos can mean no rate yet). While loading, show only the spinner (`BalancesLoading` for balances); if a source failed, say it is an error (with retry) and never "no tienes". With a filter on and other items in the list, say there are none of that type. The block sits at the top of the content (32 above it), never centered in the screen; buttons, if any, stay at the bottom in `StickyCtaBottom`. A list that failed to load uses the same layout with the error icon (`src/icons/status/Error`, `errorDark`) and keeps its retry when it has one.

## 7. Amounts and keypad

- Amount step: `TokenEnterAmount` for the value and `AmountKeypad` (built on `NumberKeypad`) for input. Always the in-app flat keypad, never the system keyboard. No decimal key for Pesos.
- Under `SMALL_SCREEN_HEIGHT` (740) the keypad uses `compact` and the 25/50/75/Máx row is hidden.
- Main balance: 34 (28 under 360 wide). Balance in a tile: 17, shrinks to fit, never cut.
- Tiles: `MoneyTile` / `MoneyTileGrid`; main block: `BalanceBlock`.

## 8. Secondary information (more info, one tap away)

Rule: the screen shows its one main thing. Anything that explains, details or lists goes one tap away, using one of three existing patterns. The same case always uses the same pattern.

**Never hidden** (stay visible, small, right above the main button, before confirming): the total cost, the loss percentage, what arrives, a wait of hours or days, and anything that cannot be undone. Use up to three `LineItemRow`s, label left and value right, no sentences ("Comisión de red / COP$1.200", "Llega / Hasta 24 horas").

Every review with a currency change shows three rows, Pagas (Retiras on Retirar) / Recibes aprox. / Pérdida, and an `ExpandableRow` "Ver detalle" with the rest (Precio del dólar or del oro, Comisión de red, Rampa Externa costs) (user, 2026-12-27: "Solo muestra pagas recibes y como un % de perdida"). The loss is a percent only: no money line for it on a review (user, 2026-12-27: "Qué es eso de perdida en plata? Eso no"). "Ver detalle" is left out when it would open empty. Pérdida is the percentage of the same cost that decides the 5% / 15% limits, 1 decimal rounded up, the way the limits read it: "1,2%" ("9%" when the decimal is 0), or "Al menos 1,2%" when only a lower bound is known. When nothing can be measured the row is left out and "Ver detalle" says "Pérdida: No se pudo medir" first, never 0 or a dash. Pagas is everything that leaves the wallet, the network fee included when it comes from the same token. Never "deslizamiento", "impacto" or "slippage" on screen. Shared pieces: `src/swap/ReviewDetails.tsx` (`lossRowLabel`, `ReviewDetails`, `DetailLine`). Screens that must also show who gets the money or where it lands (Retirar "Llega a", Pagar "Para", "Llega") keep those rows visible: they cannot be undone.

From 5% to 15% the review adds a short `InLineNotification` warning under the title ("Pierdes X% en este cambio") and, in the fixed footer above the main button, a checkbox "Quiero seguir aunque pierda X%" (`LossCheck` in `src/swap/LossAcceptance.tsx`). Tapping it opens a `BottomSheet` titled "Vas a perder X%" with "Acepto la pérdida" / "Volver"; only "Acepto" ticks it, one tap unticks it. The amount step says "Con este monto pierdes X%." and keeps the "Prueba con hasta COP$Z" link (an amount to try, not a loss). Every loss text shows the percent only, never money (user, 2026-12-28: "solo %"), with the review row's figure (`lossPercentText`: 1 decimal, comma, no trailing ",0"). Tiers: money-rules.md, "Loss on a swap's price".

### 8.1 Question link: explains the screen or the choice

- When: the person may ask "which one should I pick?" or "how does this work?" about the whole screen.
- Look: `Help` icon 16 primary + link text, `labelSemiBoldSmall` primary, under the options. Text is a question: "¿Cuál me conviene?", "¿Cómo funciona?".
- Opens: a `BottomSheet` with title, short content and at most one `TextButton` (model: `RampWhichOneSheet`).
- One per screen. Never a sheet inside a sheet.
- Current uses: Recargar (`OnrampChooser`), Retirar method (`WithdrawMethod`).

### 8.2 Info icon: explains one row or term

- When: one label needs a definition (Comisión de red, Tasa, Mínimo que recibes, Desliz).
- Look: `LineItemRow` with `titleIcon` = `InfoIcon` 16 `Colors.gray4`, wrapped in `Touchable` with hitSlop 12 and an accessibility label (model: `GoldBuyConfirmation`, `GoldSellConfirmation`).
- Opens: `InfoBottomSheet` (title + one paragraph + close). Use a custom `BottomSheet` only when the content has more than one part (model: `FeeInfoBottomSheet`).
- Not for warnings: a warning is an `InLineNotification`.
- Replace: the local `LabelWithInfo` inside `swap/SwapTransactionDetails.tsx` and the `gray3` icon of `components/LabelWithInfo.tsx` move to this pattern.

### 8.3 Expand: shows the parts of a value already on screen

- When: a total is shown and the parts are only for those who want them (fee breakdown, legs of a swap, a long reference).
- Look: `Expandable` (chevron, same row grows in place). Collapsed by default.
- Not for: explanations (8.1/8.2) or anything from the "never hidden" list.
- Current uses: `UserSection` (movement detail), `MultiSwapLegList`, "Ver detalle" on every review with a currency change (`ReviewDetails`: dollar or gold price, Comisión de red with its info icon, Rampa Externa costs).
- Row that opens in place: `ExpandableRow` (title + short lines, optional extra content such as links). Touchable 48 high, `labelMedium` black title, `gray4` chevron next to it (points up when open), body `bodySmall` `gray4` with gap 8 and 16 below, 1px `gray2` line under the row. Starts closed; `accessibilityRole` button with `accessibilityState.expanded`. Use it for the conditions of a product (Invertir detail: Penalidad, Renovación, Sobre el proveedor, Condiciones), at most two lines per row.

### 8.4 Where other secondary information goes

| Information                        | Where                                                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Time a service takes               | `ChooserRow` subtitle (short) and the review step                                                                                       |
| Fee                                | review step: inside Pagas when it comes from the same token, its line under "Ver detalle" (8.3)                                         |
| Limits                             | not shown until the amount breaks one; then one `bodyXSmall` line under the amount with the live value. Full list in Ajustes > Tu nivel |
| How a service works, what it is    | 8.1 sheet                                                                                                                               |
| Reference, dates, account, address | the detail screen ("Ver detalle"), not the status screen                                                                                |
| After confirming                   | status large (`StateCard`), expected time one line below, "Ver detalle" for the rest                                                    |

## 9. Unavailable services

- The option stays in its place, disabled (`ChooserRow` `disabledPill`/`disabledReason`), with one short reason. The pill says "No disponible"; the reason line says why or what to do, never the same words again.
- The usable option goes first. If another way works, it is the main button.
- Say it when the person chooses, not at the last step, whenever it is already known.
- Pesos quote fails with Rampa Externa: "No disponible con Pesos por ahora." plus only what is switched on: "Si tienes Dólares, puedes intentarlo con ellos." / "También puedes usar P2P TuCOP." (helper `pesosUnavailableText`).
- A service switched off: its entry points disappear or show "No disponible por ahora"; nothing promises it in other texts (tiles, subtitles).
- Never mention banking hours or a schedule, and never refuse because a market is closed: the live quote decides. Rampa Externa has no schedule. The only time allowed is a market reopening time that the backend sends from a verified source, shown as a hint, never as a rule.

## 10. Short screens

- No scroll at 402x874 for the main decision. At 320x568 the content may scroll but the main button stays fixed.
- One question per step.
- Email step: never optional. Email keyboard, no auto-capitals, `keepEndInView`, the field grows to 2 lines instead of cutting the address. Filled (the service already has it): "¿Te avisamos a este correo?" + "Si cambió, escríbelo de nuevo.", Continuar on. Empty: "¿A qué correo te avisamos?" + placeholder "tucorreo@ejemplo.com" + one helper line, Continuar off until valid. Wrong format, after leaving the field: "Revisa tu correo, le falta algo." in error color under the field.
- Code sent by email (Rampa Externa sign-up, step 4 of 4): title "Revisa tu correo", body with the email in bold, `CodeInput` (6 digits, numbers only, checks itself on the sixth digit, no button). Under it: the error line, "Creando tu cuenta..." while the account is created, `TextButton` "Cambiar correo" (back to the email step, typed data kept), `ResendButtonWithDelay` with 60 s ("Reenviar en N s", then "Reenviar código"), and a gray `bodyXSmall` line "Si no lo ves, revisa en correo no deseado.". No text about how long the code lasts or how many tries are left. A wrong code clears the boxes. Too many tries turns the boxes and resend off until the wait ends. A refused email goes back to the email step with the error under the field. Once the code is right and the account was not created (PIN cancelled, server failure), the boxes and resend turn off, a `bodySmall` `successDark` line says "Tu correo quedó confirmado." and the footer shows "Crear cuenta" (no new code). The screen uses `keepEndInView`.

## 11. Switch

- Only `src/components/Switch`, native size, margins only. Row label toggles it too.

## 12. State screens: `<StateCard>` + `<StickyCtaBottom>`

Any screen whose primary purpose is to communicate a single state - success, error, warning, loading - and (optionally) offer one or two follow-up actions, must be built with `<StateCard>` and `<StickyCtaBottom>` instead of inline JSX.

### When to use

- Transaction success / failure screens (send, swap, earn deposit/withdraw, gold buy/sell, subsidy claim)
- Onboarding completion or failure (backup complete, account setup failed)
- Fiat flow outcomes (cash-in success, KYC denied/expired)
- Error states inside data-dependent screens (NFTs failed to load, etc.)
- Eligibility / status reveals (subsidy eligible, already claimed)

### When NOT to use

- Mid-flow inline alerts -> use `<InLineNotification>`
- Bottom-anchored transient warnings -> use `<SmartTopAlert>` or `<Toast>` if it exists
- Bottom sheet content -> compose with the existing BottomSheet primitives, not StateCard

### API

```tsx
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'

<SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom']}>
  <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
    <StateCard
      variant="success"  // 'success' | 'error' | 'warning' | 'info' | 'loading'
      title="You're all set"
      subtitle="Your backup was saved securely."
      testID="MyScreen/StateCard"
      // icon={<Custom />}  // escape hatch, see below
    >
      {/* optional children rendered below subtitle, inside the card */}
    </StateCard>
  </ScrollView>
  <StickyCtaBottom>
    <Button text="Continue" onPress={...} size={BtnSizes.FULL} />
    {/* optional secondary button below primary, separated by 8px margin */}
  </StickyCtaBottom>
</SafeAreaView>
```

### Variants

| variant   | default icon                             | use for                                                 |
| --------- | ---------------------------------------- | ------------------------------------------------------- |
| `success` | `<Celebration>`                          | Action succeeded, eligibility confirmed, claim received |
| `error`   | `<ErrorIcon>` (`src/icons/status/Error`) | Action failed, data unavailable, terminal denial        |
| `warning` | `<Warning>`                              | Recoverable failure, expired session, soft block        |
| `info`    | `<InfoIcon>`                             | Informational state with no urgency                     |
| `loading` | `<ActivityIndicator>`                    | Async wait state                                        |

The default icon ships with a colored circular background (120x120) sized to the variant's semantic color (`successLight`, `errorLight`, `warningLight`, `infoLight`, `gray1`).

### Icon escape hatch

Pass `icon` only when the screen needs brand or feature-specific imagery that the default does not cover:

- A `<Checkmark>` on backup-complete (more recognizable than generic Celebration for that specific success).
- A brand image like `fiatExchange` on cash-in success.
- A custom spinner like `<RedLoadingSpinnerToInfo>` on NFT load failure.

The icon you pass replaces the default but keeps the circular background and sizing. Match the variant's color palette so the icon does not look out of place against its bg color.

### Layout rules

- Always wrap the screen in `<SafeAreaView edges={['top', 'bottom']}>` so the bottom sticky CTA respects the gesture bar.
- The `<StateCard>` lives inside a `<ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>` so it stays centered on tall devices and scrolls on short ones.
- CTAs live in `<StickyCtaBottom>` (single component handles top divider + padding + bg).
- Multiple buttons stack vertically inside `<StickyCtaBottom>`: primary first (`type={BtnTypes.PRIMARY}`), secondary below with `style={{ marginTop: Spacing.Smallest8 }}` and `type={BtnTypes.SECONDARY}`.
- Both buttons use `size={BtnSizes.FULL}` so they span the full width.

### Tests

Migrating an existing screen to StateCard usually means snapshot regeneration. Steps:

1. Delete the old snapshot file from `__snapshots__/`.
2. Run `yarn test --testPathPattern=<MyScreen>` to regenerate.
3. Visually diff the new snapshot (the structure should be saner, not weirder).
4. Preserve all `testID` values used by behavioral tests (button presses, conditional render checks). The `testID` prop on `<StateCard>` exposes a single testID on the card root; per-element testIDs (subtitle, icon) are not exposed and tests should not rely on them.

## 13. Small screens

One shared rule, applied in src/styles (type scale, Layout, Spacing), so screens inherit it. At normal sizes nothing changes.

### 13.1 When a screen is compact

`isCompactScreen = window.width < 360 || window.height < 740` (in points).

- Computed once at start, in src/styles (src/styles/screenSize.ts: `isCompactScreen`, `compact(normal, small)`).
- SMALL_SCREEN_HEIGHT (740) moves there; NumberKeypad re-exports it so nothing breaks.
- Compact: iPhone SE 2/3 (375x667), 360x640 Android, 320x568.
- Not compact: 360x780 and up, iPhone mini (375x812), 390-430 wide phones.

### 13.2 Type scale (compact values; everything else unchanged)

| key                                          | normal | compact |
| -------------------------------------------- | ------ | ------- |
| titleLarge (big amounts)                     | 32/36  | 28/32   |
| titleMedium                                  | 24/32  | 22/28   |
| titleSmall                                   | 20/28  | 18/24   |
| labelLarge, labelSemiBoldLarge, bodyLarge    | 18/28  | 16/24   |
| labelMedium, labelSemiBoldMedium, bodyMedium | 16/24  | 15/22   |
| 14, 12, 10 sizes and titleXSmall             | same   | same    |

Readable minimum: body text never goes below 14. 12 stays for secondary lines only, and 10 only where it is used today (tab labels, tiny tags).

### 13.3 Spacing

| token              | normal | compact |
| ------------------ | ------ | ------- |
| Layout.cardPadding | 16     | 12      |
| Layout.tilePadding | 14.5   | 12      |
| Layout.sectionGap  | 24     | 16      |
| Spacing.Thick24    | 24     | 20      |
| Spacing.Large32    | 32     | 24      |
| Spacing.XLarge48   | 48     | 32      |

These do not change: Layout.screenMargin 16 (one margin across the app), cardGap 8, Tiny4/Smallest8/Small12/Regular16, and radii.

### 13.4 What never shrinks

- Button height 48 and touch targets of at least 44x44.
- Icons in action buttons and tabs.
- The amount being confirmed, the network fee, and the final button. These are the last things to give up space.
- Two `Button`s side by side: put `flex: 1` on a wrapping `View` per button, never on the Button's `style` prop. That prop styles the inner wrapper; the outer shadow wrapper keeps full width, so the first button takes the whole row and the second is pushed off screen (Recibir on iPhone SE, `src/qrcode/QRCode.tsx`).

### 13.5 Review screens on compact phones (extends the PR 484 rule)

- The secondary button (Cancelar) becomes a centred text link.
- The main figure (what you receive or what you invest) and the "Comisión de red" row must be visible above the fixed footer, without scrolling, at the phone's default text size.
- If they don't fit, the receive row moves into the footer (existing pattern: tucopramp-offramp-footer-receive, bridgeramppay-footer-receive), and the fee goes on one small line in the footer.

### 13.6 The phone's large-text setting

- Leave it on. Compact values multiply with the user's font scale.
- Caps (maxFontSizeMultiplier, from src/styles/screenSize.ts): every Text defaults to 1.5 (`capBodyFontScale()` at app start). Short labels in fixed-width places use `TITLE_MAX_FONT_SCALE` (1.3): Inicio action labels and big balance (BalanceBlock), tab labels, segmented control, the screen title in the header (CustomHeader). Button text already stays at 1. A big title or amount in a fixed-width place takes `TITLE_MAX_FONT_SCALE` explicitly. This stops "Recar..." on Inicio at 1.3x.
- Text inside a fixed-height box that clips (the header row) uses the font's own line height, not the type scale's: a fixed line height can cut the tail of g, j, p, q, y.
- A full-width overlay (Toast) puts its side margin as padding on the positioned container, never as margin on a 100%-wide child, which runs past the right edge.
- Rows wrap, they don't cut. A label/value row puts the value under the label when both don't fit on one line. Never use numberOfLines on money, dates or penalty text.
- Words never split. A settings row (`SettingsItemTextValue`) with a pill or value puts them under the title whenever the phone's text is larger than default.
- A form field being typed in stays above the keyboard: put the form in `KeyboardAwareScrollView` (with `KeyboardSpacer` after the footer on screens that have one) or `Screen keyboardAware`, never a plain ScrollView.
- Android 15+ (targetSdk 35+, edge to edge) no longer resizes the window for the keyboard. MainActivity pads the app content by the keyboard inset, so adjustResize behaves as before on every Android version, and `KeyboardSpacer` stays at 0 there. Never add per-screen Android keyboard offsets.
- A short form whose field is the last thing on the screen (Bre-B key in Retirar and Pagar) also sets `keepEndInView`: while the keyboard is open, the helper, notice or error under the field stays fully visible above the footer button, also when it appears while typing (iPhone SE). No per-screen offsets.
- Screens scroll. The fixed footer holds only the button, the acceptance line and, on compact, the figure plus fee (rule 5).

### 13.7 How to check (per PR touching screens)

Render or simulator at 320x568, 360x640 and 402x874, plus 320x568 at 1.3x text. Nothing cut, nothing wrapped that would fit on one line, and the figure, fee and button visible before confirming.

## Enforcement

This convention is enforced by **self-review** and the safeguards built into the component itself:

- `variant` is a TypeScript union literal (`'success' | 'error' | 'warning' | 'info' | 'loading'`). Passing an unknown value is a compile error.
- Snapshot tests on screens that already adopt StateCard will fail loudly if the migrated layout drifts.
- The component lives in `src/components/StateCard.tsx` next to the other shared primitives, so it's discoverable.

There is intentionally no custom ESLint rule for this. The icon components (`Celebration`, `ErrorIcon`, `Warning`, `InfoIcon`) are dual-use across the app (tooltips, badges, inline notifications, etc.), so banning their imports outside StateCard would create many false positives. A custom AST rule is overkill for a solo-dev project.

Self-review checklist before merging a new state-card-ish screen:

- [ ] Uses `<StateCard variant>` and `<StickyCtaBottom>` instead of inline title + body + button JSX
- [ ] Variant matches semantic intent (success / error / warning / info / loading)
- [ ] Uses default icon unless a brand-specific one is clearly required (then `icon` prop)
- [ ] `<SafeAreaView edges={['top', 'bottom']}>` + scrollable content
- [ ] `testID` preserved on interactive elements

## Migration history

| PR   | Screens migrated                                                                               |
| ---- | ---------------------------------------------------------------------------------------------- |
| #126 | TransactionSuccessScreen, ReFiColombiaSubsidiesScreen (introduced StateCard + StickyCtaBottom) |
| #132 | KycDenied, KycExpired, BackupComplete, CashInSuccess, NftsLoadError, AccountErrorScreen        |

Add a row when you migrate more screens.
