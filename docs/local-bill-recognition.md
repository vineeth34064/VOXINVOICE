# Local multilingual bill recognition

The backend defaults to Tesseract for bill recognition. The local Apex launcher
uses Tesseract for printed Kannada, Hindi and English. If the first read leaves
billing fields incomplete, the scanner also tries the local PaddleOCR model for
Latin-script handwriting and the fine-tuned Arjuna Kannada/English recognizer
when its model files are available. Arjuna may supply the draft if it extracts
more bill fields and recognizes Kannada in the buyer or item text. Its publisher
benchmarked it primarily on printed documents. Real handwritten Kannada remains
less reliable.

To use Gemini instead, add a Google AI Studio key to `apps/backend/.env` or to
the backend process environment, then restart the backend:

```dotenv
GEMINI_API_KEY=your_actual_key
BILL_VISION_PROVIDER=gemini
GEMINI_BILL_MODEL=gemini-3.5-flash-lite
```

Gemini receives bill images, including rendered PDF pages, when cloud scanning is authorized. The API key stays on the backend.
Free-tier scanning requires confirmation for each upload and is limited to public or fictional bills free of personal, confidential, or sensitive information. For private invoices, use a verified paid Gemini project with the business privacy policy enabled, or set `BILL_VISION_PROVIDER=ollama` for local bill scanning. [Gemini API terms](https://aistudio.google.com/docs/terms)

Gemini scans at a higher image resolution to read small text and native digits. VoxInvoice rechecks a written grand total when it differs from the sum of the extracted line amounts and flags any unresolved difference for review. [Gemini media resolution](https://aistudio.google.com/docs/media-resolution)

## Ollama option

The scanner uses Gemma 3 4B through Ollama on `127.0.0.1:11434`. There are no per-request API charges. The initial runtime/model download requires internet and several GB of disk space. Inference runs locally afterwards; performance depends on available RAM/GPU. Gemma is distributed under Google's Gemma terms.

Setup on Windows:

```powershell
winget install --id Ollama.Ollama --exact
ollama pull gemma3:4b
```

Start Ollama, restart the VOXINVOICE backend, and upload a clear PNG/JPEG/WebP bill. Model configuration in the backend environment:

For PDFs, install Poppler on the backend host and ensure `pdfinfo` and `pdftoppm` are on its PATH. The scanner processes PDFs of up to five pages. Pages are rendered in memory before being sent to the same local model.

```dotenv
BILL_VISION_MODEL=gemma3:4b
BILL_VISION_TIMEOUT_MS=180000
```

The model automatically handles mixed scripts; names remain in the original language. Kannada and other Indic digits are normalized for calculations. Readable item names, quantities, units, per-unit prices, customer name and place populate the existing fields. Raw transcription preserves other visible details. Missing/uncertain fields remain blank. The current invoice editor does not have dedicated fields for every possible document attribute (for example, a handwritten payment note).

Language coverage does not guarantee every handwritten word will be recognized. Evaluate real Kannada bills before business use. Use sharp, upright photos with all four corners visible. Review all extracted values; fill in GST from verified master data where absent. The scanner no longer assumes 5% GST in image extraction or re-parsed text.

## Historical local recognition validation

On the Apex PC, the Kannada route was tested on 30 Kannada RESPIN read-speech clips, including six Dharwad and six Gulbarga clips. The scores include substitutions, deletions and insertions against the reference text. Punctuation and zero-width joiners were ignored. Latency is warm recognition time for each clip with a loaded worker.

| Test | Hima | SraVaani INT8 |
| --- | ---: | ---: |
| Word error rate, all 30 clips | 22.0% | 21.6% |
| Word error rate, 12 Dharwad and Gulbarga clips | 43.6% | 37.6% |
| Median time, all 30 clips | 1.06 s | 0.76 s |

The same 30 clips scored 22.4% word error with Hima Auto-detect, 21.6% with the Kannada-only Vaani FastConformer INT8, and 35.3% with Koyal Kannada INT8. On the 12 Dharwad and Gulbarga clips those models scored 44.6%, 41.6%, and 62.4% respectively. These local speech models were evaluated before VoxInvoice switched to Sarvam. The clips contain read agriculture and banking language, so the scores do not establish accuracy at the billing counter. Some clips may overlap the publishers' training data. [RESPIN corpus](https://spiredatasets.ee.iisc.ac.in/respincorpus) · [Dialect definitions](https://github.com/labspire/respin_did_interspeech25) · [SraVaani](https://vaani.iisc.ac.in/models/sravaani) · [Vaani FastConformer ONNX](https://huggingface.co/OpenVoiceOS/artpark-iisc-vaani-fastconformer-kn-onnx) · [Koyal ONNX](https://huggingface.co/adalat-ai/koyal-kn-120m-1.0-onnx)

On 34 public IIIT-H Kannada handwritten word crops, Arjuna returned 5 exact words with 30.2% character error, compared with 3 exact words and 53.3% character error for a Kannada PaddleOCR recognition candidate. These are word crops. Full pages also depend on detecting the text and preserving reading order. On the supplied English bill photo, the scanner matched 12 of 12 scored buyer, place, date and item/amount fields. Across that photo and its darkened and compressed variants it matched 34 of 36 fields. The seller spelling was checked separately and did not match. The compressed version missed a date and one product name. A broad handwriting accuracy target cannot be inferred from variants of one photo. [IIIT-H Kannada handwriting dataset](https://ilocr.iiit.ac.in/dataset/19/)

Review the original scan and all invoice fields before issuing. The provider's output is a candidate transcription and may contain incorrectly read names, product labels or digits.

References: https://deepmind.google/models/gemma/gemma-3/ ; https://ollama.com/library/gemma3 ; https://docs.ollama.com/api/chat
