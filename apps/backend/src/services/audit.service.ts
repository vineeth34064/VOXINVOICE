import type { PrismaClient } from '@prisma/client';
import { logger } from '../lib/logger.js';

export interface AuditEntryInput {
  businessId: string;
  userId?: string | null;
  correlationId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

export async function recordAuditLog(prisma: PrismaClient, entry: AuditEntryInput, requirePersistence = false): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        businessId: entry.businessId,
        userId: entry.userId ?? null,
        correlationId: entry.correlationId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        metadata: entry.metadata ? (entry.metadata as object) : undefined,
        ipAddress: entry.ipAddress ?? null,
      },
    });
  } catch (err) {
    logger.error({ errorName: err instanceof Error ? err.name : 'Unknown', action: entry.action,
      correlationId: entry.correlationId }, 'Failed to persist audit log');
    if (requirePersistence) throw err;
  }
}
