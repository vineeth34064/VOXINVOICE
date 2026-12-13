import json
import math
import re
import sys
from pathlib import Path

runtime = Path(sys.argv[1]).resolve(strict=True)
models = Path(sys.argv[2]).resolve(strict=True)
sys.path.append(str(runtime))

import cv2
import numpy as np
import onnxruntime as ort
import yaml


def load_model(directory, options):
    return ort.InferenceSession(directory / 'inference.onnx', options, providers=['CPUExecutionProvider'])


def recognize(image, model, alphabet):
    height, width = image.shape[:2]
    resized_width = min(960, max(32, math.ceil(width / height * 6) * 8))
    pixels = cv2.resize(image, (resized_width, 48)).astype(np.float32)
    scores = model.run(None, {'x': ((pixels / 127.5 - 1).transpose(2, 0, 1))[None]})[0][0]
    best = scores.argmax(axis=1)
    letters = [(index, alphabet[key]) for index, key in enumerate(best)
               if key and (not index or key != best[index - 1])]
    text = ''.join(value for _, value in letters).strip()
    # Preserve a wide gap between one isolated leading mark and a number.
    # The parser can use the other amounts to verify whether it is a total.
    if len(text) >= 4 and text.isascii() and text.isdigit() and len(letters) == len(text):
        gaps = np.diff([index for index, _ in letters])
        if gaps[0] >= max(4, np.median(gaps[1:]) * 1.45):
            text = text[0] + ' ' + text[1:]
    return text


def text_boxes(image, detector, max_side):
    height, width = image.shape[:2]
    scale = max_side / max(width, height)
    dw, dh = (max(32, round(size * scale / 32) * 32) for size in (width, height))
    pixels = cv2.resize(image, (dw, dh)).astype(np.float32) / 255
    pixels -= np.array([0.485, 0.456, 0.406], dtype=np.float32)
    pixels /= np.array([0.229, 0.224, 0.225], dtype=np.float32)
    scores = detector.run(None, {'x': pixels.transpose(2, 0, 1)[None]})[0].squeeze()
    _, _, boxes, _ = cv2.connectedComponentsWithStats((scores > 0.22).astype(np.uint8), connectivity=4)
    result = []
    for x, y, box_width, box_height, _ in boxes[1:]:
        if box_width < 12 or box_height < 7:
            continue
        left, right = int(x * width / dw), int((x + box_width) * width / dw)
        top, bottom = int(y * height / dh), int((y + box_height) * height / dh)
        if right - left >= 17 and bottom - top >= 8:
            result.append((left, top, right, bottom))
    return sorted(result, key=lambda box: ((box[1] + box[3]) / 2, box[0]))[:125]


def read_rows(image, boxes, read):
    height, width = image.shape[:2]
    rows = []
    for left, top, right, bottom in boxes:
        box_height = bottom - top
        center = (top + bottom) / 2
        row = rows[-1] if rows and abs(rows[-1][0] - center) <= min(rows[-1][1], box_height) * 0.56 else None
        if row is None:
            row = (center, box_height, [])
            rows.append(row)
        pad_y = max(5, round(box_height * 0.24))
        variants = []
        for pad_x in (4, max(5, round(box_height * 0.52))):
            crop = image[max(0, top - pad_y):min(height, bottom + pad_y), max(0, left - pad_x):min(width, right + pad_x)]
            variants.append(read(crop))
        row[2].append((left, variants))
    readings = [[' '.join(values[variant] for _, values in sorted(row[2]) if values[variant])
                 for row in rows] for variant in range(2)]
    # Use the narrow crop when wider margins damage a leading quantity, and
    # use the wider crop when it preserves the final letters of a name.
    measured = re.compile(r'^\d+(?:\.\d+)?\s*(?:kg|kgs|bags?|pcs|nos|ltr|bottles?|packets?)\b', re.I)
    preferred = [narrow if measured.match(narrow) and not measured.match(wide) else wide
                 for narrow, wide in zip(*readings)]
    return ['\n'.join(lines) for lines in (preferred, *readings)]


def read_arjuna(image, options, directory):
    detector = load_model(directory / 'models' / 'det', options)
    rec_dir = directory / 'models' / 'rec'
    recognizer = ort.InferenceSession(rec_dir / 'kanen_rec_e5.onnx', options, providers=['CPUExecutionProvider'])
    alphabet = [''] + json.loads((rec_dir / 'charset.json').read_text(encoding='utf-8'))

    def read(crop):
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        height, width = gray.shape
        resized_width = min(1280, max(8, round(width * 32 / height)))
        buckets = (32, 48, 64, 96, 128, 192, 256, 320, 384, 512, 768, 1024, 1280)
        bucket_width = next(size for size in buckets if size >= resized_width)
        interpolation = cv2.INTER_AREA if height > 32 else cv2.INTER_LINEAR
        resized = cv2.resize(gray, (resized_width, 32), interpolation=interpolation)
        pixels = np.ones((1, 3, 32, bucket_width), dtype=np.float32)
        pixels[0, :, :, :resized_width] = resized.astype(np.float32) / 127.5 - 1
        best = recognizer.run(None, {'image': pixels})[0][0].argmax(axis=1)
        return ''.join(alphabet[key] for index, key in enumerate(best)
                       if key and (not index or key != best[index - 1])).strip()

    return read_rows(image, text_boxes(image, detector, 1280), read)


def main():
    raw = sys.stdin.buffer.read(14 * 1024 * 1024 + 1)
    if not raw or len(raw) > 14 * 1024 * 1024:
        raise ValueError('Unsupported input size')
    image = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError('Invalid bill image')
    cv2.setNumThreads(1)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    rec_dir = models / 'PP-OCRv6_small_rec_onnx'
    detector = load_model(models / 'PP-OCRv6_small_det_onnx', options)
    recognizer = load_model(rec_dir, options)
    config = yaml.safe_load((rec_dir / 'inference.yml').read_text(encoding='utf-8'))
    alphabet = [''] + config['PostProcess']['character_dict'] + [' ']
    candidates = []
    for size in (1536, 1024):
        candidates.extend(read_rows(image, text_boxes(image, detector, size), lambda crop: recognize(crop, recognizer, alphabet)))
    arjuna = []
    if len(sys.argv) > 3:
        try:
            arjuna = read_arjuna(image, options, Path(sys.argv[3]))
        except Exception as error:
            # The optional Kannada recognizer must leave the Paddle results available.
            print(f'Arjuna recognition failed: {type(error).__name__}', file=sys.stderr)
    print(json.dumps({'paddle': candidates, 'arjuna': arjuna}))


if __name__ == '__main__':
    main()
