import { spawn } from 'node:child_process';
import { AppError, ErrorCodes } from '@voxinvoice/shared';

const pdfEnvironmentKeys = ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL'];
let activeRenders = 0;

function poppler(command: string, args: string[], pdf: Buffer, signal: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const workerEnv = Object.fromEntries(pdfEnvironmentKeys.map(key => [key, process.env[key]]));
    const child = spawn(command, args, { windowsHide: true, env: workerEnv, signal });
    const chunks: Buffer[] = [];
    let size = 0;
    let workerError: Error | undefined;
    child.stdout.on('data', (chunk: Buffer) => {
      if (workerError) return;
      size += chunk.length;
      if (size > 12 * 1024 * 1024) {
        workerError = new Error('Rendered PDF page is too large.');
        child.kill();
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.resume();
    child.stdin.on('error', () => { /* The worker may close stdin while rejecting the document. */ });
    child.on('error', error => { workerError ??= error; });
    child.on('close', code => {
      if (signal.aborted) reject(new Error('PDF rendering timed out.'));
      else if (workerError) reject(workerError);
      else if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error('The PDF could not be read. Check that it is valid and unlocked.'));
    });
    child.stdin.end(pdf);
  });
}

export async function renderBillPdf(pdf: Buffer, maxSide = 1800): Promise<Buffer[]> {
  if (activeRenders >= 2) throw new AppError({
    errorCode: ErrorCodes.VALIDATION_FAILED, category: 'INTEGRATION', userMessage: 'Bill PDF processing is busy.',
    correlationId: 'bill-pdf', retryEligible: true, recommendedAction: 'Wait briefly and retry the upload.', httpStatus: 503,
  });
  activeRenders++;
  const deadline = AbortSignal.timeout(30_000);
  try {
    const info = await poppler('pdfinfo', ['-'], pdf, deadline);
    const pages = Number(info.toString().match(/^Pages:\s+(\d+)\s*$/m)?.[1]);
    if (!Number.isInteger(pages) || pages < 1 || pages > 5) throw new Error('Upload a PDF containing 1 to 5 pages.');
    const images: Buffer[] = [];
    for (let page = 1; page <= pages; page++) {
      images.push(await poppler('pdftoppm', ['-f', String(page), '-l', String(page), '-singlefile', '-scale-to', String(maxSide), '-png', '-'], pdf, deadline));
    }
    return images;
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED, category: missing ? 'INTEGRATION' : 'VALIDATION',
      userMessage: missing ? 'Install Poppler on the backend host and put pdfinfo and pdftoppm on PATH, or upload bill images.' : (error as Error).message,
      correlationId: 'bill-pdf', retryEligible: false, recommendedAction: 'Upload an unlocked PDF with up to 5 pages or a bill image.',
      httpStatus: missing ? 503 : 422,
    });
  } finally {
    activeRenders--;
  }
}
