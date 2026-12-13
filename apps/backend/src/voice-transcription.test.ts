import { afterEach, expect, it, vi } from 'vitest';
import { env } from './config/env.js';
import { transcribeAudio } from './services/voice-ai.service.js';

const transcribe = vi.hoisted(() => vi.fn());
vi.mock('sarvamai', () => ({
  SarvamAIClient: class { speechToText = { transcribe }; },
}));

const savedKey = env.SARVAM_API_KEY;
afterEach(() => {
  env.SARVAM_API_KEY = savedKey;
  transcribe.mockReset();
});

it('sends Kannada microphone audio to Saaras v4 and preserves the transcript for review', async () => {
  env.SARVAM_API_KEY = 'test-key';
  const transcript = 'ಒಂದ್ ಗೋಣಿ ಯೂರಿಯಾ';
  transcribe.mockResolvedValue({ transcript });
  await expect(transcribeAudio(Buffer.from('RIFF'), 'audio/wav', 'kn-IN')).resolves.toEqual({
    transcript, provider: 'sarvam', issue: 'review-transcript', language: 'kn-IN',
  });
  const [request] = transcribe.mock.calls[0]!;
  expect(request).toMatchObject({ model: 'saaras:v4', language_code: 'kn-IN', mode: 'transcribe' });
  expect(request.file.name).toBe('recording.wav');
});

it('reports missing credentials or exhausted Sarvam credits', async () => {
  env.SARVAM_API_KEY = undefined;
  await expect(transcribeAudio(Buffer.from('RIFF'), 'audio/wav')).rejects.toThrow('Configure the Sarvam API key');
  expect(transcribe).not.toHaveBeenCalled();
  env.SARVAM_API_KEY = 'test-key';
  transcribe.mockRejectedValue({ statusCode: 402 });
  await expect(transcribeAudio(Buffer.from('RIFF'), 'audio/wav', 'auto')).rejects.toThrow('Sarvam credits are exhausted');
  expect(transcribe.mock.calls[0]?.[0]).toMatchObject({ language_code: 'unknown' });
});
