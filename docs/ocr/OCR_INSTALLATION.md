# MTS Hybrid OCR: installation (Indra OCR Tiny + RapidOCR)

Both engines run locally as bounded child processes (`web/lib/ai-import/tools.ts`); no OCR call leaves the server.
AI verification of OCR output stays on the OpenRouter gateway.

| Engine | Role | Python | Models |
|---|---|---|---|
| Indra OCR Tiny 1.3.1 (Apache-2.0) | primary | `/opt/mts-indra/venv` (3.12) | `/opt/mts-indra/models` (~1 MB, checksums in `/opt/mts-indra/models.sha256`) |
| RapidOCR 3.10 PP-OCRv6 | fallback / second reading | `/opt/mts-ocr/venv` | in the venv's `rapidocr/models` |
| RapidOCR PP-OCRv5 Devanagari | `rapidocr_page.py --lang devanagari` (not yet used by the importer) | same | `devanagari_PP-OCRv5_rec_mobile.onnx`, same folder |

Never install the Indra `default` variant: its weights are under a modified OpenRAIL-M licence (INDRA_OCR_COMPARISON.md).

## Install (new server only; this server already has both)

```bash
python3.12 -m venv /opt/mts-indra/venv
/opt/mts-indra/venv/bin/pip install --no-deps -r web/ops/ocr/indra-requirements.txt
# copy /opt/mts-indra/models from an installed server, then:
(cd /opt/mts-indra/models && sha256sum -c ../models.sha256)
```

## Check

```bash
cd web
/opt/mts-indra/venv/bin/python -I ops/ocr/indra_page.py --image <page.png>       # JSON lines, engine "indra-ocr 1.3.1 tiny"
/opt/mts-ocr/venv/bin/python -I ops/ocr/rapidocr_page.py --image <page.png>      # RapidOCR
NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-ai-import-ocr.ts A # routing + reconciliation rules
```

## Switches

- `AI_IMPORT_OCR_ENGINE=rapidocr`: RapidOCR only (rollback without a code change).
- `AI_IMPORT_INDRA_PYTHON` / `AI_IMPORT_OCR_PYTHON`: absolute interpreter paths.
- `AI_IMPORT_OCR=off`: no local OCR.
