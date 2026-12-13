import { describe, expect, it, vi } from 'vitest';
import { postApprovedDraftToTally } from './services/tally-posting.service.js';

describe('Posting reference isolation', () => {
  const params = { businessId: 'business-a', userId: 'owner', draftId: 'draft-a', idempotencyKey: 'key', expectedContentHash: 'hash', correlationId: 'correlation' };
  it.each([
    { businessId: 'business-b', draftId: 'draft-a' },
    { businessId: 'business-a', draftId: 'draft-b' },
  ])('rejects a key bound to another business or draft: %j', async record => {
    const prisma = { tallyVoucher: { findUnique: vi.fn().mockResolvedValue(record) } };
    const gateway = { sendCommand: vi.fn() };
    await expect(postApprovedDraftToTally(prisma as never, gateway as never, params)).rejects.toMatchObject({ httpStatus: 409 });
    expect(gateway.sendCommand).not.toHaveBeenCalled();
  });
  it('returns an existing matching attempt without posting again', async () => {
    const voucher = { businessId: 'business-a', draftId: 'draft-a', verificationStatus: 'UNKNOWN' };
    const gateway = { sendCommand: vi.fn() };
    const prisma = { tallyVoucher: { findUnique: vi.fn().mockResolvedValue(voucher) } };
    expect(await postApprovedDraftToTally(prisma as never, gateway as never, params)).toEqual(voucher);
    expect(gateway.sendCommand).not.toHaveBeenCalled();
  });
});
