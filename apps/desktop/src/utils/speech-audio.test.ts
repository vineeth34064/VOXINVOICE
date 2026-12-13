import { describe, expect, it } from 'vitest';
import { prepareSpeechAudio } from '@voxinvoice/shared';

const sampleRate = 16000;

function rms(samples: Float32Array, start: number, end: number) {
  const section = samples.subarray(start * sampleRate, end * sampleRate);
  return Math.sqrt(section.reduce((sum, value) => sum + value * value, 0) / section.length);
}

describe('microphone input conditioning', () => {
  it('recognizes silence, including a constant input offset', () => {
    expect(prepareSpeechAudio(new Float32Array(sampleRate), sampleRate)).toBeNull();
    expect(prepareSpeechAudio(new Float32Array(sampleRate).fill(0.01), sampleRate)).toBeNull();
  });

  it('boosts a quiet voice and improves its level relative to a low background hum', () => {
    const raw = Float32Array.from({ length: 2 * sampleRate }, (_, i) => {
      const time = i / sampleRate;
      const hum = 0.001 * Math.sin(2 * Math.PI * 50 * time);
      const voice = time > 0.6 && time < 1.4
        ? 0.008 * (0.65 + 0.35 * Math.sin(2 * Math.PI * 5 * time)) * Math.sin(2 * Math.PI * 220 * time)
        : 0;
      return hum + voice;
    });
    const enhanced = prepareSpeechAudio(raw, sampleRate)!;
    expect(enhanced.length).toBe(raw.length);
    expect(rms(enhanced, 0.7, 1.3)).toBeGreaterThan(8 * rms(raw, 0.7, 1.3));
    expect(rms(enhanced, 0.7, 1.3) / rms(enhanced, 0.1, 0.4)).toBeGreaterThan(
      4 * rms(raw, 0.7, 1.3) / rms(raw, 0.1, 0.4),
    );
  });

  it('keeps quiet consonant-like noise beside speech and limits a loud spike', () => {
    let seed = 12;
    const raw = Float32Array.from({ length: sampleRate }, (_, i) => {
      seed = (1664525 * seed + 1013904223) >>> 0;
      const seconds = i / sampleRate;
      if (i === 9000) return 1;
      if (seconds > 0.4 && seconds < 0.7) return 0.01 * Math.sin(2 * Math.PI * 190 * seconds);
      return (seconds > 0.33 && seconds < 0.4 ? 0.0007 : 0.00003) * (seed / 0x80000000 - 1);
    });
    const enhanced = prepareSpeechAudio(raw, sampleRate)!;
    expect(rms(enhanced, 0.34, 0.39)).toBeGreaterThan(rms(raw, 0.34, 0.39));
    expect(enhanced.every(value => Number.isFinite(value) && Math.abs(value) <= 0.99)).toBe(true);
  });
});
