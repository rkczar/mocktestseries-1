# Stitch → app: per-screen change list (for the lead to apply)

Source: Stitch project `projects/1586733590028302565` "MockTestSeries Mobile App"; screens downloaded
to `docs/stitch/<screen>/{screen.html,screenshot.png}`, design system in `docs/stitch/DESIGN.md`.
Shared tokens/components are already updated (see `docs/MOBILE_DESIGN_SYSTEM.md` → "Stitch adoption").
The items below touch files outside the design-system agent's ownership (`app/src/app/**`, `app/src/features/**`).

Rules for every item:
- **Layout/visual only. Never copy Stitch sample content** (names like "Dr. Ananya", ranks, scores,
  percentiles, dates, "Ask AI Clinical Doubt Solver", "Weak topics", "Practice recommendations").
  Show a block only when the API returns that data; otherwise leave it out (no fake data).
- Use theme tokens (`useTheme()`), never hex. Keep a11y labels/roles already in place.
- Stitch's Material-style header ("MockTestSeries" + bell) is NOT adopted: native stack/tab headers stay.

## P1 — CBT (highest visual value)

### 1. `features/cbt/components/palette.tsx` — palette pills (Stitch "palette" screen)
- `paletteColors()` new mapping (all pairs are AA-tested token pairs):
  | status | bg | fg | border |
  |---|---|---|---|
  | answered | `c.primary` | `c.onPrimary` | `c.primary` |
  | answered-marked | `c.warningSoft` | `c.warning` | `c.warningSoft` + small `c.primary` dot (10×10, top-right, `borderWidth 2` `c.card`) |
  | marked | `c.warningSoft` | `c.warning` | `c.warningSoft` |
  | not-answered | `c.card` | `c.danger` | `c.danger` |
  | not-visited | `c.elevated` | `c.textMuted` | `c.elevated` |
  | withdrawn | unchanged (dashed, line-through) | | |
  Rationale: answered = brand green (was `success`), answered-marked = amber + green dot (was `info` blue — blue is not in the Stitch status set and reads as "info").
- Cell: keep 48×48 (≥44pt), `borderRadius: theme.radius.pill` (circles), `typography.callout` + `fontVariant: ['tabular-nums']`.
  Current question: `borderWidth: 3, borderColor: colors.text` (primary ring is invisible on a green pill).
- Legend: replace swatch rows with pill chips in a wrapping row (`flexDirection: 'row', flexWrap: 'wrap', gap: 8`),
  each `borderRadius: radius.pill`, `paddingHorizontal: 12, minHeight: 32`, same bg/fg/border as the cell,
  text `"{label} {count}"` (count tabular-nums). Put a hairline divider (`colors.border`) between legend and grid.
- Sheet footer (in `cbt-player.tsx` / submit flow): sync line ("N answers syncing") above a full-width `<Button size="lg" label="Submit test" />`.
- Update any palette tests that assert the old `success`/`info` colours.

### 2. `features/cbt/components/question-view.tsx` — option rows (Stitch "cbt" screen)
- Option row: `minHeight: theme.layout.optionMinHeight` (52), `borderWidth: selected || reveal-state ? 2 : 1`
  (unselected 1px `colors.border`, selected 2px `colors.primary`), padding `spacing.lg` horizontally / `spacing.md` vertically
  (compensate 1px when the border is 2 so text does not shift).
- Bullet: 32→40 circle; unselected bg `colors.elevated` with no border, fg `colors.textMuted`; selected bg `colors.primary`, fg `colors.onPrimary`.
- Question stem: wrap in a card (`colors.card`, `radius.lg`, padding `spacing.lg`, `theme.elevation(1)` + hairline `colors.border`).
- Meta row: "Q {n} of {total}" in `typography.headline` + tabular-nums, subject as `<Badge tone="primary">` (now pill-shaped).
- Inline "Saved" status under the options (icon `checkmark-circle-outline` + footnote `colors.success`) only if
  the engine snapshot says this answer is synced; otherwise keep the existing SyncBanner wording.
- "Check answer" button: use `<Button size="lg" fullWidth />` instead of the bespoke Pressable.

### 3. `features/cbt/components/exam-chrome.tsx` — exam header + bottom bar
- Header pills (timer, "answered/total" palette opener, Submit): `borderRadius: radius.pill`, `minHeight: 44`,
  `paddingHorizontal: spacing.md`. Timer: `colors.elevated` bg + `time-outline` icon + `typography.mono` (already tabular).
  Palette opener: `grid-outline` icon + `"{answered}/{total}"` tabular-nums instead of the word "Questions" (keep the a11y label).
- Submit in header: `primarySoft`/`onPrimarySoft` (Stitch uses the soft style here; the solid green is reserved for "Save & Next").
- Language toggle "EN / HI": pill outline, 44pt.
- Bottom action bar (in `cbt-player.tsx`): apply `theme.elevation(2)` (Stitch sticky-bar shadow) on light themes, hairline top
  border on dark; buttons: Previous (ghost text), Clear response (ghost text), Mark & Next (`variant="secondary"`), Save & Next (`variant="primary"`).

