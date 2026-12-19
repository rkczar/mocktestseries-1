# Book PDF pilot — learnings (Dermatology, 2026-12-19)

The Bulk PDF Sorter imports one subject of a large previous-year-question book at a time through the existing AI
Question Importer. This page records what the Dermatology pilot (book "CoreBTR PYQS All Volumes", PDF pages 3–30)
taught, so the remaining 26 subjects do not repeat its mistakes.

Code: `web/lib/ai-import/book.ts` (job creation, book pass), `web/lib/ai-import/book-structure.ts` (pure layout logic,
unit-tested by `web/scripts/verify-book-structure.ts`), `web/scripts/book-subject-import.ts` (manifest CLI), image
versions in `web/lib/ai-import/review.ts` (tested by `web/scripts/verify-figure-versions.ts`).
Manifest: `docs/AI_IMPORTER/book-manifest-corebtr-pyqs.json` (27 subjects, page ranges checked against the PDF).

## 1. The book

- 1,043 pages, 319 MB, stored once in the private Original Paper Vault (`VaultDocument`, SHA-256 checked).
- Pages are phone-style scans at **121 dpi** (1074 × 1500 px); pages 345–724 also carry a text layer.
- Two columns. Questions are grouped by exam session, newest first, under printed headings such as
  `INICET NOV 2025`, `NEET PG 2024`, `FMGE JULY 2025`. Numbering restarts at Q1 in every session.
- Every question is followed by `Answer. X. …` and `Solution: #ZVrecommended` (the tag is the publisher's and is removed),
  then a long solution with tables and pictures. Solutions often hold pictures and tables that look like questions.
- The book has no topic headings; topics come from the exam taxonomy (15 Dermatology topics, no sub-topics exist).

## 2. OCR and extraction

- The existing Hybrid OCR is used unchanged: Indra OCR Tiny first, RapidOCR as fallback (17 / 11 pages in the pilot).
  Pages the local reading cannot settle go to the AI page reader (deepseek-v4-flash vision via OpenRouter).
- OCR runs at 200 dpi; its lines (text + pixel box) are stored on `AiImportPage.ocrLines` and drive the book pass.
- A subject is cut from the master PDF with `pdfseparate` / `pdfunite` (no re-encoding). Job page *n* is master page
  *n + pdfStart − 1*; every question keeps `book.masterPages`.

## 3. Book pass (runs after answer keys, before validation; book jobs only)

1. **Reading order**: page → column → top. Each page is tested for two columns (a gutter in the middle band that
   ≤ 10 % of text lines cross, ≥ 20 % of lines on each side); single-column pages are read top to bottom.
2. **Sessions**: a short line matching a heading (`INI-?CET|NEET PG|FMGE|AIIMS` + month + 2/4-digit year) sets the
   session for every question after it. Each question stores `book.session / exam / examId / year / headingPage`.
   The job's exam only holds the job; it is never used as the question's exam.
3. **Questions are located** by the first 22–40 normalized characters of their text (also the next page).
4. **Answers**: the next `Answer. X` line after a question belongs to it. It only fills an EMPTY printed answer;
   a different answer is kept and flagged (`BOOK_ANSWER_CONFLICT`).
5. **Not a question**: an unnumbered item located after the previous question's answer line that does not read like a
   question is solution/table text (`BOOK_NOT_A_QUESTION`). If it holds a printed `Qn.` whose question exists nowhere
   else it is a **mixed item**: the text before `Qn.` is removed (kept as `book.original.stem`) and the item is flagged
   (`BOOK_MIXED_ITEM`). Options-only items are also "not a question".
6. **Numbers**: a number set aside as "read twice" is restored when the other copy is in a different session; a page
   header read in front of `Q4.` is split off (`BOOK_TEXT_SPLIT`). A question whose first words are cut off in the scan
   is flagged `BOOK_START_MISSING`; one with no number left is `BOOK_UNNUMBERED`.
7. **Missing questions**: an `Answer.` line with no open question above it is logged as `BOOK_MISSING_QUESTION`
   with its master page.
8. **Explanations**: the explanation's first words must lie after its own question's start and before the next one.
9. **List order** = source order (`orderIndex`); the extraction's order is kept as `book.originalOrder`; the internal
   section id (`S2#4@p5`) is kept as `book.internalId` and shown only as technical detail.

## 4. Images

- The AI page reader returns **no figure boxes** for scanned book pages (all 13 AI-read Dermatology pages had 0
  figures). The book pass therefore finds pictures on every page by ink with no OCR text (`imageRegions`, as the local
  reader does) and cuts them from the original scan.
- Ink areas that are really text or tables are not cut: OCR text covers ≥ 4 % with ≥ 3 lines, flat grey tone
  (stdev < 65) and no colour. Measured: 8/8 table/text areas caught, 0/22 pictures lost. Re-measure on the first pages
  of each new subject (thresholds come from one subject).
- **Ownership by layout**: a picture between a question's start and its `Answer.` line is that question's image; a
  picture after the answer line is an **explanation picture** (`owner = EXPLANATION`): kept and visible in review,
  never shown with the question (it often gives the answer away). Admin-confirmed figures are never moved; every move
  keeps the previous state in `box.book.before`.
- A thin wide strip (w/h > 5) is flagged as a probable text strip.
- Crops are already at the scan's native resolution; the blur is the 121-dpi source. Rendering at a higher dpi does not
  add detail. Available fixes, all kept as separate versions with history and restore:
  - **Enhance (no AI)**: 2× Lanczos + light unsharp mask. Adds no detail; safe.
  - **Renew Image (AI)**: the original is sent as `input_references` to an approved image model through the OpenRouter
    Images API (feature `importer_image_renew`, budget-checked, ledgered). In the pilot the result was sharper but the
    model redrew the lesion pattern and changed a cut caption ("…lmologic" → "…mologic"). A renewed image is always
    marked AI-generated and must be compared and accepted by an administrator; the original is never overwritten.
  - **Upload New Image** (preview first), **Remove Image** (kept, restorable), **Adjust crop** (from the scan).

## 5. Topic classification

- Topics are linked per exam through `ExamTopic`. A scratch test database must copy `ExamTopic` (and `ExamSubTopic`),
  or every question comes back "no topics configured" (a pilot test-setup mistake, not a code bug).
- Result: 62/62 with a topic, 37 at ≥ 90 % confidence. No sub-topics exist for Dermatology.

## 6. Measurements (Dermatology, 28 pages)

| | First pilot | After fixes |
|---|---|---|
| Exam/session tags | 0 (job exam for all) | 61/62 (10 sessions) |
| Printed answers | 35/62 | 62/62 (1 conflict flagged) |
| "Number read twice" | 10 | 0 |
| Non-questions flagged | 0 | 4 (+1 mixed item split) |
| Explanations under their own question | not checked | 44 confirmed, 0 misplaced |
| Images | 27; 11 missing, 11 uncertain | 49 (+22 found); 1 missing (on a non-question), 0 uncertain; 15 explanation pictures |
| Time | 14 m 40 s | ≈ 14.5 min + 20 s book pass |
| AI cost | ₹2.16 | ₹2.34 (incl. two re-classify runs); one AI image renewal $0.009 |

## 7. Bugs found and fixed

- `confirmJob` rebuilt the job config and dropped `book`, so the book pass silently did nothing. Config now keeps
  `book` through confirm and reset.
- A mixed item was decided after the layout walk, so pictures after it went to the previous question. Decided during
  the walk now.
- Free verify model (gemma) rate limit (HTTP 429) paused the job in validation; Resume continued without re-reading
  or re-charging pages.

## 8. Known limits

- **Question Bank import of book questions is per printed session**: approved questions are grouped by exam + year +
  session and each group is its own import run, so every question keeps its own exam and year; the session label
  ("INI-CET Nov 2024") is stored as the question's paper code. Book questions always go in as **drafts** (publishing
  is a later Question Bank decision); a question with no session found is not imported; Force to Publish refuses them.
