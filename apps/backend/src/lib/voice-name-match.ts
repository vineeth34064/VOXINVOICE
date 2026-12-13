import { canonicalStockTerm, romanizeKannada } from './kannada-billing.js';

export function normalizeVoiceName(value: string) {
  const normalized = value.normalize('NFKC').replace(/[೦-೯०-९]/gu, digit =>
    String(digit.charCodeAt(0) - (digit >= '೦' ? 0x0ce6 : 0x0966)));
  return romanizeKannada(normalized.replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' '))
    .toLowerCase().replace(/(?<=\p{L})(?=[0-9])|(?<=[0-9])(?=\p{L})/gu, ' ')
    .trim().replace(/\s+/gu, ' ');
}

export function genericStockCategories(value: string): string[] {
  const name = normalizeVoiceName(canonicalStockTerm(value));
  if (/^(?:pesticides?|insecticides?|crop protection)$/.test(name)) return ['pesticide', 'insecticide', 'herbicide', 'fungicide'];
  if (/^(?:fertilisers?|fertilizers?|manure)$/.test(name)) return ['fertiliser', 'fertilizer'];
  if (/^(?:fungicides?|herbicides?|seeds?)$/.test(name)) return [name.replace(/s$/, '')];
  return [];
}

export function voiceSearchFragments(value: string): string[] {
  const words = normalizeVoiceName(value).split(' ').filter(token => /\p{L}/u.test(token) && token.length >= 3);
  const fragments = words.flatMap(word => {
    const characters = [...word];
    return [word, ...characters.slice(0, -2).map((_, index) => characters.slice(index, index + 3).join(''))];
  });
  return [...new Set(fragments)].slice(0, 24);
}

function editDistance(left: string, right: string): number {
  const a = [...left];
  const b = [...right];
  let previousPrevious: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = Number(a[i - 1] !== b[j - 1]);
      row[j] = Math.min(row[j - 1]! + 1, previous[j]! + 1, previous[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j]!, previousPrevious[j - 2]! + 1);
      }
    }
    previousPrevious = previous;
    previous = row;
  }
  return previous[b.length]!;
}

export function matchesSpokenGrade(spoken: string, name: string) {
  const digits = (value: string) => normalizeVoiceName(value).match(/[0-9]+/g)?.join(' ') ?? '';
  const requested = digits(spoken);
  return !requested || requested === digits(name);
}

export function rankVoiceMatches<T>(spoken: string, entries: T[], labelsFor: (entry: T) => string[], preserveNumbers = false): T[] {
  const query = normalizeVoiceName(spoken).replaceAll(' ', '');
  if (query.length < 3) return [];
  return entries.flatMap(entry => {
    const distances = labelsFor(entry).flatMap(label => {
      if (preserveNumbers && !matchesSpokenGrade(spoken, label)) return [];
      const key = normalizeVoiceName(label).replaceAll(' ', '');
      const limit = Math.max(1, Math.min(4, Math.floor(Math.max(query.length, key.length) * 0.26)));
      if (!key || Math.abs(query.length - key.length) > limit) return [];
      const distance = editDistance(query, key);
      return distance <= limit ? [distance / Math.max(query.length, key.length)] : [];
    });
    return distances.length ? [{ entry, distance: Math.min(...distances) }] : [];
  }).sort((a, b) => a.distance - b.distance).slice(0, 6).map(match => match.entry);
}
