import { stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError, ErrorCodes } from '@voxinvoice/shared';
import sharp from 'sharp';
import { createWorker, PSM } from 'tesseract.js';
import { env } from '../config/env.js';

const languages = ['kan', 'hin', 'eng'];
const glmModel = 'glm-ocr:q8_0';
let scanning = false;
let handwritingInProgress = false;

export async function recognizeLocalHandwriting(image: Buffer): Promise<{ paddle: string[]; arjuna: string[] }> {
  const { HIMA_PYTHON: python, BILL_PADDLE_MODEL_DIR: models, BILL_PADDLE_RUNTIME_DIR: runtime, BILL_ARJUNA_MODEL_DIR: arjuna } = env;
  const unavailable = { paddle: [], arjuna: [] };
  if (!python || !models || !runtime || ![python, models, runtime].every(isAbsolute) || handwritingInProgress) return unavailable;
  handwritingInProgress = true;
  try {
    const page = await sharp(image, { limitInputPixels: 24_000_000, failOn: 'error' }).rotate().flatten({ background: 'white' })
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    const workerPath = fileURLToPath(new URL('../../bin/bill-paddle-worker.py', import.meta.url));
    const systemKeys = ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP'];
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(python, ['-I', workerPath, runtime, models, ...(arjuna && isAbsolute(arjuna) ? [arjuna] : [])], {
        env: Object.fromEntries(systemKeys.map(key => [key, process.env[key]])),
        windowsHide: true, signal: AbortSignal.timeout(25_000),
      });
      const parts: Buffer[] = [];
      let total = 0;
      child.stdout.on('data', (part: Buffer) => {
        total += part.length;
        if (total > 196_000) child.kill();
        else parts.push(part);
      });
      child.stderr.resume();
      child.stdin.on('error', reject);
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve(Buffer.concat(parts).toString('utf-8')) : reject(new Error('Handwriting OCR failed')));
      child.stdin.end(page);
    });
    const candidates = JSON.parse(output) as { paddle?: unknown; arjuna?: unknown };
    const readings = (values: unknown, count: number) => Array.isArray(values)
      ? values.filter((text): text is string => typeof text === 'string').slice(0, count) : [];
    return { paddle: readings(candidates.paddle, 6), arjuna: readings(candidates.arjuna, 3) };
  } catch {
    return unavailable;
  } finally {
    handwritingInProgress = false;
  }
}

export async function readLocalBillText(image: Buffer, provider: 'tesseract' | 'glm-ocr', correlationId: string): Promise<string[]> {
  const error = (userMessage: string, httpStatus = 503) => new AppError({
    errorCode: ErrorCodes.VALIDATION_FAILED, category: 'INTEGRATION', correlationId, httpStatus,
    retryEligible: httpStatus === 429 || httpStatus === 503, userMessage,
    recommendedAction: 'Retry with a clear, upright image or enter the written details using Re-parse text.',
  });
  if (scanning) throw error('Local bill recognition is busy. Please try again shortly.', 429);
  scanning = true;
  try {
    let page: Buffer;
    try {
      const input = sharp(image, { limitInputPixels: 24_000_000, failOn: 'error' });
      const { width, height } = await input.metadata();
      page = await input.rotate().flatten({ background: 'white' })
        .resize({ width: 1900, height: 2500, fit: 'inside', withoutEnlargement: Math.max(width, height) >= 1500 })
        .png().toBuffer();
    } catch {
      throw error('Could not read the bill image. Upload a valid photo under 24 megapixels.', 422);
    }

    if (provider === 'glm-ocr') {
      let response: Response;
      try {
        response = await fetch('http://127.0.0.1:11434/api/chat', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(env.BILL_VISION_TIMEOUT_MS),
          body: JSON.stringify({ model: glmModel, stream: false, keep_alive: 0,
            options: { temperature: 0, num_ctx: 4096, num_predict: 1600 },
            messages: [{ role: 'user', content: 'Text Recognition:', images: [page.toString('base64')] }],
          }),
        });
        if (response.ok) {
          const result = await response.json() as { message?: { content?: string } };
          return [(result.message?.content ?? '').trim().slice(0, 32_000)];
        }
      } catch {
        throw error('The handwriting model is unavailable or timed out. Check that Ollama is running.');
      }
      throw error(response.status === 404 ? `Install ${glmModel} in local Ollama to read handwritten bills.`
        : 'Ollama could not run the handwriting model. Check the available memory on the server.');
    }

    const dataDir = env.TESSERACT_DATA_DIR;
    if (!dataDir || !isAbsolute(dataDir) || !await Promise.all(languages.map(async language => {
      const file = await stat(join(dataDir, `${language}.traineddata`)).catch(() => undefined);
      return file?.isFile() && file.size > 0;
    })).then(results => results.every(Boolean))) {
      throw error('The local OCR language files are missing. Set TESSERACT_DATA_DIR to the folder containing kan, hin, and eng traineddata.');
    }

    // A fresh worker keeps uploaded bill data out of later recognition jobs.
    const started = createWorker(languages, 1, { langPath: dataDir, gzip: false, cacheMethod: 'none', errorHandler: () => {} });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const readings: string[] = [];
    try {
      const recognition = started.then(async worker => {
        await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1' });
        const recognize = async (input: Buffer) => (await worker.recognize(input)).data.text.trim().slice(0, 32_000);
        const primary = await recognize(page);
        readings.push(primary);
        if ((primary.match(/\p{Script=Kannada}/gu)?.length ?? 0) < 6) return readings;

        // The small Kannada glyphs and vowel marks can merge when the page is enlarged.
        // Re-read the same ink at two narrower widths and reconcile the extracted fields.
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
        for (const width of [1450, 850, undefined]) {
          const resized = await sharp(image, { limitInputPixels: 24_000_000, failOn: 'error' })
            .rotate().flatten({ background: 'white' })
            .resize({ width: width ?? 1900, height: 1900, fit: 'inside', withoutEnlargement: width === undefined }).png().toBuffer();
          readings.push(await recognize(resized));
        }
        return readings;
      });
      return await Promise.race([recognition, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('OCR timed out')), Math.min(env.BILL_VISION_TIMEOUT_MS, 30_000));
      })]);
    } catch {
      if (readings.some(Boolean)) return readings.slice();
      throw error('Local text recognition could not finish. Try a tighter crop of the bill.');
    } finally {
      clearTimeout(timer);
      void started.then(worker => worker.terminate()).catch(() => {});
    }
  } finally {
    scanning = false;
  }
}
