# Existing OCR infrastructure audit

Date: 2026-12-18. Scope: UNIVERSAL (the importer is shared server code in `web/lib/ai-import/`). Read-only audit; nothing was removed.
Host: 2 vCPU, 7.6 GB RAM (about 4 GB free), no swap, 30 GB disk free.

## Components

| # | Component | Version | Source | Location | Used? | Verdict |
|---|---|---|---|---|---|---|
| 1 | RapidOCR (PP-OCRv6 small det + rec, mobile v2 cls), ONNX | rapidocr 3.10.0, onnxruntime 1.31.1, opencv-headless 4.10.0.84 | github.com/RapidAI/RapidOCR | `/opt/mts-ocr/venv` (353 MB), run by `web/ops/ocr/rapidocr_page.py` | YES: every scanned, non-bilingual PDF page and image | RETAIN (primary) |
| 2 | Production OCR adapter | repo | `web/ops/ocr/rapidocr_page.py` (245 lines) | child process via `lib/ai-import/tools.ts` (`runTool("ocr")`, 240 s, 2 GB, 16 MB output) | YES | RETAIN. It adds 400-dpi re-reads of lines below 0.90 confidence, label recovery and watermark lightening |
| 3 | Poppler | 24.02.0 | system package | `/usr/bin/pdftoppm, pdfinfo, pdftotext, pdftohtml, pdfimages` | YES: rendering, text layer with positions, embedded images | RETAIN |
| 4 | Tesseract | — | — | `tools.ts:19` names `/usr/bin/tesseract`, but the binary is not installed and nothing calls it | NO | Dead config entry. Remove the entry later (cosmetic) |
| 5 | Paid vision reader (OpenRouter) | — | `lib/ai-import/reference-ocr.ts`, `process.ts` extract path | OpenRouter gateway | YES: bilingual papers, pages local OCR cannot read, reference papers (Price → Confirm) | RETAIN |
| 6 | Paddle bench venv (paddleocr, PP-StructureV3) | — | — | `/root/mts-scratch/ocr-bench` (benchmark of 2026-11-04) | NO, and already deleted | — |

## Pipeline capabilities (importer modules)

| Capability | Where | Status / limits |
|---|---|---|
| PDF rendering | poppler `pdftoppm` 200 dpi (`ocr.ts OCR_DPI`), `fit_dpi` caps 40 MP | OK |
| Text-layer detection | `process.ts` (`textChars < 80` = scanned), `pdf.ts` positions | OK. Vector-outline PDFs (RUHS 2016) go to OCR |
| Preprocessing | `rapidocr_page.py strip_watermark` (colored watermark), coordinate-space deskew (`ocr-layout.ts skewDegrees`) | No denoise or binarization. The page image is never altered |
| Layout / reading order | `ocr-layout.ts`: gutter (2 columns), furniture, table label anchoring, column separation | Heuristic. Reading order caused most real-paper misses (Nov audit) |
| Tables | `table-detect.ts` (aligned-cell rows; option rows excluded) | Left-aligned text tables only. No cell structure from OCR |
| Hindi / Devanagari | None locally: PP-OCRv6 has no Devanagari. `process.ts:295-299` sends bilingual papers to the paid vision model | GAP |
| Bilingual pairing | `bilingual.ts`, `script-text.ts` (Hindi stored in `hi`, transcribed, never translated) | AI path only |
| Math / formula | `formula-check.ts` (detects LaTeX escape damage), `fidelity.ts` (numbers, signs, exponents) | Detection only. No local math-to-LaTeX |
| Handwriting | none | Not needed for printed papers |
| Confidence | line `score` from RapidOCR, re-read below 0.90 (`LOW`), `OCR_REVIEW_BELOW` 0.9 → `OCR_UNCERTAIN` review flag | OK. Flagged 2/2 real misreads on RUHS |
| Q-number / option-label recovery | `recover_labels` (python), `local-parse.ts` (number formats, "Option A"), `paper-reconciliation.ts` | OK |
| Validation / reconciliation | `quality.ts` completeness gate, `paper-reconciliation.ts`, `reading-checks.ts`, `fidelity.ts`, `key-check.ts` | OK |
| Page outcomes / recovery | `ocr-page.ts` outcomes (OCR, BLANK_VERIFIED, INSTRUCTIONS, NO_QUESTIONS, NEEDS_REVIEW); `failure.ts`, `health.ts` | OK |
| Kill switch | `AI_IMPORT_OCR=off` or move `/opt/mts-ocr` | OK |
| Other formats | `docx.ts`, `markdown.ts`, CSV, `pdf-local.ts` (digital PDF, figure mapping) | Local, exact. OCR not involved |

## Skills and agent instructions

| Item | Location | OCR content |
|---|---|---|
| `cms-ocr-quality` | `~/.claude/skills/cms-ocr-quality/SKILL.md` | Verified error patterns and owner rules for previous-year-paper OCR and import. The only OCR skill; no duplicate |
| Agent map | `~/.claude/docs/mocktestseries-agency/MOCKTESTSERIES-AGENT-MAP.md` | Routes OCR work |

## Regression suite (reused for this evaluation)

`web/scripts/verify-ai-import-ocr.ts`:
- A: pure rules.
- B: real papers compared with verified truth. Supports a per-page OCR cache (`AI_IMPORT_OCR_CACHE`), so any engine that writes the `OcrPage` JSON shape can be scored by the same end-to-end code: layout, parser, options, numbering.
- C: worker on a scratch database.

Truth files: `/root/mts-evidence/importer-ocr-audit-20261104/data/gt-*.json`.
- Verified: RUHS 2016 (100 questions), CMS 2025 P I (119) and P II (120).
- Unverified: CMS 2013 (DOCX transcription).

## Findings

1. RapidOCR is the only local OCR engine. It is pinned, offline (models in the wheel) and has a kill switch.
2. The largest functional gap is Hindi. Bilingual papers bypass local OCR and cost paid vision calls.
3. In November the main accuracy losses came from reading order and layout, not from misread characters.
4. The Tesseract entry is unused and the binary is not installed.
5. No NEET PG, INI-CET or FMGE papers and no Hindi scans are in the vault (79 files; every PDF text layer has 0 Devanagari characters).
