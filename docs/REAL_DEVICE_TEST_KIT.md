# Real-phone CBT test kit

Use with the **preview APK** pointed at staging (`docs/STAGING_PLAN.md`) and synthetic staging students. Never test on production or with real student data.
Record each run as a screen recording + the result in `/root/mts-evidence/mobile-dev/device-tests/<date>-<device>/` and mark the matching QA_TRACKER row.

## Devices (minimum)
| Role | Example | Why |
|---|---|---|
| Low-end Android | 3–4 GB RAM, Android 10–12, 360 dp wide | Memory, WebView formulas, long formulas shrinking (~9.7 px risk) |
| Mid Android | Android 14/15 | Doze/sleep timer behaviour, push (later) |
| iPhone | iOS 17/18 | Timer while locked, VoiceOver, TestFlight build |

## Test cases (tick each on each device)
| # | Case | Steps | Pass when |
|---|---|---|---|
| T1 | Sign in | OTP (staging tester number) → relaunch app | Still signed in; `/me` correct |
| T1a | OTP edge cases | Wrong code; wait past expiry then enter the code; resend | Clear error; expired code refused; resend works |
| T1b | Google | Sign in with Google (new account); cancel the Google sheet; sign out and back in; account that already exists on the website with a verified email | New: account created once. Cancel: back on login, no error. Returning/existing: same account as the website (same profile, results, Premium, exams), no duplicate |
| T1c | Independence + sessions | Google unavailable/failed → OTP still works; leave the app 1 h → still signed in (refresh); Sign out → login screen | Both pass on Android **and** iOS |
| T2 | Start + answer | Start a timed mock, answer 10, mark 2, clear 1 | Palette counts match; "All answers saved" |
| T3 | Offline answering | Airplane mode 2 min, answer 5, back online | All 5 reach the server (check web review); none lost |
| T4 | **Sleep timer (DEV-1)** | Lock the screen 10+ min **online**, then repeat **offline** | Timer equals the server time after unlock (±2 s online); offline shows "Time may be up…" only if past the deadline; never auto-submits early |
| T5 | Kill + resume | Swipe the app away mid-test, reopen | Same question/answers; timer correct |
| T6 | Lost network on refresh | Toggle airplane mode repeatedly for 2 min during the test | Never signed out; exam never blocked |
| T7 | Two devices | Open the same attempt on web | App shows "taken over"; unsent answers listed, not lost |
| T8 | Auto-submit | Let a 5-min test run out | One submit; result screen |
| T9 | Double submit | Tap Submit twice quickly / submit offline then online | Exactly one submission |
| T10 | Formulas | Question with fraction, matrix, chemistry, long reaction; Hindi toggle | Typeset within 6 s; options tappable; long formula readable at 360 dp; no raw TeX |
| T11 | Review | 100-question review, scroll down and back | No crash; memory OK; formulas render |
| T12 | Result parity | Compare the app result with the website result page | Score, correct/incorrect/unanswered equal |
| T13 | Accessibility | TalkBack / VoiceOver through one question + palette | Question, options, timer announced; every button labelled |
| T14 | Themes + font size | 4 themes × largest system font | Readable, nothing clipped, contrast OK |
| T15 | Maintenance | Admin turns maintenance on mid-test (staging) | "Resume your test" works; answers kept |

## Reporting a failure
Device, OS version, app version (Profile → version), time (IST), attempt id, steps, recording. File it as a QA_TRACKER row with severity P0–P3.
