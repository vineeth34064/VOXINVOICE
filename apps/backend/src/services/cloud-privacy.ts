import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Request, Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';
import { recordAuditLog } from './audit.service.js';
import { getGeminiKey } from './gemini.js';

export const cloudProcessingKey = 'Privacy.CloudInference';
const freeMediaNotice = 'gemini-public-media-v1';

export function geminiFreeMediaNotice() {
  return env.GEMINI_PAID_PROJECT_CONFIRMED !== 'true' && getGeminiKey() ? freeMediaNotice : null;
}
export const CloudProcessingPolicySchema = z.object({
  enabled: z.boolean(),
  contactEmail: z.union([z.literal(''), z.string().trim().email().max(254)]),
}).refine(value => !value.enabled || Boolean(value.contactEmail));

export function inferenceProviders() {
  const interpretation = env.LLM_PROVIDER === 'sarvam' && env.SARVAM_API_KEY ? 'Sarvam AI'
    : env.LLM_PROVIDER === 'gemini' ? 'Google Gemini'
    : env.LLM_PROVIDER === 'openai' && env.LLM_API_KEY ? 'OpenAI' : null;
  return { transcription: 'Sarvam AI', interpretation, scan: env.BILL_VISION_PROVIDER === 'gemini' ? 'Google Gemini' : null };
}

export function cloudNoticeVersion(): string {
  const providerId = createHash('sha256').update(JSON.stringify(inferenceProviders())).digest('hex').slice(0, 12);
  return `2026-12-03.${providerId}`;
}

export async function cloudProcessingPolicy(prisma: PrismaClient, businessId: string) {
  const row = await prisma.systemSetting.findUnique({
    where: { businessId_key: { businessId, key: cloudProcessingKey } }, select: { value: true },
  });
  return CloudProcessingPolicySchema.safeParse(row?.value).data;
}

export async function authorizeCloudInference(
  prisma: PrismaClient, req: Request, res: Response, purpose: keyof ReturnType<typeof inferenceProviders>,
): Promise<boolean> {
  const provider = inferenceProviders()[purpose];
  if (!provider) return false;
  if (provider === 'Google Gemini' && env.GEMINI_PAID_PROJECT_CONFIRMED !== 'true') {
    if (purpose === 'scan' && geminiFreeMediaNotice() && req.get('X-Gemini-Public-Media') === freeMediaNotice) {
      await recordAuditLog(prisma, {
        businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId,
        action: 'CLOUD_INFERENCE_AUTHORIZED', entityType: 'PRIVACY',
        metadata: { provider, purpose, noticeVersion: freeMediaNotice, mode: 'public-media' },
      }, true);
      return true;
    }
    if (purpose !== 'interpretation') res.status(403).json({
      userMessage: purpose === 'transcription'
        ? 'Set up local speech recognition or a verified paid project for Gemini to use the microphone.'
        : 'Private invoice data requires a verified paid project for Gemini. Free-tier Gemini supports confirmed public or fictional bills.',
    });
    return false;
  }
  const noticeVersion = cloudNoticeVersion();
  const confirmed = req.get('X-Cloud-Notice') === noticeVersion;
  const policy = confirmed ? await cloudProcessingPolicy(prisma, req.user!.businessId) : undefined;
  if (!policy?.enabled) {
    if (purpose !== 'interpretation') res.status(403).json({
      userMessage: 'Cloud processing requires an enabled business privacy policy and your confirmation. You can enter the details manually.',
    });
    return false;
  }
  await recordAuditLog(prisma, {
    businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId,
    action: 'CLOUD_INFERENCE_AUTHORIZED', entityType: 'PRIVACY',
    metadata: { provider, purpose, noticeVersion },
  }, true);
  return true;
}
