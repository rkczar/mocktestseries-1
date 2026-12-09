/**
 * UPSC CMS hub (/exams/upsc-cms) checks, in two parts:
 *
 * 1. Pure (always runs, no server, no DB): CMS editorial pages / facts / sources, the legacy 301,
 *    and the exam content values in data/cms-2027/exam-content.json (title ≤60, description ≤160,
 *    calendar dates labelled tentative, no activation flags, public JSON shapes).
 * 2. HTTP (only with BASE_URL): against a running `next start` on a scratch DB seeded with
 *    scripts/cms-content-fixture.ts (or production after launch). GET requests only.
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-cms-hub.ts                    # pure only
 *   BASE_URL=http://localhost:3301 NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-cms-hub.ts
 *
 * Env: SITE (canonical origin, default https://mocktestseries.in); OTHER_HUBS (comma list of hubs that
 * must still answer 200, default the RUHS MO and FSO hubs; a scratch DB without FSO sets only RUHS).
 */
import assert from "node:assert/strict";
import content from "../data/cms-2027/exam-content.json";
import { editorialPagePaths, getEditorialPage, hasImportantTopicsPage } from "@/lib/exam-editorial-pages";
import { examAuthorityShort, examShortName, examStatusNote, getOfficialSources } from "@/lib/exam-editorial-facts";
import { LEGACY_REDIRECTS } from "@/lib/legacy-redirects";

const SLUG = "upsc-cms";
const HUB = `/exams/${SLUG}`;
const LEGACY = "/exams/upsc-combined-medical-services";
const CAL = "as per UPSC annual calendar, tentative";

