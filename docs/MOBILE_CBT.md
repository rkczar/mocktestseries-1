# Mobile CBT

## CBT

Mobile exam engine for the Expo app. Code: `mobile/src/features/cbt/` (engine + UI), route
`mobile/src/app/attempt/[attemptId]/index.tsx`. Mirrors the web rules in `ops/TEST-ENGINE.md`
and `lib/answer-save-queue.ts`; wire contract in `packages/api-contracts/src/index.ts`.

### Engine (`features/cbt/engine/`, framework-free, unit-tested)

- **Local-first.** Every edit is written to encrypted MMKV (`cbt:attempt:<id>`) before any
  request. The question paper is cached (`cbt:paper:<id>`) so a killed app resumes offline.
- **Outbox.** One change per question, latest `seq` wins. `seq = max(lastSeq + 1, serverNow)`.
  Batches go to `POST /attempts/:id/answers` (debounced 400 ms; practice commits and app
  background flush immediately). A change leaves the outbox only on a server verdict for that
  exact seq:
  - `SAVED` → removed.
  - `STALE` → removed, audit entry kept, server state re-read (`GET /attempts/:id`).
  - `REJECTED` → moved to `rejected` (kept, shown to the student). `EXPIRED` starts the
    submit; `OTHER_DEVICE` blocks.
  - Network / 5xx / maintenance → kept, retried with exponential backoff (1 s → 30 s cap,
    equal jitter). Nothing is ever dropped. The banner shows "N answers not yet saved".
- **Clock.** `remaining = deadlineAt − engineClock`. The engine clock is anchored to every
  response's `serverNow` (RTT midpoint) and advances by `performance.now()`. The device wall
  clock is never read, so changing it has no effect. Before the first response it falls back to
  `lib/server-clock.serverNow()`. `deadlineAt` is resynced from every answers/heartbeat/GET
  response.
- **Lifecycle.** Heartbeat every 30 s and a deadline check every 1 s while foregrounded.
  Background/inactive → stop timers + flush now. Foreground → heartbeat + resync + flush.
  Reconnect (expo-network) → flush. `getPendingAttempts()` (`features/cbt/api.ts`) lists
  in-progress attempts on this device for the home screen's Resume prompt.
- **Submit.** `submissionId` is generated once (expo-crypto UUID), persisted, and reused for every
  retry and relaunch. Auto-submit at 0 runs once. The submit flushes first, so late answers get
  per-question verdicts. Then `POST /submit {submissionId, changes: remaining outbox}` is
  retried with backoff until the server answers. `ALREADY_SUBMITTED` / `NOT_EDITABLE` /
  `EXPIRED` on submit = finalized → result path. Unsent changes at that moment move to
  `rejected`.

Phases: `ACTIVE → SUBMITTING → SUBMITTED`. `ACTIVE/SUBMITTING → BLOCKED` on OTHER_DEVICE,
RESET, NO_ACCESS and similar codes. Unsent answers are kept, and "Use this device" re-opens.

### UI

Full screen (status bar hidden, keep-awake, back blocked with a confirm). Header: server timer
(warning at 5 min, danger at 1 min, screen-reader announcements), EN/हिं toggle for bilingual
papers, palette, Submit. Below it: save-status banner, section tabs, question (zoomable images,
large options, multi-select for MULTIPLE_CORRECT, withdrawn note), and Previous / Mark /
Clear / Next. Palette: a sheet on phones and a side panel on tablets (≥768 dp), with a legend and
counts. Practice mode: a tap commits and locks; multi-correct uses Check answer. The reveal
(correct answer + explanation) comes only from the server; there is no auto-advance. Submit
sheet: summary counts and a pending-save warning. End screens: submitting / time up (offline
aware), another device, reset, load failure, and submitted-with-rejected-answers. Success →
`router.replace('/results/<id>')`.

### Tests

`cd mobile && npx jest src/features/cbt`: 17 tests. They cover offline persistence across
restart, out-of-order verdicts, dedupe/seq, STALE, backoff, a ±2 h device-clock skew,
once-only auto-submit, idempotent submit across relaunch, rejected late answers, background
flush, OTHER_DEVICE, already-submitted, practice lock/reveal, withdrawn/multi-correct, the
clock, and palette mapping plus the component.

### Backend assumptions (to confirm with the API implementation)

1. `/answers` returns one result per change, echoing its `seq`. Verdicts for other seqs are
   ignored.
2. Practice mode: a save with a non-empty selection is the commit, and `reveals` carries the
   reveal. A save that only changes `marked` never commits. A second commit on a locked question
   returns `REJECTED` (any per-question code), and the engine then re-reads server state.
3. Attempt-level refusals come back as thrown API errors (`error.code`). A per-question
   `REJECTED` with `EXPIRED`/`OTHER_DEVICE` is treated as attempt-level.
4. `submit` is idempotent on `submissionId` and accepted late (web rule). `EXPIRED`,
   `ALREADY_SUBMITTED` or `NOT_EDITABLE` from submit means the attempt is already final.
5. `GET /attempts/:id` with `status: EXPIRED` → the client submits (idempotent) and shows the result.
6. MATCH_THE_FOLLOWING has no `matchSpec` in the contract. The lists are expected inside `text`
   (and in `hi.text` for bilingual).

### Known gaps

- When the paper is opened offline from cache, the timer uses `lib/server-clock` (device clock +
  last offset) until the first response re-anchors it.
- `performance.now()` may not advance during device sleep on Android. The foreground heartbeat
  resyncs the timer.
- If the submit request carried changes (because the batch flush failed), the server gives no
  per-change verdict for them.
- Image zoom uses plain RN responders (pinch 1–4×, pan). There is no double-tap zoom.
- No haptics (expo-haptics is not installed).
- Not run on a device or simulator: no native build on this server.
