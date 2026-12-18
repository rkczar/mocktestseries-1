#!/usr/bin/env python3
"""OCR of ONE page with Indra OCR Tiny (run by lib/ai-import/tools.ts as a bounded child process, tool "indra").

Same input and output as ops/ocr/rapidocr_page.py, so the importer's layout and parser read both engines alike:
  --pdf FILE --page N [--dpi D]  or  --image FILE
  stdout: {engine, width, height, dpi, ink, rereads: 0, seconds, lines: [{text, score, box: [x0, y0, x1, y1]}]}
The page is rendered at the same dpi (and pixel cap) as RapidOCR, with pdfium (poppler took 4.5 s for a 300 ppi scan page, pdfium well under 1 s). Offline only: the models are read from
INDRA_OCR_MODEL_DIR (default /opt/mts-indra/models, the Apache-2.0 `tiny` variant); nothing is downloaded.
Printed Latin script only (no Hindi, no math): the importer falls back to RapidOCR / the vision path for the rest.
"""
import argparse
import importlib.util
import json
import os
import sys
import time

os.environ["HF_HUB_OFFLINE"] = "1"  # never reach the network, even if the model folder is incomplete
MODEL_DIR = os.environ.get("INDRA_OCR_MODEL_DIR", "/opt/mts-indra/models")

# The dpi cap is shared with the RapidOCR script, loaded by path (-I drops the script folder from sys.path).
_spec = importlib.util.spec_from_file_location("rapidocr_page", os.path.join(os.path.dirname(os.path.abspath(__file__)), "rapidocr_page.py"))
rp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rp)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pdf")
    ap.add_argument("--page", type=int, default=1)
    ap.add_argument("--dpi", type=int, default=200)
    ap.add_argument("--image")
    a = ap.parse_args()
    t0 = time.time()
    try:
        import cv2
        import indra_ocr
        from importlib.metadata import version

        if a.pdf:
            import pypdfium2 as pdfium

            dpi = rp.fit_dpi(a.pdf, a.page, a.dpi)
            doc = pdfium.PdfDocument(a.pdf)
            try:
                gray = doc[a.page - 1].render(scale=dpi / 72, grayscale=True).to_numpy()
            finally:
                doc.close()
            gray = gray[..., 0] if gray.ndim == 3 else gray
        elif a.image:
            dpi, gray = None, cv2.imread(a.image, cv2.IMREAD_GRAYSCALE)
        else:
            raise ValueError("--pdf or --image is required")
        if gray is None:
            raise ValueError("the page image could not be read")
        conv = indra_ocr.load(path=MODEL_DIR, variant="tiny", threads=1, mode="ocr")
        page = conv.ocr(gray)
        h, w = gray.shape
        lines = [{"text": l.text, "score": round(float(l.conf), 4), "box": [round(float(v), 1) for v in l.box]} for l in page.lines if l.text and l.text.strip()]
        out = {"engine": f"indra-ocr {version('indra-ocr')} tiny", "width": w, "height": h, "dpi": dpi, "ink": round(float((gray < 128).mean()), 5), "rereads": 0, "seconds": round(time.time() - t0, 2), "lines": lines}
    except Exception as e:  # reported to the importer, which then falls back to RapidOCR
        out = {"error": f"{type(e).__name__}: {e}"[:300]}
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    sys.exit(main())