let passed = 0;
let failed = 0;
async function check(name: string, fn: () => unknown) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n      ${(e as Error).message.split("\n")[0]}`);
  }
}

async function pure() {
  console.log("1. Pure checks (code + content data)");
  const ex = content.exam;
  await check("short name UPSC CMS, authority UPSC, no Postponed status", () => {
    assert.equal(examShortName("CMS", "x"), "UPSC CMS");
    assert.equal(examAuthorityShort("CMS"), "UPSC");
    assert.equal(examStatusNote("CMS"), null);
  });
  await check("RUHS / FSO facts unchanged", () => {
    assert.equal(examShortName("RUHSMO", "x"), "RUHS MO");
    assert.equal(examShortName("RUHS-FSO", "x"), "Rajasthan FSO");
    assert.equal(examAuthorityShort("RUHSMO"), "RUHS");
    assert.equal(examAuthorityShort("RUHS-FSO"), "RPSC");
    assert.deepEqual(editorialPagePaths("RUHSMO"), []);
    assert.deepEqual(editorialPagePaths("RUHS-FSO"), ["eligibility", "recruitment", "preparation-strategy", "important-topics"]);
  });
  await check("CMS official sources are upsc.gov.in https URLs", () => {
    const s = getOfficialSources("CMS");
    assert.ok(s.length >= 3, `${s.length} sources`);
    for (const x of s) assert.match(x.url, /^https:\/\/(www\.)?upsc\.gov\.in\//, x.url);
  });
  await check("CMS editorial pages: eligibility + recruitment only; important topics held", () => {
    assert.deepEqual(editorialPagePaths("CMS"), ["eligibility", "recruitment"]);
    assert.equal(getEditorialPage("CMS", "preparation-strategy"), null);
    assert.equal(hasImportantTopicsPage("CMS"), false);
  });
  for (const key of ["eligibility", "recruitment"] as const) {
    const p = getEditorialPage("CMS", key)!;
    await check(`editorial ${key}: metaTitle ≤60 (${p.metaTitle.length}), metaDescription ≤160 (${p.metaDescription.length}), sourced`, () => {
      assert.ok(p.metaTitle.length <= 60 && p.metaTitle.includes("UPSC CMS"));
      assert.ok(p.metaDescription.length >= 50 && p.metaDescription.length <= 160);
      assert.ok(p.sources.length > 0 && p.sources.every((s) => s.url.startsWith("https://www.upsc.gov.in/")));
      assert.ok(p.blocks.length > 0 && p.checkedOn);
    });
  }
  await check("legacy 301 is exact, single-hop, unique", () => {
    const hits = LEGACY_REDIRECTS.filter((r) => r.source === LEGACY);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].destination, HUB);
    assert.equal(hits[0].statusCode, 301);
    assert.ok(!LEGACY_REDIRECTS.some((r) => r.source === HUB), "destination is itself redirected");
    assert.equal(new Set(LEGACY_REDIRECTS.map((r) => r.source)).size, LEGACY_REDIRECTS.length);
  });
  await check(`content: seoTitle ≤60 (${ex.seoTitle.length}) with "UPSC CMS 2027", seoDescription ≤160 (${ex.seoDescription.length})`, () => {
    assert.ok(ex.seoTitle.length <= 60 && ex.seoTitle.includes("UPSC CMS 2027"));
    assert.ok(ex.seoDescription.length >= 50 && ex.seoDescription.length <= 160);
  });
  await check("content: slug, authority, code; no activation/name/year fields", () => {
    assert.equal(content.examCode, "CMS");
    assert.equal(ex.publicSlug, SLUG);
    assert.equal(ex.conductingAuthority, "Union Public Service Commission (UPSC)");
    for (const k of ["isActive", "publicPageEnabled", "isUpcoming", "year", "name", "code", "examDate", "upcomingDate"]) assert.ok(!(k in ex), k);
  });
  await check("content: official scheme values (per paper 120 Q / 120 min, total 600, 1/3 negative)", () => {
    assert.equal(ex.totalQuestions, 120);
    assert.equal(ex.durationMinutes, 120);
    assert.equal(ex.totalMarks, 600);
    assert.ok(Math.abs(ex.negativeMarking - 1 / 3) < 1e-12);
    assert.match(ex.examPatternInfo, /per paper/);
  });
  await check("content: importantDates = calendar dates, each labelled tentative ({label,date} objects)", () => {
    const dates = ex.importantDates;
    assert.deepEqual(
      dates.map((d) => d.date.slice(0, 11)),
      ["03 Mar 2027", "23 Mar 2027", "18 Jul 2027"]
    );
    for (const d of dates) {
      assert.deepEqual(Object.keys(d).sort(), ["date", "label"]);
      assert.ok(d.date.includes(CAL), d.date);
    }
  });
  await check("content: faqItems are {question,answer} objects, no '|' (admin pair codec), English only, no Postponed", () => {
    assert.ok(ex.faqItems.length >= 5);
    for (const f of ex.faqItems) {
      assert.deepEqual(Object.keys(f).sort(), ["answer", "question"]);
      assert.ok(!f.question.includes("|") && !f.answer.includes("|"));
    }
    const all = JSON.stringify(ex);
    assert.ok(!/[ऀ-ॿ]/.test(all), "Devanagari text");
    assert.ok(!/postpon/i.test(all), "Postponed");
  });
}

// ---------------------------------------------------------------- HTTP
const BASE = (process.env.BASE_URL ?? "").replace(/\/+$/, "");
const SITE = (process.env.SITE ?? "https://mocktestseries.in").replace(/\/+$/, "");
const OTHER_HUBS = (process.env.OTHER_HUBS ?? "/exams/rajasthan-medical-officer,/exams/rajasthan-food-safety-officer").split(",").filter(Boolean);

async function get(path: string) {
  const res = await fetch(`${BASE}${path}`, { redirect: "manual", headers: { "user-agent": "Mozilla/5.0 (compatible; MTS-CMS-verify)" } });
  return { status: res.status, html: res.status === 200 ? await res.text() : "", location: res.headers.get("location") };
}
const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const robotsMeta = (html: string) => [...html.matchAll(/<meta name="robots" content="([^"]*)"/g)].map((m) => m[1]).join(",");
const canonical = (html: string) => html.match(/<link rel="canonical" href="([^"]*)"/)?.[1];

function assertIndexablePage(path: string, html: string) {
  assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1, "H1 count");
  assert.equal(canonical(html), `${SITE}${path}`, "canonical");
  assert.ok(!robotsMeta(html).includes("noindex"), "noindex");
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  assert.ok(blocks.length > 0, "no JSON-LD");
  assert.ok(!/isCorrect|correctOption|correctAnswer/.test(html), "answer data in HTML");
}

async function http() {
  console.log(`2. HTTP checks against ${BASE} (canonical origin ${SITE})`);
  const sitemap = (await get("/sitemap.xml")).html;
  const inSitemap = (p: string) => sitemap.includes(`<loc>${SITE}${p}</loc>`);

  await check(`${HUB}: 200, one H1, self-canonical, JSON-LD parses, admin SEO title, tentative dates shown`, async () => {
    const { status, html } = await get(HUB);
    assert.equal(status, 200);
    assertIndexablePage(HUB, html);
    assert.equal(decode(html.match(/<title>(.*?)<\/title>/)?.[1] ?? ""), content.exam.seoTitle);
    assert.ok(decode(html).includes(CAL), "calendar label missing");
    assert.ok(!/Postponed/i.test(html), "Postponed shown for CMS");
  });

  const wave1 = ["syllabus", "exam-pattern", "eligibility", "recruitment", "previous-year-papers", "previous-year-papers/2026", "question-bank"].map((p) => `${HUB}/${p}`);
  for (const path of wave1) {
    await check(`${path}: 200, one H1, self-canonical, indexable, in sitemap`, async () => {
      const { status, html } = await get(path);
      assert.equal(status, 200);
      assertIndexablePage(path, html);
      assert.ok(inSitemap(path), "not in sitemap");
    });
  }

  // Data-gated pages: the sitemap and the page must agree (≥3 indexable papers and ≥300 questions).
  for (const p of ["previous-year-paper-analysis", "subject-wise-weightage", "preparation-strategy"]) {
    const path = `${HUB}/${p}`;
    await check(`${path}: ${inSitemap(path) ? "listed → 200 indexable" : "not listed → 404"}`, async () => {
      const { status, html } = await get(path);
      if (inSitemap(path)) {
        assert.equal(status, 200);
        assertIndexablePage(path, html);
      } else assert.equal(status, 404);
    });
  }
  await check(`${HUB}/mock-test-series: noindex and out of sitemap until a live mock exists`, async () => {
    const path = `${HUB}/mock-test-series`;
    const { status, html } = await get(path);
    assert.equal(status, 200);
    if (inSitemap(path)) assert.ok(!robotsMeta(html).includes("noindex"));
    else assert.ok(robotsMeta(html).includes("noindex"), "indexable with no live mock");
  });
  for (const p of ["important-topics", "notification", "exam-date", "image-based-questions", "result", "cut-off", "previous-year-papers/2019", "previous-year-papers/abcd"]) {
    await check(`${HUB}/${p}: held → 404, not in sitemap`, async () => {
      assert.equal((await get(`${HUB}/${p}`)).status, 404);
      assert.ok(!inSitemap(`${HUB}/${p}`));
    });
  }
  await check(`${LEGACY} → 301 → ${HUB} (single hop)`, async () => {
    const r = await get(LEGACY);
    assert.equal(r.status, 301);
    const dest = new URL(r.location ?? "", `${BASE}/`).pathname;
    assert.equal(dest, HUB);
    assert.equal((await get(dest)).status, 200, "destination not 200");
  });
  await check("sitemap lists the hub, /exams and no private URLs", () => {
    assert.ok(inSitemap(HUB));
    assert.ok(inSitemap("/exams"));
    for (const bad of ["/admin", "/student", "/api"]) assert.ok(!sitemap.includes(`${SITE}${bad}`), bad);
  });
  await check("/exams links the CMS hub", async () => {
    const { status, html } = await get("/exams");
    assert.equal(status, 200);
    assert.ok(html.includes(`href="${HUB}"`));
  });
  for (const hub of OTHER_HUBS) {
    await check(`${hub}: still 200, self-canonical, in sitemap`, async () => {
      const { status, html } = await get(hub);
      assert.equal(status, 200);
      assert.equal(canonical(html), `${SITE}${hub}`);
      assert.ok(inSitemap(hub));
    });
  }
}

async function main() {
  await pure();
  if (BASE) await http();
  else console.log("2. HTTP checks skipped (set BASE_URL to run them against a running server).");
  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
