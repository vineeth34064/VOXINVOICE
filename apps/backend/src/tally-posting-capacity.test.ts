import { describe, expect, it } from 'vitest';
import { createPostingCapacity } from './services/tally-posting-capacity.js';

describe('TallyPrime posting capacity', () => {
  it('admits only a bounded burst per company and releases capacity when work finishes', () => {
    const capacity = createPostingCapacity(8);
    const burst = Array.from({ length: 100 }, () => capacity.acquire('apex')).filter(Boolean);
    expect(burst).toHaveLength(8);
    expect(capacity.acquire('other-company')).toBeTypeOf('function');
    burst[0]!();
    expect(capacity.acquire('apex')).toBeTypeOf('function');
    expect(capacity.acquire('apex')).toBeUndefined();
  });
});
