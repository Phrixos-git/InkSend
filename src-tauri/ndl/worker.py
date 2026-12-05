"""NDLOCR-Lite worker for InkSend.

Loads the detector and recognizers once, then reads one image path per line
from stdin and writes one JSON line per image to stdout: {"text": ...} or
{"error": ...}. Everything the library prints goes to stderr so stdout stays
clean. Models are downloaded to ~/.cache/ndlocr-lite/models/v2 on first use.
"""

import contextlib
import json
import sys
from pathlib import Path
from types import SimpleNamespace

OUT = sys.stdout


def reply(obj):
    OUT.write(json.dumps(obj, ensure_ascii=False) + "\n")
    OUT.flush()


def load():
    import ocr
    from model_download import MODELS, resolve_model_paths

    base = Path(ocr.__file__).resolve().parent
    args = SimpleNamespace(
        det_classes=str(base / "config" / "ndl.yaml"),
        rec_classes=str(base / "config" / "NDLmoji.yaml"),
        det_score_threshold=0.2,
        det_conf_threshold=0.25,
        det_iou_threshold=0.2,
        det_overlap_threshold=0.9,
        device="cpu",
        enable_tcy=False,
        **{option: None for option in MODELS},
    )
    resolve_model_paths(args, base / "model")
    detector = ocr.get_detector(args)
    rec100 = ocr.get_recognizer(args)
    rec30 = ocr.get_recognizer(args, weights_path=args.rec_weights30)
    rec50 = ocr.get_recognizer(args, weights_path=args.rec_weights50)
    return ocr, detector, rec30, rec50, rec100


def read_image(path):
    import numpy as np
    from PIL import Image

    image = Image.open(path).convert("RGBA")
    white = Image.new("RGBA", image.size, (255, 255, 255, 255))
    return np.array(Image.alpha_composite(white, image).convert("RGB"))


def main():
    with contextlib.redirect_stdout(sys.stderr):
        try:
            ocr, detector, rec30, rec50, rec100 = load()
        except Exception as error:  # noqa: BLE001 - report any start-up failure
            reply({"error": f"NDLOCR-Lite を準備できませんでした: {error}"})
            return 1

    for line in sys.stdin:
        path = line.strip()
        if not path:
            continue
        with contextlib.redirect_stdout(sys.stderr):
            try:
                result = ocr._run_ocr_on_image_array(
                    detector, rec30, rec50, rec100,
                    inputname=Path(path).name,
                    img=read_image(path),
                    outputpath="",
                )
                answer = {"text": result["text"]}
            except Exception as error:  # noqa: BLE001 - keep serving later images
                answer = {"error": f"NDLOCR-Lite で読み取れませんでした: {error}"}
        reply(answer)
    return 0


if __name__ == "__main__":
    sys.exit(main())
