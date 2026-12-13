import { setTimeout as delay } from 'node:timers/promises';
import { env } from '../config/env.js';

export function getGeminiKey() {
  return [env.GEMINI_API_KEY, env.GOOGLE_API_KEY].map(value => value?.trim())
    .find(value => value && !/^(change_me|your[_-]?api[_-]?key|placeholder)/i.test(value));
}

export async function geminiFromText(transcript: string, instruction: string): Promise<string | undefined> {
  const key = getGeminiKey();
  if (!key) return;
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_INTENT_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instruction }] },
      contents: [{ role: 'user', parts: [{ text: transcript }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0, maxOutputTokens: 2048 },
    }),
  });
  if (!response.ok) return;
  const result = await response.json() as { candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ thought?: boolean; text?: string }> } }> };
  const candidate = result.candidates?.[0];
  if (candidate?.finishReason === 'STOP') return candidate.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('');
}

export async function geminiFromMedia(input: {
  model: string;
  data: Buffer;
  mimeType: string;
  instruction: string;
  timeoutMs: number;
  json?: boolean;
}): Promise<string> {
  const key = getGeminiKey();
  if (!key) throw new Error('Configure GEMINI_API_KEY in the backend environment and restart the server.');
  const detailedImage = input.mimeType.startsWith('image/') && /^gemini-[34][.-]/.test(input.model);
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [
      { text: input.instruction },
      {
        inlineData: { mimeType: input.mimeType, data: input.data.toString('base64') },
        ...(detailedImage ? { mediaResolution: { level: 'MEDIA_RESOLUTION_ULTRA_HIGH' } } : {}),
      },
    ] }],
    generationConfig: { maxOutputTokens: input.json ? 8192 : 4096, ...(input.json ? { responseMimeType: 'application/json' } : {}) },
  });
  if (Buffer.byteLength(body) > 20_000_000) throw new Error('This file exceeds Gemini’s inline upload limit. Use a shorter recording or smaller file.');
  const signal = AbortSignal.timeout(input.timeoutMs);
  const send = () => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body,
    signal,
  });
  let response: Response;
  try {
    response = await send();
    if ([502, 503, 504].includes(response.status)) {
      await response.body?.cancel();
      await delay(500, undefined, { signal });
      response = await send();
    }
  } catch (error) {
    throw new Error(signal.aborted || (error instanceof Error && error.name === 'TimeoutError')
      ? 'Gemini timed out. Try a shorter recording or a smaller file.'
      : 'Could not reach Gemini. Check the backend’s internet connection.');
  }
  if (response.status === 401 || response.status === 403 || response.status === 400) throw new Error(`Gemini rejected the request (HTTP ${response.status}). Check the backend API key and media format.`);
  if (response.status === 429) throw new Error('Gemini quota or rate limit reached. Retry later or check your Google AI project limits.');
  if (response.status === 404) throw new Error('The configured Gemini model is unavailable. Check the backend model setting.');
  if (!response.ok) throw new Error(`Gemini request failed (HTTP ${response.status}). Try again shortly.`);
  const result = await response.json() as {
    candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    promptFeedback?: { blockReason?: string };
  };
  const candidate = result.candidates?.[0];
  if (result.promptFeedback?.blockReason || (candidate?.finishReason && candidate.finishReason !== 'STOP')) {
    throw new Error('Gemini did not complete recognition. Try a shorter recording or a clearer image.');
  }
  const text = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('').trim();
  if (!text) throw new Error('Gemini returned no recognition result. Try a clearer recording or image.');
  return text;
}