## P2 — Home, Tests, Result

### 4. `app/(tabs)/index.tsx` — Home (Stitch "dashboard")
- Exam selector: horizontal `<Chip>` row (now 36pt visual / 44pt hit) with the selected exam showing a leading 8pt `colors.primary` dot.
- Countdown card: small `<Badge tone="primary" label="Target exam" />` above the headline; `ProgressRing` (size 96) on the right **only if** the API returns a progress value.
- Stat tiles: 3-up row on phones (`flexDirection: 'row', gap: spacing.md`, each `flex: 1`), value in `typography.title2` tabular-nums, icon top-right.
- In-progress attempt card: `<Badge tone="warning" label="In progress" />`, title, "{answered}/{total} answered", `ProgressBar` (`colors.warning`),
  footer row "{pct}% completed" / "{time} remaining" in footnote tabular-nums, `<Button label="Resume" />` top-right.
- Recent activity: score as a pill badge on the right (`success` tone ≥ cutoff/70%, else `neutral`).
- Premium row: `premiumSoft` icon disc + `<Badge tone="premium" label="Pro" />` — only for entitled users.

### 5. `app/(tabs)/tests.tsx` + `features/tests/test-card.tsx` — Tests (Stitch "tests")
- Top card "Active exam track": exam name (headline), meta line "{n} questions · {m} min · −{neg} negative marking" (tabular-nums), "Switch" ghost button → `/exams`.
- Badges: sentence case instead of ALL CAPS ("Free", "In progress", "Premium", "Attempted", "Closed", "Opens 15 Dec, 10:00 AM").
- Card right side: one action button per state — Start (primary), Resume (primary), Unlock (secondary, `lock-closed-outline`), upcoming = "Opens …" footnote with `time-outline` icon.
- Meta line under the title: "{q} Q · {min} min · −{neg}" tabular-nums.

### 6. `app/results/[attemptId]/index.tsx` — Result (Stitch "result")
- Header card: `ProgressRing` (score / max, tabular-nums) left, right column: cutoff badge (`success` "Above cutoff ({x})" / `danger` "Below cutoff") only when cutoff exists, headline, subhead summary.
- Rank strip inside the card (`primarySoft` bg, `radius.md`, trophy icon disc) **only when leaderboard data exists**.
- Stat tiles 2×2 grid: value coloured by meaning (Correct `success`, Incorrect `danger`, others `text`).
- Subject-wise: label left, "{score} / {max} · {acc}%" right (tabular-nums), `ProgressBar` colour `primary` ≥ 60%, `warning` below.
- Actions: "Review answers" `<Button size="lg" fullWidth icon="document-text-outline" />`, "Leaderboard" `variant="secondary"` fullWidth.
- Skip Stitch's "Weak topics" / "Practice recommendations" unless the API provides them.

## P3 — Auth, Premium

### 7. `app/(auth)/login.tsx` / `verify.tsx`
- Login heading: `title1` (now 28/36) instead of `display`; keep the subtitle "RUHS Medical Officer & UPSC CMS" in subhead `textMuted`.
- "or" divider between "Send OTP" and "Continue with Google" (two hairlines + footnote).
- Terms/Privacy line: links in `colors.primary`, `accessibilityRole="link"`.
- Verify: 6 separate 48×48 digit boxes are optional; if added they must keep one hidden `TextInput` with `textContentType="oneTimeCode"` / `autoComplete="sms-otp"`.
  Resend countdown "Resend in 0:28" in tabular-nums.

### 8. `app/premium.tsx`
- Active membership card: `premiumSoft` icon disc + "Active membership" caption + `<Badge tone="success" label="Active" />`.
- Plan card: feature list with `checkmark-circle` (`colors.primary`) rows; primary CTA keeps the store-policy rules (no prices / web checkout links).
- Purchase history rows: right-aligned status badge (sentence case).

## Rejected (do not apply)
- Inter font (needs a font dependency; system fonts keep Dynamic Type).
- Stitch M3 palette (`#006605` primary, `#f4fbf5` green-tinted canvas, `#ba1a1a` error): would replace the website brand
  `#008209` and break the 4-theme AA contract.
- Stitch's top app bar with logo + bell on every screen (native headers/tab bar stay).

## Exam selection + Profile (2026-12-10, applied)

Stitch screens (project `1586733590028302565`, design system `assets/f8f5373b538b4671bd57fdad553403cd`):
- Exams "Choose your exam" — `4b966d7e7bfa49018118a8e97b27535f` → `docs/stitch/exams/`
- Profile + settings list — `eba50e58277a4b468ea0533dfed5f9e8` → `docs/stitch/profile/`

Implemented in `app/src/app/exams.tsx`, `app/src/app/(tabs)/profile.tsx`, `app/src/app/settings/devices.tsx`,
new `app/src/features/profile/exam-card.tsx`; tests `app/src/features/profile/__tests__/profile-design.test.tsx`
(+ two label updates in `app/src/__tests__/profile-exams.test.tsx`).

