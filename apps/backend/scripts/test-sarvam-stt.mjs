import { createReadStream } from 'node:fs';
import { access } from 'node:fs/promises';
import { SarvamAIClient } from 'sarvamai';

const [audioPath] = process.argv.slice(2);
const apiSubscriptionKey = process.env.SARVAM_API_KEY;

if (!audioPath || !apiSubscriptionKey) {
  console.error('From apps/backend, run: node --env-file=.env scripts/test-sarvam-stt.mjs <audio-file>');
  process.exitCode = 1;
} else {
  try {
    await access(audioPath);
    const client = new SarvamAIClient({ apiSubscriptionKey });
    const result = await client.speechToText.transcribe({
      file: createReadStream(audioPath),
      model: 'saaras:v4',
      mode: 'transcribe',
      language_code: 'kn-IN',
    });
    console.log(JSON.stringify({ language: result.language_code, transcript: result.transcript }, null, 2));
    if (!result.transcript?.trim()) process.exitCode = 1;
  } catch (error) {
    const status = error?.statusCode;
    console.error(typeof status === 'number' ? `Sarvam transcription failed (HTTP ${status}).`
      : 'Could not transcribe the audio. Check the file path and network connection.');
    process.exitCode = 1;
  }
}