- Answers printed in the book are not an official key: an administrator confirms each answer before approval
  (owner decision 2026-11-05, unchanged).

- Questions whose start is cut off in the scan (master p. 27: two questions) cannot be recovered from this PDF; one of
  them was not extracted at all and is reported by its answer line. Type them from another copy or leave them out.
- A chart spanning both columns is split by the column rule (p. 23: left half went to the previous question's
  explanation). Explanation pictures are never shown to students, so this affects review only.
- Image-text thresholds and heading patterns were measured on one subject.
- Pages with a text layer (master 345–724) must be checked: the book pass needs `ocrLines` with positions. Run 3 pages
  of Microbiology first and confirm sessions, answers and pictures before the whole subject.
- Explanation pictures are not yet carried into the Question Bank explanation.

## 9. Workflow for the remaining 26 subjects

1. Per subject: `npx tsx scripts/book-subject-import.ts docs/AI_IMPORTER/book-manifest-corebtr-pyqs.json "<Subject>" <adminId>`
   creates the job (analysis only). Check the cost, then confirm in Admin → AI Question Importer.
2. Watch the job page; a rate-limit pause is resumed with Retry (finished pages are not re-read or re-charged).
3. Review in Review Exceptions (source order, session and master page beside each question). Work the BOOK_* flags
   first, then images (Explanation pictures, Enhance / Renew / Upload), then answers.
4. Nothing is imported or published automatically; drafts stay admin-only until a separate Question Bank approval.
5. Start with the smallest subjects (Immunology 10 pages, Anesthesia 12, Rheumatology 12) to re-measure the image and
   heading rules, then the text-layer subjects after the 3-page check.
