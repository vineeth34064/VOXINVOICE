import { z } from 'zod';

export const privacyRequestPrefix = 'Privacy.Request.';
export const PrivacyRequestType = z.enum(['ACCESS', 'CORRECTION', 'ERASURE', 'WITHDRAWAL', 'GRIEVANCE', 'NOMINATION']);
export const PrivacyRequestStatus = z.enum(['OPEN', 'VERIFYING', 'LEGAL_HOLD', 'RESOLVED']);
export const PrivacyRequestInput = z.object({
  type: PrivacyRequestType,
  ticketReference: z.string().trim().regex(/^[A-Za-z0-9._/-]{3,48}$/),
});
export const PrivacyRequestRecord = PrivacyRequestInput.extend({
  receivedAt: z.string().datetime(),
  status: PrivacyRequestStatus,
});
