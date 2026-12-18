import assert from "node:assert/strict";
import { PAPER_SOURCES, paperSourceOf, parsePaperSource } from "../lib/ai-import/paper-source";

for (const s of PAPER_SOURCES) assert.equal(paperSourceOf({ sourceType: s, clientKey: "x" }), s);
for (const bad of [null, undefined, "MIXED", [], {}, { sourceType: "official" }, { sourceType: 3 }, { sourceType: "" }]) assert.equal(paperSourceOf(bad), null);
assert.equal(parsePaperSource("OTHER"), "OTHER");
assert.equal(parsePaperSource("nope"), null);
assert.equal(parsePaperSource(undefined), null);
console.log("paper-source self-check OK");
