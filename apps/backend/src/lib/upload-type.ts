export function detectAudioType(data: Buffer): string | undefined {
  if (data.length < 12) return undefined;
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav';
  if (data.readUInt32BE(0) === 0x1a45dfa3) return 'audio/webm';
  if (data.toString('ascii', 4, 8) === 'ftyp' && data.readUInt32BE(0) >= 8 && data.readUInt32BE(0) <= data.length) return 'audio/mp4';
  if (data.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg';
  if (data.toString('ascii', 0, 3) === 'ID3' || (data[0] === 0xff && (data[1]! & 0xe0) === 0xe0)) return 'audio/mpeg';
  return undefined;
}
