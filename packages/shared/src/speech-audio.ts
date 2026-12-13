/** Condition a mono recording after the browser's capture-level noise suppression. */
export function prepareSpeechAudio(samples: Float32Array, sampleRate: number): Float32Array | null {
  const frameSize = Math.round(sampleRate * 0.02);
  const levels = new Float32Array(Math.ceil(samples.length / frameSize));
  const filtered = new Float32Array(samples.length);
  const decay = Math.exp(-2 * Math.PI * 45 / sampleRate);
  let low = samples[0] ?? 0;
  let peak = 0;
  for (let frame = 0; frame < levels.length; frame++) {
    const start = frame * frameSize;
    const end = Math.min(start + frameSize, samples.length);
    let energy = 0;
    for (let index = start; index < end; index++) {
      const sample = samples[index]!;
      low = decay * low + (1 - decay) * sample;
      const centered = sample - low;
      filtered[index] = centered;
      energy += centered * centered;
      peak = Math.max(peak, Math.abs(centered));
    }
    levels[frame] = Math.sqrt(energy / (end - start));
  }
  // Skip digital silence, while allowing quiet but nonzero microphone signals.
  if (peak < 1 / 32768) return null;

  const sorted = levels.slice().sort();
  const noiseFloor = Math.max(sorted[Math.floor((sorted.length - 1) * 0.2)]!, 1 / 32768);
  const foreground = Math.max(sorted[Math.floor((sorted.length - 1) * 0.9)]!, 1 / 32768);
  const separableNoise = foreground > noiseFloor * 2.3;
  const gain = Math.max(1, Math.min(separableNoise ? 18 : 4, 0.075 / foreground));
  let envelope = 1;
  for (let frame = 0; frame < levels.length; frame++) {
    // Keep quiet consonants near a louder syllable. Suppress only frames that
    // sit near the measured noise floor and away from stronger audio.
    let nearbyLevel = 0;
    for (let neighbor = Math.max(0, frame - 7); neighbor <= Math.min(levels.length - 1, frame + 5); neighbor++) {
      nearbyLevel = Math.max(nearbyLevel, levels[neighbor]!);
    }
    const contrast = Math.max(0, Math.min(1, (nearbyLevel / noiseFloor - 1.1) / 1.2));
    const target = separableNoise ? 0.22 + 0.78 * contrast : 1;
    const start = frame * frameSize;
    const end = Math.min(start + frameSize, samples.length);
    for (let index = start; index < end; index++) {
      const weight = envelope + (target - envelope) * ((index - start + 1) / (end - start));
      const value = filtered[index]! * gain * weight;
      const magnitude = Math.abs(value);
      filtered[index] = magnitude <= 0.8 ? value : Math.sign(value) * (0.8 + 0.18 * Math.tanh((magnitude - 0.8) / 0.18));
    }
    envelope = target;
  }
  return filtered;
}
