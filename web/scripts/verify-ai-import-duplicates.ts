/** G2 self-check: same text with a different image is not a duplicate (post.ts imageDifference). No database. */
import assert from "node:assert/strict";
import { imageDifference } from "@/lib/ai-import/post";
const img = (...shas: string[]) => ({ shas: new Set(shas), any: shas.length > 0 });
assert.equal(imageDifference(new Set(), img()), null, "no images on either side: a plain duplicate");
assert.equal(imageDifference(new Set(["a"]), img("a")), null, "the same image file: a real duplicate");
assert.match(imageDifference(new Set(["a"]), img("b"))!, /not the same file/, "two different ECGs with one stem");
assert.match(imageDifference(new Set(), img("b"))!, /existing question has an image/);
assert.match(imageDifference(new Set(["a"]), img())!, /this question has an image/);
assert.equal(imageDifference(new Set(["a"]), { shas: new Set(), any: true }), null, "legacy imageUrl without a checksum: unknown, the normal duplicate rule stands");
console.log("duplicates: 6 passed, 0 failed");
