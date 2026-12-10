# Owner decisions D1–D7 (mobile app): current state and recommendations

Updated 2026-12-10. These came from the 2026-12-08 audit (`/root/mts-evidence/mobile-app-audit/MOBILE_DEVELOPMENT_ROADMAP.md:78`).
Until the owner decides, the app runs on the defaults in the "now" column. Each recommendation is Claude's; the owner decides.

| # | Decision | Now (default in code) | Options | Recommendation |
|---|---|---|---|---|
| D1 | How students pay inside the app | **No in-app purchase.** The app shows Premium status from the website's own rules; plans bought on mocktestseries.in unlock automatically. The store-purchase code path is disabled by a flag; Razorpay on the website is untouched | (a) Web-only purchase (no buy button or link in the app) · (b) Google Play Billing + Apple IAP (15–30 % store fee, needs product setup in both consoles) · (c) Android User Choice Billing (India): Razorpay **and** Play Billing side by side, reduced fee | **(a) for launch**: no store fees, no second payment system, fastest review. Note: the app must not link out to buy on iOS (Apple rule). Revisit (b)/(c) after launch data |
| D2 | Android TWA (website wrapped as an app) first? | Superseded: the native Expo app is already built | — | **Close as "no"**: the native app is ahead of a TWA |
| D3 | Grace if the phone is offline at the deadline | Server time decides. Answers saved after the real deadline are rejected and shown as not saved; nothing changes the score | (a) Keep strict · (b) Accept answers whose device-side timestamp is before the deadline, up to N minutes late | **(a) strict**: same rule as the website, no cheating window. The app already warns ("Time may be up…") and never auto-submits early |
| D4 | Device limit | The website limit applies unchanged (the app counts as one device) | (a) Unchanged · (b) Raise 2→3 · (c) A separate app slot | **(b) or (c)**: most students use phone + laptop, and a second browser would lock them out. Needs a small server change + QA |
| D5 | Team / budget | Claude agents + owner review | — | Owner's call. Real-phone testing needs at least 1 Android tester (+1 iPhone) |
| D6 | Store accounts: organisation vs individual | None exist yet | Organisation: D-U-N-S number (1–2 weeks), no Play 14-day closed-test rule · Individual: faster, but a new personal Play account needs 12 testers × 14 days before going public | **Organisation** if launch can wait about 2 weeks; it also shows the company name on the store page |
| D7 | Under-18 consent (DPDP Act) | No age gate; the target users are doctors (MBBS graduates), so normally 18+ | (a) Self-declaration "I am 18 or older" at sign-up · (b) Full parental-consent flow | **(a)**: a checkbox + privacy-policy line; needed for the store data-safety forms too |

## Related security item (website, from the same audit): already fixed
H1 (Google sign-in linking to a same-email account without verification) is fixed in production since 3176c46. `web/lib/student-lifecycle.ts:357` refuses the link unless Google says the email is verified **and** the account's `emailVerifiedAt` is set. The app reuses this function.
