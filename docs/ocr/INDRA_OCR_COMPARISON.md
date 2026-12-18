# Indra OCR: technical and licence audit

Source: github.com/datalab-to/indra at commit `94bc666` (2026-12-16), package `indra-ocr==1.3.1`.
It was evaluated in an isolated scratch venv (`/root/mts-scratch/indra-eval/venv`, 334 MB) with its models cached in `/root/mts-scratch/indra-eval/hf` (111 MB). The production OCR venv was not touched.

## What it is

- CPU OCR pipeline on ONNX Runtime 1.32, OpenCV 5.1 and pypdfium2. No PyTorch, no GPU.
- Stages: line detection, a CTC recognizer per script group, layout blocks with reading order, orientation and skew, tables (HTML with spans), and math to LaTeX.
- Output: markdown, text, or JSON with line boxes and confidences, block labels and per-stage timings. Word boxes are optional.
- Modes: `auto` uses the PDF text layer where it passes Indra's checks and OCRs the rest; `ocr`; `text`.
- Models are downloaded from Hugging Face on first run and pinned per package version. Offline use is possible with `HF_HUB_OFFLINE=1` or `--model-dir`. There are no network calls at run time once the models are cached.
- Variants:
  - `default` (about 114 MB): 80+ languages including Devanagari (`rec_world.onnx`), handwriting, math.
  - `tiny` (under 1 MB): printed Latin script only, plus layout, order and tables. No Hindi and no math.

## Licences (checked separately)

| Part | Licence | Commercial use by MockTestSeries |
|---|---|---|
| `indra-ocr` code | Apache 2.0 | Free |
| `tiny` weights (`datalab-to/indra-tiny` v1) | Apache 2.0 | Free |
| `default` weights (`datalab-to/indra-ocr` v1.2.0) | Modified OpenRAIL-M (`MODEL_LICENSE`) | Conditional. See below |

The `default` weights come with these conditions:
- **Commercial thresholds (Attachment A §2a–b).** No commercial use if the entity had more than USD 5M gross revenue in the prior year or has raised more than USD 5M in funding. Personal and research use are exempt.
- **Competition clause (§2c).** No use at all if the entity offers any product or service that competes with Datalab. Datalab sells document parsing and OCR. A mock-test platform does not compete today, but an OCR or "upload your paper" service for third parties could.
- **Share-alike on Output (§8).** The licence must be applied "to the Output and any derivatives". Read literally, question text produced by the default models would carry OpenRAIL-M use restrictions into the Question Bank.
- **Attribution for Output (§7).** Credit, a link and a copy of the licence are required "in connection with any Output".
- **Remote restriction (§9).** The licensor reserves the right to restrict usage and to update the model.

**Verdict:**
- `tiny` is licence-clean.
- `default`, which is the only variant that reads Hindi and math, needs an owner or legal decision before production use. The Output share-alike and attribution clauses matter for a commercial question bank even below the USD 5M threshold.
- This evaluation is research use, which the licence allows.

## Published claims (vendor numbers, not ours)

- OmniParseBench 1.2.0 headline: 78.9 with math, 71.6 without. Layout scores 92–93.
- Devanagari on OmniParseBench: 69.6, from only 23 tests.
- Throughput claim: about 1.5 pages/s per core.

Our own numbers on our papers are in [OCR_BENCHMARK_REPORT.md](OCR_BENCHMARK_REPORT.md).