**Adopted**
- Exams: subhead, exam cards instead of list rows; active card = `primarySoft` bg + 2px `primary` border + solid "Active" pill
  (`onPrimary` on `primary`); enrolled = "Switch" text action; others = soft "Enroll" pill (44pt); date line with calendar icon
  (`examDate` formatted, else the server's `examDateNote`). Empty list → EmptyState; pull-to-refresh.
- Profile: "Premium" pill (`premium` tone) next to the name instead of the shield icon; "Active exam" card with "Change" → `/exams`;
  "Student ID" label; list groups unchanged (already matched). Devices badge sentence case ("This device").

**Differences and why**
- Whole exam card is the one touch target (role button, label "Switch to …"/"Enroll to …"); the Stitch right-side button is
  drawn but not a separate pressable — avoids nested buttons for screen readers. The active card is not pressable
  (`selected` state) — re-selecting the active exam did nothing useful.
- Card press feedback is 0.85 opacity, not the `elevated` fill: `primary` text on `elevated` is 4.37:1 in Light (< 4.5).
- Active badge icon `checkmark-circle-outline` (Ionicons) for Stitch's Material check-circle.
- Not adopted: Stitch top app bar (logo + bell) and its 5-tab bar (native headers/tabs stay); Inter; M3 palette.
- Sample content never shipped: "Dr. Name", phone/email, "MTS-2027-…", exam names/dates, "v2.4.1" — all come from
  `useAuth().student`, `/exams`, `/entitlements`, `APP_VERSION`. Premium badge and Active-exam card render only when that data exists.
- Footer version and Student ID moved from `textSubtle` to `textMuted` (essential text must be AA).
- `profile-setup.tsx`, `settings/account.tsx`, `settings/appearance.tsx`: already on the design system (TextField 48, Button lg,
  inset ListGroup, theme swatches); no Stitch screen generated for them, no change.

## Answer review + Alerts (2026-12-10, applied)

Stitch screens (same project/design system):
- Review — `28acd9b845f24f9481d482480ec1dfb5` → `docs/stitch/review/`
- Alerts tab — `e713a48a901145a4aefa2271e8302599` → `docs/stitch/notifications/`
  (a combined Alerts + notification-settings prompt timed out in Stitch and was not retrievable; settings got no Stitch screen.)

Implemented: `app/src/features/results/review-question.tsx`, `app/src/app/results/[attemptId]/review.tsx` (passes `total` only),
`app/src/app/(tabs)/notifications.tsx`, `app/src/app/settings/notifications.tsx`, new `app/src/features/notifications/notification-card.tsx`;
tests `features/results/__tests__/review-design.test.tsx`, `features/notifications/__tests__/notification-card.test.tsx`.
Unchanged behaviour: RichHtml/formula rendering, lazy `active` mounting, Premium/held gating, Hindi toggle, Match lists,
Ask AI, push/preferences, deep links, mark-read (push.ts / deep-link.ts untouched).

**Review — adopted**
- Meta row "Q {n} of {total}" (headline, tabular-nums), section as primary pill, status pill with icon (Correct/Incorrect/Not attempted/Withdrawn).
- Option rows: min height 52, 40pt letter bullet; correct = `successSoft` + 2px `success` border, solid `success` bullet;
  wrong pick = `dangerSoft` + 2px `danger`; others card + hairline + `elevated` bullet. Inline note "Correct answer" / "Your answer"
  (both when the pick was right). Padding compensates the 2px border.
- Match lists in `elevated` blocks; "Explanation" / "AI explanation" headings in sentence case with bulb / sparkles icons; Ask AI full width.

**Review — differences and why**
- Bullet letter uses `successSoft`/`dangerSoft` on the solid bullet, not white: those are the AA-tested pairs in all 4 themes
  (white on `success` fails in Dark/Midnight). Trailing check/x icons kept (already there); status is also in text and in the a11y label.
- "List I/II" labels stay `textMuted` (Stitch green) — `primary` on `elevated` is 4.37:1 in Light.
- "AI explanations left today" moved from `textMuted` to `onPrimarySoft` on the AI block (guaranteed AA pair).
- Header subtitle (test name) in the Stitch nav bar not added: route title is owned by `_layout.tsx`.
- Stitch sample questions/explanations are illustration only; nothing copied.

**Alerts — adopted**: "{n} unread" under the title (server `unread`), cards with 40pt icon disc, title weight by read state,
unread `primarySoft` tint + 8pt `primary` dot top-right, clock icon + time, chevron only when the item has a link.
**Alerts — differences and why**
- Body is not truncated to 2 lines: there is no detail screen, so truncating would hide content.
- One bell icon for all items: `NotificationItem` has no category field (contract change needed for per-type icons).
- Timestamp `textSubtle` → `textMuted` (essential text must be AA); press feedback = opacity (no `elevated` fill).
- Stitch top app bar + 5-tab bar not adopted (native tabs stay).
**Notification settings**: only "What to send" title on the category group; no Stitch screen (see above), rest already on the design system.
