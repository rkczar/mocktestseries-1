/** Self-check for lib/exam-countdown.ts (no database). Run: npx tsx scripts/verify-exam-countdown.ts */
import assert from "node:assert/strict";
import { examCountdown } from "../lib/exam-countdown";

// Exam on 18 Jul 2027 stored as 00:00 IST (= 17 Jul 18:30 UTC).
const exam = "2027-07-17T18:30:00.000Z";
const at = (iso: string) => new Date(iso).getTime();

// Postponed always wins, even with a date set.
assert.deepEqual(examCountdown(exam, "Exam Postponed", at("2026-12-08T10:00:00Z")), { kind: "POSTPONED", note: "Exam Postponed" });
assert.equal(examCountdown(null, null, Date.now()).kind, "TBA");
assert.equal(examCountdown("not-a-date", null, Date.now()).kind, "TBA");

// IST midnight boundary: 23:59 IST on 16 Jul → 2 days; 00:00 IST on 17 Jul → 1 day.
const before = examCountdown(exam, null, at("2027-07-16T18:29:00Z"));
const after = examCountdown(exam, null, at("2027-07-16T18:30:00Z"));
assert.equal(before.kind === "DAYS" && before.days, 2);
assert.equal(after.kind === "DAYS" && after.days, 1);

// Exam day (any time that IST day), then past.
assert.equal(examCountdown(exam, null, at("2027-07-17T18:30:00Z")).kind, "TODAY");
assert.equal(examCountdown(exam, null, at("2027-07-18T18:29:59Z")).kind, "TODAY");
assert.equal(examCountdown(exam, null, at("2027-07-18T18:30:00Z")).kind, "PAST");

// A date stored at 10:00 IST counts by IST calendar day, not by 24-hour blocks.
const d = examCountdown("2026-12-20T04:30:00Z", null, at("2026-12-08T17:00:00Z")); // 22:30 IST on 8 Dec
assert.equal(d.kind === "DAYS" && d.days, 12);

console.log("verify-exam-countdown: all checks passed");
