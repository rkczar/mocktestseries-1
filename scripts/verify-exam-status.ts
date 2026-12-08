/**
 * R2 self-check (pure, no DB): RUHS MO postponed status + "Till Exam" date guard.
 * Run: npx tsx scripts/verify-exam-status.ts
 */
import assert from "node:assert/strict";
import { examStatusNote, isExamDateTentative } from "../lib/exam-editorial-facts";
import { DEFAULT_PREMIUM_POLICY, isTillExamProduct } from "../lib/premium-policy";

assert.equal(examStatusNote("RUHSMO"), "Postponed — New Exam Date: To Be Notified Soon");
assert.equal(examStatusNote("RUHS-FSO"), null, "FSO has no status note");
assert.equal(examStatusNote("CMS"), null);
assert.equal(isExamDateTentative("RUHSMO"), false, "postponed exam is no longer shown as a tentative date");

const policy = { ...DEFAULT_PREMIUM_POLICY, examDate: "2026-12-13", tillExamProductIds: ["p1"], premiumProductIds: ["p1"] };
assert.equal(isTillExamProduct(policy, "p1", new Date("2026-12-13T23:59:00+05:30")), true, "label shown up to the end of 13 Dec IST");
assert.equal(isTillExamProduct(policy, "p1", new Date("2026-12-14T00:00:00+05:30")), false, "label hidden from 14 Dec IST");
assert.equal(isTillExamProduct(policy, "p2", new Date("2026-12-01T00:00:00+05:30")), false, "unlisted product never Till Exam");
assert.equal(isTillExamProduct({ ...policy, examDate: null }, "p1", new Date("2026-12-01T00:00:00+05:30")), false, "no date → no label");
console.log("verify-exam-status: 8/8 OK");
