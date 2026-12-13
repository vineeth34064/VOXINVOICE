import crypto from 'node:crypto';
import { DraftStatus, type Customer, type PrismaClient } from '@prisma/client';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import { z } from 'zod';
import {
  AppError,
  ApprovalDecisionSchema,
  CreateDraftRequestSchema,
  CustomerUpsertSchema,
  ErrorCodes,
  LoginRequestSchema,
  MfaVerifyRequestSchema,
  OwnerUnitPriceSchema,
  PostVoucherRequestSchema,
  ProductUpsertSchema,
  UpdateDraftRequestSchema,
} from '@voxinvoice/shared';
import { allowedOrigins, env } from './config/env.js';
import { tallyDate } from '@voxinvoice/shared/tally-commands';
import { openSarvamCredential, sarvamSetting, savedSarvamCredential, sealSarvamCredential } from './lib/sarvam-credential.js';
import { detectAudioType } from './lib/upload-type.js';
import { logger } from './lib/logger.js';
import { withConnectorLookup, withTenant } from './lib/tenant-db.js';
import { matchesSessionCredentials } from './lib/session-credentials.js';
import { isAccessSessionRevoked, revokeAccessSession } from './lib/access-session.js';
import { createMediaCapacity } from './middleware/media-capacity.js';
import { buyerBillingStates, gstStateCode } from './lib/gst-state.js';
import { authenticateJwt, correlationMiddleware, errorHandler, requireRoles } from './middleware/auth.js';
import { recordAuditLog } from './services/audit.service.js';
import { hashPassword, loginWithPassword, verifyMfaLogin } from './services/auth.service.js';
import { authorizeCloudInference, cloudNoticeVersion, cloudProcessingKey, cloudProcessingPolicy, CloudProcessingPolicySchema, geminiFreeMediaNotice, inferenceProviders } from './services/cloud-privacy.js';
import { splitSpokenPrice } from './lib/spoken-price.js';
import { canonicalStockTerm } from './lib/kannada-billing.js';
import { parseBuyerFirstVoiceInvoice } from './lib/buyer-first-invoice.js';
import { buyerDetailMarkers, parseVoiceBuyerDetails } from './lib/voice-buyer-details.js';
import { normalizeVoiceName } from './lib/voice-name-match.js';
import { EInvoicePolicySchema, isTaxInvoiceNumber } from './services/issuance-policy.js';
import { privacyRequestPrefix, PrivacyRequestInput, PrivacyRequestRecord, PrivacyRequestStatus } from './services/privacy-requests.js';
import { savedInvoiceIdentity } from './services/invoice-identity.js';
import type { ConnectorGateway } from './services/connector-gateway.js';
import {
  createInvoiceDraft,
  decideInvoiceApproval,
  updateInvoiceDraft,
} from './services/invoice.service.js';
import { generateVerifiedInvoicePdf, privatePdfPath } from './services/pdf.service.js';
import { matchBillProduct } from './services/bill-product-match.js';
import { syncTallyCustomers, type TallyCustomer } from './services/tally-customers.service.js';
import { syncTallyStock } from './services/tally-stock.service.js';
import { saveConnectedStock } from './services/tally-stock-write.service.js';
import { createStockCatalogCache } from './services/stock-catalog-cache.js';
import { getSalesSummary, salesPeriods } from './services/sales-summary.js';
import { StockLevelSchema, TallyStockItemInputSchema } from '@voxinvoice/shared/tally-stock-write';
import { loadVoiceVocabulary, rememberVoiceVocabulary } from './services/voice-vocabulary.service.js';
import {
  ScannedBillItemSchema,
  scanHandwrittenBillImage,
} from './services/bill-scanner.service.js';
import { parseTallyDate, postApprovedDraftToTally, type TallyVerifyResult } from './services/tally-posting.service.js';
import {
  extractVoiceIntent,
  extractSarvamInvoice,
  matchesLocalInvoice,
  sarvamSpeechModel,
  parseVoiceTranscriptRuleBased,
  resolveVoiceEntities,
  SttUnavailableError,
  transcribeAudio,
} from './services/voice-ai.service.js';

const newPasswordSchema = z.string().min(12).refine(password => Buffer.byteLength(password, 'utf8') <= 72,
  'Use a password of at most 72 UTF-8 bytes. Some characters use more than one byte.');

function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

function parseBody<T>(schema: { safeParse: (d: unknown) => { success: boolean; data?: T; error?: unknown } }, data: unknown, correlationId: string): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED,
      category: 'VALIDATION',
      userMessage: 'Invalid request payload.',
      technicalDetails: JSON.stringify(result.error),
      correlationId,
      retryEligible: false,
      recommendedAction: 'Correct the highlighted input fields and retry.',
      httpStatus: 400,
    });
  }
  return result.data as T;
}

function invoiceResponse<T extends { pdfPath?: string | null; voiceTranscript?: string | null }>(record: T) {
  const { pdfPath, voiceTranscript: _transcript, ...draft } = record;
  return { ...draft, hasPdf: Boolean(pdfPath) };
}

export interface CreateAppOptions {
  /**
   * Enables an in-memory preview-only session endpoint. This option is used
   * solely by preview-server.ts, which binds to loopback; production callers
   * leave it undefined, so the endpoint is not registered at all.
   */
  previewAuth?: { email: string; password: string };
  checkReadiness?: () => Promise<boolean>;
  previewTallyHealth?: () => Promise<{ isTallyAvailable: boolean; loadedCompanyName?: string; expectedCompanyName: string }>;
}

export function createApp(
  prisma: PrismaClient,
  gateway: ConnectorGateway,
  options: CreateAppOptions = {},
): express.Express {
  const app = express();
  const stockCatalogCache = createStockCatalogCache();
  const speechLanguageSchema = z.string().regex(/^(?:auto|[a-z]{2,3}(?:-[a-z0-9]{2,8})?)$/i);

  function checkCustomerState(state: string, stateCode: string, gstin: string | null | undefined, correlationId: string) {
    if (gstStateCode(state) !== stateCode || (gstin && !gstin.startsWith(stateCode))) throw new AppError({
      errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', httpStatus: 422,
      userMessage: 'The customer state, GST state code and GSTIN must agree.',
      correlationId, retryEligible: false, recommendedAction: 'Review the customer’s GST details.',
    });
  }

  function getLiveInvoiceStock(businessId: string, correlationId: string) {
    return stockCatalogCache.get(businessId, async () => {
      if (options.previewAuth && !options.previewTallyHealth) return undefined;
      const business = await prisma.business.findUnique({ where: { id: businessId }, select: { tallyCompanyName: true } });
      if (options.previewTallyHealth || business?.tallyCompanyName?.trim() ||
          env.TALLY_REQUIRE_LIVE_CATALOG === 'true' || gateway.isConnectorOnline?.(businessId)) {
        return syncTallyStock(prisma, gateway, businessId, correlationId);
      }
      return undefined;
    });
  }

  async function stockCompany(businessId: string) {
    if (options.previewAuth) return undefined;
    const business = await prisma.business.findUnique({ where: { id: businessId }, select: { tallyCompanyName: true } });
    return business?.tallyCompanyName?.trim() || undefined;
  }

  app.disable('x-powered-by');
  if (!['false', 'true'].includes(env.TRUST_PROXY)) app.set('trust proxy', env.TRUST_PROXY);

  app.use(correlationMiddleware);
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], formAction: ["'none'"] } },
    strictTransportSecurity: env.NODE_ENV === 'production' ? undefined : false,
  }) as unknown as express.RequestHandler);
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.header('origin');
    if (env.NODE_ENV === 'production' && !req.secure) {
      res.status(426).json({ userMessage: 'Use HTTPS to connect to VOXINVOICE.' });
    } else if (origin && !allowedOrigins.has(origin)) {
      res.status(403).json({ userMessage: 'This application origin is not allowed.' });
    } else next();
  });
  app.use(
    cors({
      origin: [...allowedOrigins],
      allowedHeaders: ['Authorization', 'Content-Type', 'X-Correlation-Id', 'X-Cloud-Notice', 'X-Gemini-Public-Media'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'OPTIONS'],
    }),
  );
  app.use(express.json({ limit: '2mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      errorCode: ErrorCodes.AUTH_RATE_LIMITED,
      category: 'AUTHORIZATION',
      userMessage: 'Too many authentication attempts. Please try again later.',
    },
  });

  const audioUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: env.MAX_AUDIO_UPLOAD_MB * 1024 * 1024, files: 1, fields: 2, parts: 4, fieldSize: 1024 },
  });
  const apiLimiter = rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.user!.userId });
  const inferenceLimiter = rateLimit({
    windowMs: 60_000, limit: 25, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.user!.userId,
    message: { userMessage: 'Too many recording or scan requests. Wait a minute and retry.' },
  });
  const mediaCapacity = createMediaCapacity(env.MAX_CONCURRENT_MEDIA_REQUESTS);

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'voxinvoice-backend', timestamp: new Date().toISOString() });
  });

  if (options.checkReadiness) {
    const checkReadiness = options.checkReadiness;
    app.get('/ready', asyncHandler(async (_req, res) => {
      const ready = await checkReadiness();
      res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'unavailable' });
    }));
  }

  // --- Auth Endpoints ---
  if (options.previewAuth && env.NODE_ENV !== 'production') {
    app.post(
      '/api/v1/preview/session',
      asyncHandler(async (req, res) => {
        const result = await loginWithPassword(prisma, {
          email: options.previewAuth!.email,
          password: options.previewAuth!.password,
          ipAddress: req.ip,
          correlationId: req.correlationId,
        });
        res.json(result);
      }),
    );
  }

  if (!options.previewAuth) {
    const signupLimiter = rateLimit({
      windowMs: 15 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false,
      message: { userMessage: 'Too many registration attempts. Try again in 15 minutes.' },
    });
    app.get('/api/v1/auth/signup-options', (_req, res) => {
      res.json({ states: buyerBillingStates });
    });
    app.post('/api/v1/auth/register-business', signupLimiter, asyncHandler(async (req, res) => {
      const input = parseBody(z.object({
        businessName: z.string().trim().min(2).max(160),
        fullName: z.string().trim().min(2).max(160),
        email: z.string().trim().max(255).email().toLowerCase(),
        password: newPasswordSchema,
        stateCode: z.string().regex(/^\d{2}$/),
        address: z.string().trim().min(4).max(500),
        gstin: z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/).optional(),
        tallyCompanyName: z.string().trim().min(2).max(200).regex(/^[^\p{C}]+$/u),
      }).strict(), req.body, req.correlationId);
      const state = buyerBillingStates.find(value => value.code === input.stateCode);
      if (!state || (input.gstin && !input.gstin.startsWith(input.stateCode))) {
        res.status(422).json({ userMessage: 'Select the business billing state and check the GSTIN state code.' });
        return;
      }
      const businessId = crypto.randomUUID();
      const passwordHash = await hashPassword(input.password);
      try {
        await withTenant(businessId, () => prisma.$transaction(async tx => {
          await tx.business.create({ data: {
            id: businessId, name: input.businessName, legalName: input.businessName,
            address: input.address, state: state.name, stateCode: state.code, gstin: input.gstin,
            tallyCompanyName: input.tallyCompanyName,
          } });
          await tx.role.createMany({ data: (['OWNER', 'ACCOUNTANT', 'STAFF'] as const).map(name => ({ businessId, name })) });
          const ownerRole = await tx.role.findUniqueOrThrow({ where: { businessId_name: { businessId, name: 'OWNER' } } });
          const owner = await tx.user.create({ data: {
            businessId, roleId: ownerRole.id, email: input.email,
            fullName: input.fullName, passwordHash,
          }, select: { id: true } });
          await recordAuditLog(tx as unknown as PrismaClient, {
            businessId, userId: owner.id, correlationId: req.correlationId,
            action: 'BUSINESS_REGISTERED', entityType: 'BUSINESS', entityId: businessId, ipAddress: req.ip,
          });
        }));
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'P2002') {
          res.status(409).json({ userMessage: 'Unable to register with this email. Sign in if you already have an account, or use another email.' });
          return;
        }
        throw error;
      }
      res.status(201).json({ registered: true });
    }));
  }

  app.post(
    '/api/v1/auth/login',
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = parseBody(LoginRequestSchema, req.body, req.correlationId);
      const result = await loginWithPassword(prisma, {
        ...body,
        ipAddress: req.ip,
        correlationId: req.correlationId,
      });
      res.json(result);
    }),
  );

  app.post(
    '/api/v1/auth/mfa/verify',
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = parseBody(MfaVerifyRequestSchema, req.body, req.correlationId);
      const result = await verifyMfaLogin(prisma, {
        ...body,
        ipAddress: req.ip,
        correlationId: req.correlationId,
      });
      res.json(result);
    }),
  );

  // Connector device exchange: exchanges registered deviceId + secret for a short-lived connector JWT
  app.post(
    '/api/v1/auth/connector/token',
    authLimiter,
    asyncHandler(async (req, res) => {
      const { deviceId, deviceSecret } = parseBody(z.object({
        deviceId: z.string().uuid(), deviceSecret: z.string().regex(/^[a-f0-9]{64}$/i),
      }), req.body, req.correlationId);
      const device = await withConnectorLookup(deviceId, () => prisma.device.findFirst({
        where: { id: deviceId, deviceType: 'TALLY_CONNECTOR', isRevoked: false },
      }));
      if (!device || !device.secretHash || !/^[a-f0-9]{64}$/.test(device.secretHash)) {
        throw new AppError({
          errorCode: ErrorCodes.AUTH_UNAUTHORIZED,
          category: 'AUTHORIZATION',
          userMessage: 'Unknown or revoked connector device.',
          correlationId: req.correlationId,
          retryEligible: false,
          recommendedAction: 'Register the connector device from the Owner dashboard.',
          httpStatus: 401,
        });
      }
      const expectedHash = crypto.createHash('sha256').update(deviceSecret).digest('hex');
      if (!crypto.timingSafeEqual(Buffer.from(expectedHash), Buffer.from(device.secretHash))) {
        throw new AppError({
          errorCode: ErrorCodes.AUTH_UNAUTHORIZED,
          category: 'AUTHORIZATION',
          userMessage: 'Invalid connector device secret.',
          correlationId: req.correlationId,
          retryEligible: false,
          recommendedAction: 'Verify CONNECTOR_DEVICE_SECRET.',
          httpStatus: 401,
        });
      }

      const token = jwt.sign(
        { deviceId: device.id, businessId: device.businessId, type: 'connector' },
        env.CONNECTOR_TOKEN_SECRET,
        { expiresIn: '1h' },
      );
      res.json({ token, expiresInSeconds: 3600 });
    }),
  );

  // All routes below require authenticated JWT
  app.use('/api/v1', authenticateJwt);
  app.use('/api/v1', (req, _res, next) => withTenant(req.user!.businessId, next));
  app.use('/api/v1', apiLimiter);
  // Recheck account status/role so deactivation and role changes affect existing sessions.
  app.use('/api/v1', asyncHandler(async (req, res, next) => {
    const [user, revoked] = await Promise.all([
      prisma.user.findUnique({ where: { id: req.user!.userId }, include: { role: true } }),
      isAccessSessionRevoked(prisma, req.user!.businessId, req.user!.sessionKey),
    ]);
    if (revoked || !user?.isActive || user.businessId !== req.user!.businessId || !matchesSessionCredentials(user, req.user!.credentialVersion)) {
      res.status(401).json({ userMessage: 'Your session is no longer valid. Sign in again.' }); return;
    }
    req.user!.role = user.role.name;
    next();
  }));

  app.post('/api/v1/auth/logout', asyncHandler(async (req, res) => {
    const { businessId, sessionKey } = req.user!;
    await revokeAccessSession(prisma, businessId, sessionKey);
    gateway.disconnectSession?.(businessId, sessionKey);
    res.json({ signedOut: true });
  }));

  // --- Dashboard Summary ---
  app.get(
    '/api/v1/dashboard/summary',
    asyncHandler(async (req, res) => {
      const businessId = req.user!.businessId;
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);

      const [
        todayDrafts,
        pendingApprovals,
        postedInvoices,
        failedCount,
        tallyConnection,
        recentInvoices,
        recentEvents,
      ] = await Promise.all([
        prisma.invoiceDraft.findMany({
          where: { businessId, createdAt: { gte: startOfDay } },
          select: { grandTotal: true, status: true },
        }),
        prisma.invoiceDraft.count({ where: { businessId, status: 'PENDING_APPROVAL' } }),
        prisma.invoiceDraft.count({ where: { businessId, status: 'POSTED' } }),
        prisma.invoiceDraft.count({
          where: { businessId, status: { in: ['FAILED', 'POSTING_UNKNOWN'] } },
        }),
        prisma.tallyConnection.findUnique({ where: { businessId } }),
        prisma.invoiceDraft.findMany({
          where: { businessId },
          select: { id: true, status: true, createdAt: true, grandTotal: true,
            customer: { select: { name: true } }, tallyVoucher: { select: { voucherNumber: true, verificationStatus: true } } },
          orderBy: { createdAt: 'desc' },
          take: 8,
        }),
        prisma.auditLog.findMany({
          where: { businessId },
          select: { action: true, createdAt: true, entityType: true },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
      ]);

      const totalSalesToday = todayDrafts
        .filter((d) => d.status === 'POSTED')
        .reduce((sum, d) => sum + Number(d.grandTotal), 0);

      res.json({
        totalInvoicesToday: todayDrafts.length,
        totalSalesToday: totalSalesToday.toFixed(2),
        pendingApprovals,
        postedInvoices,
        failedTransactions: failedCount,
        connectorOnline: gateway.isConnectorOnline(businessId),
        tallyConnection,
        recentInvoices,
        recentEvents,
      });
    }),
  );

  app.get('/api/v1/sales/summary', requireRoles('OWNER'), asyncHandler(async (req, res) => {
    const period = parseBody(z.enum(salesPeriods).default('month'), req.query.period, req.correlationId);
    res.json(await getSalesSummary(prisma, req.user!.businessId, period, Boolean(options.previewAuth)));
  }));

  // --- Customers ---
  app.get(
    '/api/v1/customers',
    asyncHandler(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const customers = await prisma.customer.findMany({
        where: {
          businessId: req.user!.businessId,
          ...(q
            ? {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { mobile: { contains: q, mode: 'insensitive' } },
                  { tallyLedgerId: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        orderBy: { name: 'asc' },
        take: 100,
      });
      res.json({ customers });
    }),
  );

  app.post('/api/v1/customers/by-mobile', asyncHandler(async (req, res) => {
    const { mobile } = parseBody(z.object({ mobile: z.string().trim().max(30)
      .regex(/^[+0-9 ().-]+$/u).transform(value => value.replace(/[^0-9]/gu, '').replace(/^(?:91|0)(?=[0-9]{10}$)/u, ''))
      .pipe(z.string().regex(/^[6-9][0-9]{9}$/u, 'Enter a valid 10-digit Indian mobile number.')) }), req.body, req.correlationId);
    const { businessId } = req.user!;
    const select = { id: true, name: true, state: true, stateCode: true, status: true, billingAddress: true, gstin: true } as const;
    const matches = options.previewAuth
      ? await prisma.customer.findMany({ where: { businessId, status: 'ACTIVE', mobile: { in: [mobile, `+91${mobile}`] } }, select, take: 11 })
      : await prisma.$transaction(tx => tx.$queryRaw<Array<Pick<Customer, keyof typeof select>>>`
          SELECT "id", "name", "state", "stateCode", "status", "billingAddress", "gstin"
          FROM "customers"
          WHERE "businessId" = ${businessId}::uuid AND "status" = 'ACTIVE' AND "mobile" IS NOT NULL
            AND regexp_replace(regexp_replace("mobile", '[^0-9]', '', 'g'), '^(91|0)(?=[0-9]{10}$)', '') = ${mobile}
          ORDER BY "name"
          LIMIT 11
        `);
    res.json({ customers: matches.length > 10 ? [] : matches, tooMany: matches.length > 10 });
  }));

  app.post(
    '/api/v1/customers',
    requireRoles('OWNER', 'ACCOUNTANT', 'STAFF'),
    asyncHandler(async (req, res) => {
      const body = parseBody(CustomerUpsertSchema, req.body, req.correlationId);
      const businessId = req.user!.businessId;
      const business = await prisma.business.findUnique({ where: { id: businessId } });
      const companyName = !options.previewAuth ? business?.tallyCompanyName?.trim() : undefined;
      let liveLedger: TallyCustomer | undefined;
      if (companyName) {
        checkCustomerState(body.state, body.stateCode, body.gstin, req.correlationId);
        const { ledger } = await gateway.sendCommand<{ ledger: TallyCustomer }>(businessId, 'tally.create_customer', {
          companyName, customer: { name: body.name, address: body.billingAddress, state: body.state, gstin: body.gstin, mobile: body.mobile, email: body.email },
        }, req.correlationId, 40_000);
        liveLedger = ledger;
      }
      const customer = await prisma.customer.create({
        data: { ...body, businessId, ...(liveLedger ? { name: liveLedger.name, tallyLedgerId: liveLedger.tallyLedgerId, lastSyncedAt: new Date() } : {}) },
      });
      await recordAuditLog(prisma, {
        businessId: req.user!.businessId,
        userId: req.user!.userId,
        correlationId: req.correlationId,
        action: 'CUSTOMER_CREATED',
        entityType: 'CUSTOMER',
        entityId: customer.id,
        ipAddress: req.ip,
      });
      res.status(201).json({ customer });
    }),
  );

  app.post(
    '/api/v1/customers/sync-tally',
    requireRoles('OWNER', 'ACCOUNTANT'),
    asyncHandler(async (req, res) => {
      const business = await prisma.business.findUniqueOrThrow({ where: { id: req.user!.businessId }, select: { tallyCompanyName: true } });
      if (!business.tallyCompanyName?.trim()) {
        res.status(409).json({ userMessage: 'Set this business’s exact TallyPrime company before importing customer ledgers.' });
        return;
      }
      const result = await syncTallyCustomers(prisma, gateway, req.user!.businessId, business.tallyCompanyName.trim(), req.correlationId);
      await recordAuditLog(prisma, {
        businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId,
        action: 'TALLY_CUSTOMERS_SYNCED', entityType: 'CUSTOMER', metadata: result,
      });
      res.json(result);
    }),
  );

  // --- Products ---
  app.get('/api/v1/products/stock-alerts', requireRoles('OWNER'), asyncHandler(async (req, res) => {
    const { businessId } = req.user!;
    const catalog = await getLiveInvoiceStock(businessId, req.correlationId);
    if (!catalog) { res.json({ available: false, items: [] }); return; }
    const items = await prisma.product.findMany({
      where: { businessId, id: { in: catalog.countedProductIds }, isActive: true,
        reorderThreshold: { not: null } },
      select: { id: true, name: true, unit: true, stockQuantity: true, reorderThreshold: true },
      orderBy: { name: 'asc' },
    });
    res.json({ available: true, items: items.filter(item => item.reorderThreshold !== null && item.stockQuantity.lt(item.reorderThreshold)) });
  }));

  app.patch('/api/v1/products/:id/reorder-threshold', requireRoles('OWNER'), asyncHandler(async (req, res) => {
    const { businessId, userId } = req.user!;
    const id = parseBody(z.string().uuid(), req.params.id, req.correlationId);
    const { reorderThreshold } = parseBody(z.object({ reorderThreshold: StockLevelSchema.nullable() }), req.body, req.correlationId);
    const changed = await prisma.$transaction(async tx => {
      const result = await tx.product.updateMany({ where: { id, businessId, tallyStockItemId: { not: null } }, data: { reorderThreshold } });
      if (result.count) await recordAuditLog(tx as unknown as PrismaClient, {
        businessId, userId, correlationId: req.correlationId, action: 'STOCK_REORDER_THRESHOLD_UPDATED', entityType: 'PRODUCT', entityId: id,
        metadata: { reorderThreshold },
      });
      return result.count;
    });
    if (!changed) { res.status(404).json({ userMessage: 'Linked stock item not found.' }); return; }
    res.json({ reorderThreshold });
  }));

  app.get(
    '/api/v1/products',
    asyncHandler(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 160) : '';
      const forInvoice = req.query.forInvoice === 'true';
      if (req.query.refreshStock === 'true' && !options.previewAuth) {
        await getLiveInvoiceStock(req.user!.businessId, req.correlationId);
      }
      const liveStock = forInvoice ? await getLiveInvoiceStock(req.user!.businessId, req.correlationId) : undefined;
      const products = await prisma.product.findMany({
        where: {
          businessId: req.user!.businessId,
          ...(forInvoice ? { isActive: true } : {}),
          ...(liveStock ? { id: { in: liveStock.productIds } } : {}),
          ...(q
            ? {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { sku: { contains: q, mode: 'insensitive' } },
                  { hsnCode: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        orderBy: { name: 'asc' },
        take: 100,
      });
      res.json({ products });
    }),
  );

  app.get('/api/v1/products/tally-options', requireRoles('OWNER', 'ACCOUNTANT'), asyncHandler(async (req, res) => {
    const { businessId } = req.user!;
    const companyName = await stockCompany(businessId);
    if (!companyName) {
      res.json({ companyName: null, units: [], groups: [] });
      return;
    }
    const options = await gateway.sendCommand<{ companyName: string; units: string[]; groups: string[] }>(
      businessId, 'tally.stock_options', { companyName }, req.correlationId,
    );
    if (options?.companyName !== companyName || !Array.isArray(options.units) || !Array.isArray(options.groups)) {
      res.status(502).json({ userMessage: 'TallyPrime did not confirm the requested company for stock setup.' });
      return;
    }
    res.json(options);
  }));

  app.post(
    '/api/v1/products',
    requireRoles('OWNER', 'ACCOUNTANT'),
    asyncHandler(async (req, res) => {
      const { businessId, userId } = req.user!;
      const companyName = await stockCompany(businessId);
      if (companyName) {
        const product = await saveConnectedStock(prisma, gateway, { businessId, userId, companyName, correlationId: req.correlationId }, req.body);
        stockCatalogCache.invalidate(businessId);
        res.status(201).json({ product, tallyVerified: true });
        return;
      }
      const body = parseBody(ProductUpsertSchema, req.body, req.correlationId);
      const product = await prisma.product.create({
        data: { ...body, businessId: req.user!.businessId },
      });
      await recordAuditLog(prisma, {
        businessId: req.user!.businessId,
        userId: req.user!.userId,
        correlationId: req.correlationId,
        action: 'PRODUCT_CREATED',
        entityType: 'PRODUCT',
        entityId: product.id,
        ipAddress: req.ip,
      });
      res.status(201).json({ product });
    }),
  );

  // --- Voice & AI ---
  app.post('/api/v1/products/sync-tally', requireRoles('OWNER', 'ACCOUNTANT'), asyncHandler(async (req, res) => {
    stockCatalogCache.invalidate(req.user!.businessId);
    const { productIds: _ids, countedProductIds: _counted, aliases: _aliases, ...catalog } = await syncTallyStock(prisma, gateway, req.user!.businessId, req.correlationId);
    stockCatalogCache.invalidate(req.user!.businessId);
    await recordAuditLog(prisma, {
      businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId,
      action: 'TALLY_STOCK_SYNCED', entityType: 'PRODUCT', metadata: { syncedCount: catalog.syncedCount },
    });
    res.json(catalog);
  }));

  app.post(
    '/api/v1/voice/transcribe',
    inferenceLimiter,
    mediaCapacity.admit,
    audioUpload.single('audio'),
    mediaCapacity.run(async (req, res) => {
      if (!req.file) {
        throw new AppError({
          errorCode: ErrorCodes.VALIDATION_FAILED,
          category: 'VALIDATION',
          userMessage: 'Audio file is required.',
          correlationId: req.correlationId,
          retryEligible: true,
          recommendedAction: 'Record audio and try again.',
          httpStatus: 400,
        });
      }
      const mimeType = detectAudioType(req.file.buffer);
      if (!mimeType) {
        res.status(415).json({ userMessage: 'Upload supported WAV, WebM, MP4, Ogg, or MP3 audio.' });
        return;
      }
      const language = parseBody(speechLanguageSchema, req.body?.language ?? env.STT_LANGUAGE, req.correlationId);
      if (req.body?.processing === 'local') {
        res.status(422).json({ userMessage: 'Refresh VOXINVOICE to record using the configured speech provider.' });
        return;
      }
      if (!await authorizeCloudInference(prisma, req, res, 'transcription')) return;
      const businessId = req.user!.businessId;
      if (gateway.isConnectorOnline?.(businessId)) void getLiveInvoiceStock(businessId, req.correlationId).catch(() => undefined);
      let stt;
      try {
        const sealed = await savedSarvamCredential(prisma, businessId);
        if (!sealed) throw new SttUnavailableError('Ask your owner to add a Sarvam API key in Security & Privacy.');
        stt = await transcribeAudio(req.file.buffer, mimeType, language, openSarvamCredential(sealed, businessId));
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'Unknown STT provider error';
        throw new AppError({
          errorCode: ErrorCodes.STT_UNAVAILABLE,
          category: 'INTEGRATION',
          userMessage: err instanceof SttUnavailableError
            ? detail : 'Voice transcription is temporarily unavailable.',
          technicalDetails: err instanceof SttUnavailableError ? detail : undefined,
          correlationId: req.correlationId,
          retryEligible: true,
          recommendedAction: 'You can type or paste your command to continue.',
          httpStatus: 503,
        });
      }
      // VOXINVOICE keeps this upload in memory for request processing.
      await recordAuditLog(prisma, {
        businessId: req.user!.businessId,
        userId: req.user!.userId,
        correlationId: req.correlationId,
        action: 'VOICE_TRANSCRIBED',
        entityType: 'VOICE',
        metadata: { provider: stt.provider, language: stt.language, retained: false },
        ipAddress: req.ip,
      });
      res.json(stt);
    }),
  );

  app.post(
    '/api/v1/voice/interpret',
    inferenceLimiter,
    asyncHandler(async (req, res) => {
      const { transcript, format, customerId } = parseBody(z.object({
        transcript: z.string().trim().min(2).max(2000), format: z.enum(['buyer-first', 'spoken-invoice']).optional(),
        customerId: z.string().uuid().optional(),
      }), req.body, req.correlationId);
      const buyerFirst = format === 'buyer-first';
      const requireLiveStock = format !== undefined;
      const detailsStart = format === 'spoken-invoice' ? buyerDetailMarkers(transcript)[0]?.index : undefined;
      const commandText = detailsStart === undefined ? transcript : transcript.slice(0, detailsStart);
      const businessId = req.user!.businessId;
      const selectedBuyer = customerId ? await prisma.customer.findFirst({
        where: { id: customerId, businessId, status: 'ACTIVE' },
        select: { id: true, name: true, state: true, stateCode: true, status: true, gstin: true, billingAddress: true, mobile: true },
      }) : undefined;
      if (customerId && !selectedBuyer) {
        res.status(404).json({ userMessage: 'The selected customer is unavailable. Look up the mobile number again.' });
        return;
      }
      let natural = buyerFirst ? undefined : parseVoiceTranscriptRuleBased(commandText);
      if (selectedBuyer && natural?.intent === 'unknown') {
        const itemsOnly = parseVoiceTranscriptRuleBased(`Generate an invoice for Buyer with ${commandText}`);
        if (itemsOnly.items.some(item => item.quantity)) natural = itemsOnly;
      }
      const naturalInvoice = requireLiveStock && natural?.intent === 'create_invoice' && natural.customer_name && natural.items.length ? natural : undefined;
      const compactInvoice = requireLiveStock && !naturalInvoice ? parseBuyerFirstVoiceInvoice(transcript, !buyerFirst) : undefined;
      const spokenInvoice = naturalInvoice ?? compactInvoice;
      if (buyerFirst && !spokenInvoice) throw new AppError({
        errorCode: ErrorCodes.VALIDATION_FAILED, category: 'VALIDATION', correlationId: req.correlationId, httpStatus: 422,
        retryEligible: true, userMessage: 'Say the buyer or dealer name first, then the quantity, unit and name of each product.',
        recommendedAction: 'Correct the transcript or record again in that order.',
      });
      const useSarvam = !buyerFirst && env.LLM_PROVIDER === 'sarvam' &&
        (natural?.intent === 'create_invoice' || natural?.intent === 'unknown') &&
        !(spokenInvoice ?? natural).items.some(item => item.unit_price || item.price_needs_review);
      const [sarvamInvoice, prefetchedStock] = await Promise.all([
        useSarvam ? authorizeCloudInference(prisma, req, res, 'interpretation').then(allowed =>
          allowed ? extractSarvamInvoice(commandText) : undefined) : undefined,
        useSarvam && (spokenInvoice || natural?.intent === 'create_invoice')
          ? getLiveInvoiceStock(businessId, req.correlationId) : undefined,
      ]);
      const localInvoice = spokenInvoice ?? (natural?.intent === 'create_invoice' ? natural : undefined);
      const acceptSarvam = sarvamInvoice && matchesLocalInvoice(sarvamInvoice, localInvoice);
      const { command, provider: interpretationProvider } = acceptSarvam
        ? { command: sarvamInvoice, provider: 'sarvam' }
        : spokenInvoice
          ? { command: spokenInvoice, provider: 'local-rules' }
          : await extractVoiceIntent(commandText, req.correlationId,
            env.LLM_PROVIDER !== 'sarvam' && await authorizeCloudInference(prisma, req, res, 'interpretation'));
      const extracted = {
        ...command,
        ...(detailsStart === undefined ? {} : { buyer_details: compactInvoice?.buyer_details ?? parseVoiceBuyerDetails(transcript) }),
        ...(selectedBuyer && command.intent === 'create_invoice' ? { customer_name: selectedBuyer.name } : {}),
      };
      const needsStock = extracted.intent === 'create_invoice' || extracted.intent === 'add_item' || extracted.intent === 'update_item';
      const catalog = needsStock ? prefetchedStock ?? await getLiveInvoiceStock(businessId, req.correlationId) : undefined;
      if (requireLiveStock && needsStock && !catalog && !options.previewAuth) throw new AppError({
        errorCode: ErrorCodes.CONNECTOR_OFFLINE, category: 'INTEGRATION', correlationId: req.correlationId, httpStatus: 503,
        retryEligible: true, userMessage: 'Connect TallyPrime to look up the products, units, HSN codes and GST rates for this invoice.',
        recommendedAction: 'Check the company connection in TallyPrime Integration.',
      });
      if (!selectedBuyer && !options.previewAuth && extracted.intent === 'create_invoice' && extracted.customer_name && catalog?.companyName &&
          gateway.isConnectorOnline(businessId)) {
        await syncTallyCustomers(prisma, gateway, businessId, catalog.companyName, req.correlationId, extracted.customer_name);
      }
      const vocabulary = await loadVoiceVocabulary(prisma, businessId, extracted);
      const resolution = await resolveVoiceEntities(prisma, businessId, extracted, catalog?.productIds, catalog?.issues,
        catalog?.aliases, vocabulary, extracted.intent === 'create_invoice' ? selectedBuyer ?? undefined : undefined);

      await recordAuditLog(prisma, {
        businessId: req.user!.businessId,
        userId: req.user!.userId,
        correlationId: req.correlationId,
        action: 'VOICE_COMMAND_INTERPRETED',
        entityType: 'VOICE',
        metadata: {
          intent: extracted.intent,
          provider: interpretationProvider,
          clarificationsCount: resolution.clarificationsNeeded.length,
        },
        ipAddress: req.ip,
      });

      res.json({ ...resolution, interpretationProvider, stockSource: catalog?.companyName,
        ...(requireLiveStock ? { pricing: buyerFirst ? 'catalog' : 'owner' } : {}) });
    }),
  );

  app.post('/api/v1/voice/buyer-details', inferenceLimiter, asyncHandler(async (req, res) => {
    const { transcript } = parseBody(z.object({ transcript: z.string().trim().min(2).max(2000) }), req.body, req.correlationId);
    res.json({ details: parseVoiceBuyerDetails(transcript, true) });
  }));

  app.post('/api/v1/voice/prices', inferenceLimiter, asyncHandler(async (req, res) => {
    const { transcript, lines } = parseBody(z.object({
      transcript: z.string().trim().min(2).max(2000),
      lines: z.array(z.object({ index: z.number().int().min(0).max(99),
        spokenName: z.string().trim().min(1).max(160), productName: z.string().trim().min(1).max(160),
        unit: z.string().trim().min(1).max(32).optional() })).min(1).max(100),
    }), req.body, req.correlationId);
    const key = (name: string) => normalizeVoiceName(canonicalStockTerm(name));
    const entries = transcript.split(/\s*;\s*|,\s+|\s+(?:ಮತ್ತು|ಆಮೇಲೆ|ಹಾಗೂ|and|और|एंड)\s+/iu);
    const matched = new Map<number, string>();
    const repeated = new Set<number>();
    let unresolved = 0;
    for (const entry of entries.filter(part => part.trim())) {
      const { name } = splitSpokenPrice(entry, true);
      const nameKey = key(name);
      const options = lines.filter(line => key(line.spokenName) === nameKey || key(line.productName) === nameKey);
      if (!nameKey || options.length !== 1) { unresolved++; continue; }
      const { index, unit } = options[0]!;
      const { unitPrice } = splitSpokenPrice(entry, true, unit);
      if (!unitPrice) { unresolved++; continue; }
      if (matched.has(index)) { repeated.add(index); continue; }
      matched.set(index, unitPrice);
    }
    res.json({ prices: [...matched].flatMap(([index, unitPrice]) => repeated.has(index) ? [] : [{ index, unitPrice }]),
      unresolved: unresolved + repeated.size });
  }));

  app.post('/api/v1/voice/vocabulary', requireRoles('OWNER', 'ACCOUNTANT'), asyncHandler(async (req, res) => {
    const { kind, phrase, targetId } = parseBody(z.object({
      kind: z.enum(['customer', 'product']),
      phrase: z.string().trim().min(2).max(200).regex(/^[\p{L}\p{M}\p{N}\p{P}\p{Zs}\u200c\u200d]+$/u),
      targetId: z.string().uuid(),
    }), req.body, req.correlationId);
    const businessId = req.user!.businessId;
    const result = await rememberVoiceVocabulary(prisma, businessId, kind, phrase, targetId);
    if ('error' in result) {
      res.status(409).json({ userMessage: result.error });
      return;
    }
    await recordAuditLog(prisma, { businessId, userId: req.user!.userId, correlationId: req.correlationId,
      action: 'VOICE_ALIAS_SAVED', entityType: kind === 'customer' ? 'CUSTOMER' : 'PRODUCT', entityId: targetId });
    res.json(result);
  }));

  // --- Invoice Drafts, Approvals, Tally Posting and PDF ---
  app.get(
    '/api/v1/invoices/drafts',
    asyncHandler(async (req, res) => {
      const { status, supplyType, search, before, beforeId } = parseBody(z.object({
        status: z.nativeEnum(DraftStatus).optional(),
        supplyType: z.enum(['INTRA_STATE', 'INTER_STATE']).optional(),
        search: z.string().trim().max(160).optional(),
        before: z.string().datetime().optional(),
        beforeId: z.string().uuid().optional(),
      }).refine(query => Boolean(query.before) === Boolean(query.beforeId)), req.query, req.correlationId);
      const date = before ? new Date(before) : undefined;
      const contains = search ? { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const } : undefined;
      const pageSize = 100;
      const drafts = await prisma.invoiceDraft.findMany({
        where: {
          businessId: req.user!.businessId,
          status, supplyType,
          ...(date && beforeId ? { OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: beforeId } }] } : {}),
          ...(contains ? { AND: [{ OR: [
            { customer: { name: contains } }, { contentHash: contains }, { items: { some: { productName: contains } } },
          ] }] } : {}),
        },
        include: {
          customer: true,
          items: true,
          approvals: { where: { isInvalidated: false }, include: { approvedBy: { select: { id: true, fullName: true } } } },
          tallyVoucher: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: pageSize + 1,
      });
      const page = drafts.slice(0, pageSize);
      const last = drafts.length > pageSize ? page.at(-1) : undefined;
      res.json({ drafts: page.map(invoiceResponse), nextPage: last ? { before: last.createdAt, beforeId: last.id } : null });
    }),
  );

  app.post(
    '/api/v1/invoices/drafts',
    asyncHandler(async (req, res) => {
      const body = parseBody(CreateDraftRequestSchema, req.body, req.correlationId);
      const businessId = req.user!.businessId;
      if (options.previewTallyHealth || body.usesOwnerPricing || body.voiceTranscript || body.items.some(item => item.expectedStock)) {
        const catalog = await getLiveInvoiceStock(businessId, req.correlationId);
        if (catalog && body.items.some(item => !catalog.productIds.includes(item.productId))) {
          res.status(409).json({
            userMessage: 'One or more selected items are unavailable for invoicing in current TallyPrime stock. Refresh your invoice preview.',
          });
          return;
        }
      }
      const { voiceTranscript: _transcript, ...invoice } = body;
      const draft = await createInvoiceDraft(prisma, {
        ...invoice,
        businessId,
        userId: req.user!.userId,
        userRole: req.user!.role,
        correlationId: body.correlationId ?? req.correlationId,
        ipAddress: req.ip,
      });
      gateway.broadcastToBusiness(req.user!.businessId, 'draft.created', { draftId: draft.id });
      res.status(201).json({ draft: invoiceResponse(draft) });
    }),
  );

  app.put(
    '/api/v1/invoices/drafts/:id',
    asyncHandler(async (req, res) => {
      const body = parseBody(UpdateDraftRequestSchema, req.body, req.correlationId);
      const draft = await updateInvoiceDraft(prisma, {
        ...body,
        draftId: String(req.params.id),
        businessId: req.user!.businessId,
        userId: req.user!.userId,
        userRole: req.user!.role,
        correlationId: req.correlationId,
        ipAddress: req.ip,
      });
      gateway.broadcastToBusiness(req.user!.businessId, 'draft.updated', { draftId: draft.id });
      res.json({ draft: invoiceResponse(draft) });
    }),
  );

  async function generateInvoicePdf(req: Request, draftId: string) {
    const pdf = await generateVerifiedInvoicePdf(prisma, {
      businessId: req.user!.businessId, draftId, correlationId: req.correlationId,
    });
    await recordAuditLog(prisma, {
      businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId,
      action: 'INVOICE_PDF_GENERATED', entityType: 'INVOICE_DRAFT', entityId: draftId,
      metadata: { fileName: pdf.fileName }, ipAddress: req.ip,
    });
    return { fileName: pdf.fileName };
  }

  async function prepareFinalInvoice(req: Request, draftId: string) {
    stockCatalogCache.invalidate(req.user!.businessId);
    try {
      return { pdf: await generateInvoicePdf(req, draftId) };
    } catch (error) {
      logger.warn({ correlationId: req.correlationId, errorName: error instanceof Error ? error.name : 'Unknown' },
        'Verified invoice PDF generation failed');
      return { pdf: null, pdfWarning: 'Invoice saved in TallyPrime. Use Generate PDF in All Invoices to retry the PDF.' };
    }
  }

  app.post('/api/v1/invoices/drafts/:id/issue', asyncHandler(async (req, res) => {
    const { version, contentHash } = parseBody(z.object({ version: z.number().int().positive(), contentHash: z.string().length(64) }), req.body, req.correlationId);
    const { businessId, userId } = req.user!;
    const draftId = parseBody(z.string().uuid(), req.params.id, req.correlationId);
    if (options.previewAuth) { res.status(409).json({ userMessage: 'The draft is saved. Issue invoices from the signed-in live workspace.' }); return; }
    const voucher = await postApprovedDraftToTally(prisma, gateway, {
      businessId, userId, draftId, idempotencyKey: draftId, reviewedVersion: version, expectedContentHash: contentHash,
      correlationId: req.correlationId, ipAddress: req.ip,
    });
    const verified = voucher.verificationStatus === 'VERIFIED';
    if (verified) gateway.broadcastToBusiness(businessId, 'voucher.posted', { draftId, voucherNumber: voucher.voucherNumber });
    res.json({ voucher, ...(verified ? await prepareFinalInvoice(req, draftId) : { pdf: null }) });
  }));

  app.post(
    '/api/v1/invoices/drafts/:id/approval',
    requireRoles('OWNER'),
    asyncHandler(async (req, res) => {
      const body = parseBody(ApprovalDecisionSchema, req.body, req.correlationId);
      if (body.postToTally && (body.decision !== 'APPROVED' || options.previewAuth)) {
        res.status(409).json({ userMessage: 'Saving to TallyPrime is available for owner-approved invoices in the signed-in live application.' });
        return;
      }
      const result = await decideInvoiceApproval(prisma, {
        ...body,
        draftId: String(req.params.id),
        businessId: req.user!.businessId,
        userId: req.user!.userId,
        userRole: req.user!.role,
        correlationId: req.correlationId,
        ipAddress: req.ip,
      });
      gateway.broadcastToBusiness(req.user!.businessId, 'draft.approval', {
        draftId: result.draft.id,
        decision: body.decision,
      });
      if (!body.postToTally) {
        res.json({ approval: result.approval, draft: invoiceResponse(result.draft) });
        return;
      }
      const voucher = await postApprovedDraftToTally(prisma, gateway, {
        businessId: req.user!.businessId, userId: req.user!.userId, draftId: result.draft.id,
        idempotencyKey: result.draft.id, expectedContentHash: body.expectedContentHash,
        correlationId: req.correlationId, ipAddress: req.ip,
      });
      if (voucher.verificationStatus === 'VERIFIED') gateway.broadcastToBusiness(req.user!.businessId, 'voucher.posted', {
        draftId: result.draft.id, voucherNumber: voucher.voucherNumber,
      });
      const finalInvoice = voucher.verificationStatus === 'VERIFIED' ? await prepareFinalInvoice(req, result.draft.id) : { pdf: null };
      res.json({ approval: result.approval, voucher, ...finalInvoice });
    }),
  );

  app.post(
    '/api/v1/invoices/drafts/:id/post-tally',
    requireRoles('OWNER', 'ACCOUNTANT'),
    asyncHandler(async (req, res) => {
      const body = parseBody(PostVoucherRequestSchema, req.body, req.correlationId);
      if (options.previewAuth) {
        res.status(503).json({ userMessage: 'TallyPrime posting requires the standard backend and a live connector.' });
        return;
      }
      const voucher = await postApprovedDraftToTally(prisma, gateway, {
        businessId: req.user!.businessId,
        userId: req.user!.userId,
        draftId: String(req.params.id),
        idempotencyKey: body.idempotencyKey,
        expectedContentHash: body.expectedContentHash,
        correlationId: req.correlationId,
        ipAddress: req.ip,
      });
      if (voucher.verificationStatus === 'VERIFIED') gateway.broadcastToBusiness(req.user!.businessId, 'voucher.posted', {
        draftId: String(req.params.id),
        voucherNumber: voucher.voucherNumber,
      });
      const finalInvoice = voucher.verificationStatus === 'VERIFIED' ? await prepareFinalInvoice(req, voucher.draftId) : { pdf: null };
      res.json({ voucher, ...finalInvoice });
    }),
  );

  app.post(
    '/api/v1/invoices/drafts/:id/pdf',
    asyncHandler(async (req, res) => {
      res.json(await generateInvoicePdf(req, String(req.params.id)));
    }),
  );

  app.get(
    '/api/v1/invoices/drafts/:id/pdf/download',
    asyncHandler(async (req, res) => {
      const draft = await prisma.invoiceDraft.findFirst({
        where: { id: String(req.params.id), businessId: req.user!.businessId },
        include: { tallyVoucher: { select: { verificationStatus: true } } },
      });
      const file = draft?.pdfPath && draft.tallyVoucher?.verificationStatus === 'VERIFIED'
        ? await privatePdfPath(draft.pdfPath) : undefined;
      if (!file) {
        res.status(404).json({ error: 'PDF not generated yet' });
        return;
      }
      await recordAuditLog(prisma, { businessId: req.user!.businessId, userId: req.user!.userId,
        correlationId: req.correlationId, action: 'INVOICE_PDF_DOWNLOADED', entityType: 'INVOICE_DRAFT',
        entityId: String(req.params.id), ipAddress: req.ip }, true);
      res.download(file, error => { if (error && !res.headersSent) res.sendStatus(404); });
    }),
  );

  // --- Handwritten Bill Scanner & Direct Invoice PDF ---
  const imageUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 1, parts: 3, fieldSize: 32000 },
  });

  app.post(
    '/api/v1/bills/scan',
    inferenceLimiter,
    mediaCapacity.admit,
    imageUpload.single('image'),
    mediaCapacity.run(async (req, res) => {
      const overrideText =
        parseBody(z.string().trim().max(32000).optional(), req.body?.overrideText, req.correlationId);
      if (!req.file && !overrideText) {
        throw new AppError({
          errorCode: ErrorCodes.VALIDATION_FAILED,
          category: 'VALIDATION',
          userMessage: 'Upload a bill image or provide bill text to scan.',
          correlationId: req.correlationId,
          retryEligible: false,
          recommendedAction: 'Select an image file and try again.',
          httpStatus: 400,
        });
      }
      const result = await scanHandwrittenBillImage(
        req.file?.buffer ?? Buffer.alloc(0),
        req.file?.mimetype ?? 'image/jpeg',
        overrideText,
        req.correlationId,
        async () => !inferenceProviders().scan || await authorizeCloudInference(prisma, req, res, 'scan'),
      );
      if (!result) return;
      const businessId = req.user!.businessId;
      // Keep the scan available even if the live company cannot be reached.
      const warnings = [...(result.warnings ?? [])];
      const company = await stockCompany(businessId);
      let catalog: Awaited<ReturnType<typeof getLiveInvoiceStock>>;
      if (result.items.length && company) {
        try {
          catalog = await getLiveInvoiceStock(businessId, req.correlationId);
        } catch {
          warnings.push('TallyPrime stock is unavailable. Reconnect and use Look up stock & HSN on each line.');
        }
      }
      if (catalog && result.customerName) {
        try {
          await syncTallyCustomers(prisma, gateway, businessId, catalog.companyName, req.correlationId, result.customerName);
        } catch {
          warnings.push('The buyer could not be checked in TallyPrime. Review the buyer before issuing.');
        }
      }
      const items = await Promise.all(result.items.map(async item => ({
        ...item, ...(company && !catalog ? { candidates: [], matchedProduct: null } : await matchBillProduct(prisma, businessId, item, catalog)),
      })));
      res.json({ ...result, warnings, stockSource: catalog?.companyName, items });
    }),
  );

  app.post('/api/v1/bills/match-product', asyncHandler(async (req, res) => {
    const body = parseBody(z.object({ productName: z.string().trim().max(200), hsnCode: z.string().trim().max(8).optional() }), req.body, req.correlationId);
    const businessId = req.user!.businessId;
    const catalog = await getLiveInvoiceStock(businessId, req.correlationId);
    res.json(await matchBillProduct(prisma, businessId, body, catalog));
  }));

  const CreateScannedBillInvoiceSchema = z.object({
    customerName: z.string().trim().min(1).max(200),
    place: z.string().trim().max(500),
    items: z.array(ScannedBillItemSchema.extend({
      unitPrice: OwnerUnitPriceSchema,
      gstRatePercent: ScannedBillItemSchema.shape.gstRatePercent.removeDefault(),
    })).min(1),
  });

  app.post(
    '/api/v1/bills/create-invoice',
    asyncHandler(async (req, res) => {
      const body = parseBody(CreateScannedBillInvoiceSchema, req.body, req.correlationId);
      const businessId = req.user!.businessId;
      const customers = await prisma.customer.findMany({
        where: { businessId, status: 'ACTIVE', name: { equals: body.customerName.trim(), mode: 'insensitive' } },
      });
      const customer = customers.length === 1 ? customers[0] : undefined;
      if (customers.length > 1) {
        res.status(422).json({ userMessage: 'More than one customer has that name. Resolve the duplicate buyer before saving.' });
        return;
      }

      const draftItems = [];
      for (const item of body.items) {
        const name = item.productName.trim();
        const products = await prisma.product.findMany({ where: {
          businessId, isActive: true,
          ...(item.productId ? { id: { in: [item.productId] } } : { OR: [{ name: { equals: name, mode: 'insensitive' } }, { sku: { equals: name, mode: 'insensitive' } }] }),
        } });
        const product = products.length === 1 ? products[0] : undefined;
        if (!product || (product.name.toLowerCase() !== name.toLowerCase() && product.sku.toLowerCase() !== name.toLowerCase())) {
          res.status(422).json({ userMessage: `Resolve "${name}" to an exact name or SKU from Products & Inventory.` });
          return;
        }
        if (!/^\d{4,8}$/.test(product.hsnCode) || (item.hsnCode && item.hsnCode !== product.hsnCode)) {
          res.status(409).json({ userMessage: `The HSN code for "${name}" changed or is missing. Look up the stock item again before creating a draft.` });
          return;
        }
        if (product.unit.toLowerCase() !== item.unit.trim().toLowerCase() ||
            Number(product.gstRatePercent) !== Number(item.gstRatePercent)) {
          res.status(409).json({ userMessage: `The unit or GST of "${name}" differs from the verified stock master. Review the bill and stock master before creating a draft.` });
          return;
        }
        draftItems.push({
          productId: product.id, quantity: item.quantity, unit: product.unit, discountPercent: '0', ownerUnitPrice: item.unitPrice,
          expectedStock: { hsnCode: product.hsnCode, gstRatePercent: item.gstRatePercent, unitPrice: item.unitPrice },
        });
      }

      const draft = await createInvoiceDraft(prisma, {
        businessId: req.user!.businessId,
        userId: req.user!.userId,
        ...(customer ? { customerId: customer.id } : { draftBuyerName: body.customerName }),
        items: draftItems,
        userRole: req.user!.role,
        usesOwnerPricing: true,
        correlationId: req.correlationId,
        ipAddress: req.ip,
      });

      res.status(201).json({ draft: invoiceResponse(draft), buyerVerified: Boolean(customer), pdf: null });
    }),
  );

  // --- Tally Integration & Devices ---
  app.get(
    '/api/v1/tally/status',
    asyncHandler(async (req, res) => {
      const businessId = req.user!.businessId;
      const [connection, devices, errors, business] = await Promise.all([
        prisma.tallyConnection.findUnique({ where: { businessId } }),
        prisma.device.findMany({
          where: { businessId, deviceType: 'TALLY_CONNECTOR' },
          orderBy: { registeredAt: 'desc' },
        }),
        prisma.integrationError.findMany({
          where: { businessId },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
        prisma.business.findUnique({ where: { id: businessId }, select: { tallyCompanyName: true } }),
      ]);
      const [localReadOnly, local] = await Promise.all([options.previewTallyHealth?.(), gateway.localHealth?.(businessId)]);
      const connectorOnline = gateway.isConnectorOnline(businessId);
      const remote = !options.previewAuth && !local && connectorOnline
        ? await gateway.postingHealth?.(businessId, req.correlationId) : undefined;
      res.json({
        connectorOnline,
        expectedCompanyName: business?.tallyCompanyName ?? undefined,
        connection: localReadOnly ?? local ?? remote ?? connection,
        ...(localReadOnly ? { localReadOnly: true } : {}),
        ...(local ? { localLive: true } : {}),
        devices: devices.map(({ secretHash: _s, ...rest }) => rest),
        errors,
      });
    }),
  );

  app.post('/api/v1/tally/setup-posting', requireRoles('OWNER'), asyncHandler(async (req, res) => {
    const businessId = req.user!.businessId;
    const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId } });
    if (options.previewAuth || !business.tallyCompanyName) {
      res.status(409).json({ userMessage: 'Open the signed-in live application with a configured TallyPrime company.' });
      return;
    }
    const result = await gateway.sendCommand<{ companyName: string; created: string[] }>(
      businessId, 'tally.setup_posting', { companyName: business.tallyCompanyName }, req.correlationId, 90_000,
    );
    await recordAuditLog(prisma, { businessId, userId: req.user!.userId, correlationId: req.correlationId,
      action: 'TALLY_POSTING_LEDGERS_CONFIGURED', entityType: 'BUSINESS', entityId: businessId, metadata: result });
    res.json(result);
  }));

  app.post(
    '/api/v1/tally/devices',
    requireRoles('OWNER'),
    asyncHandler(async (req, res) => {
      const { deviceName } = parseBody(z.object({ deviceName: z.string().trim().min(1).max(120).optional() }), req.body ?? {}, req.correlationId);
      const rawSecret = crypto.randomBytes(32).toString('hex');
      const secretHash = crypto.createHash('sha256').update(rawSecret).digest('hex');
      const device = await prisma.$transaction(async tx => {
        const created = await tx.device.create({
          data: {
            businessId: req.user!.businessId,
            userId: req.user!.userId,
            deviceName: deviceName ?? 'Owner Windows Tally Connector',
            deviceType: 'TALLY_CONNECTOR',
            secretHash,
          },
        });
        await recordAuditLog(tx as unknown as PrismaClient, {
          businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId,
          action: 'CONNECTOR_DEVICE_REGISTERED', entityType: 'DEVICE', entityId: created.id,
        });
        return created;
      });
      res.status(201).json({
        deviceId: device.id,
        deviceName: device.deviceName,
        deviceSecret: rawSecret, // Shown once at registration
      });
    }),
  );

  app.post(
    '/api/v1/tally/devices/:id/revoke',
    requireRoles('OWNER'),
    asyncHandler(async (req, res) => {
      const deviceId = parseBody(z.string().uuid(), req.params.id, req.correlationId);
      const revoked = await prisma.$transaction(async tx => {
        const result = await tx.device.updateMany({
          where: { id: deviceId, businessId: req.user!.businessId, deviceType: 'TALLY_CONNECTOR' },
          data: { isRevoked: true },
        });
        if (result.count) await recordAuditLog(tx as unknown as PrismaClient, {
          businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId,
          action: 'CONNECTOR_DEVICE_REVOKED', entityType: 'DEVICE', entityId: deviceId,
        });
        return result.count > 0;
      });
      if (revoked) gateway.disconnectDevice?.(req.user!.businessId, deviceId);
      res.status(revoked ? 200 : 404).json({ revoked });
    }),
  );

  app.get('/api/v1/business/settings', asyncHandler(async (req, res) => {
    const business = await prisma.business.findUniqueOrThrow({ where: { id: req.user!.businessId } });
    res.json({ stateCode: business.stateCode, buyerBillingStates });
  }));

  app.get('/api/v1/privacy/notice', asyncHandler(async (req, res) => {
    const policy = await cloudProcessingPolicy(prisma, req.user!.businessId);
    res.json({ version: cloudNoticeVersion(), providers: inferenceProviders(), cloudEnabled: policy?.enabled === true,
      sarvamTranscriptionModel: sarvamSpeechModel, defaultSpeechLanguage: env.LOCAL_STT_DEFAULT_LANGUAGE,
      geminiFreeMediaNotice: geminiFreeMediaNotice(),
      contactEmail: policy?.contactEmail || null });
  }));

  if (!options.previewAuth) {
    app.get('/api/v1/speech/sarvam', requireRoles('OWNER'), asyncHandler(async (req, res) => {
      res.json({ configured: Boolean(await savedSarvamCredential(prisma, req.user!.businessId)) });
    }));
    app.put('/api/v1/speech/sarvam', requireRoles('OWNER'), asyncHandler(async (req, res) => {
      const { apiKey } = parseBody(z.object({ apiKey: z.string().trim().regex(/^[A-Za-z0-9_-]{20,200}$/).nullable() }).strict(),
        req.body, req.correlationId);
      const { businessId, userId } = req.user!;
      const where = { businessId_key: { businessId, key: sarvamSetting } };
      await prisma.$transaction(async tx => {
        if (apiKey) {
          const value = sealSarvamCredential(apiKey, businessId);
          await tx.systemSetting.upsert({ where, create: { businessId, key: sarvamSetting, value }, update: { value } });
        } else {
          await tx.systemSetting.deleteMany({ where: { businessId, key: sarvamSetting } });
        }
        await recordAuditLog(tx as unknown as PrismaClient, {
          businessId, userId, correlationId: req.correlationId, entityType: 'BUSINESS', entityId: businessId,
          action: apiKey ? 'SARVAM_CREDENTIAL_SAVED' : 'SARVAM_CREDENTIAL_REMOVED',
        }, true);
      });
      res.json({ configured: Boolean(apiKey) });
    }));
  }

  app.get('/api/v1/compliance/settings', requireRoles('OWNER'), asyncHandler(async (req, res) => {
    const businessId = req.user!.businessId;
    const [privacy, tax] = await Promise.all([
      cloudProcessingPolicy(prisma, businessId),
      prisma.systemSetting.findUnique({ where: { businessId_key: { businessId, key: 'Gst.EInvoicePolicy' } }, select: { value: true } }),
    ]);
    res.json({ privacy: privacy ?? { enabled: false, contactEmail: '' },
      eInvoicePolicy: EInvoicePolicySchema.safeParse(tax?.value).data ?? null });
  }));

  app.put('/api/v1/compliance/settings', requireRoles('OWNER'), asyncHandler(async (req, res) => {
    const body = parseBody(z.object({ privacy: CloudProcessingPolicySchema, eInvoicePolicy: EInvoicePolicySchema.nullable() }), req.body, req.correlationId);
    const { businessId, userId } = req.user!;
    if (options.previewAuth) { res.status(403).json({ userMessage: 'Change compliance settings in the signed-in live application.' }); return; }
    await prisma.$transaction(async tx => {
      for (const [key, value] of [[cloudProcessingKey, body.privacy], ['Gst.EInvoicePolicy', body.eInvoicePolicy ?? 'UNREVIEWED']] as const) {
        await tx.systemSetting.upsert({ where: { businessId_key: { businessId, key } },
          create: { businessId, key, value }, update: { value } });
      }
      await recordAuditLog(tx as unknown as PrismaClient, { businessId, userId, correlationId: req.correlationId,
        action: 'COMPLIANCE_SETTINGS_CHANGED', entityType: 'BUSINESS', entityId: businessId,
        metadata: { eInvoicePolicy: body.eInvoicePolicy, cloudEnabled: body.privacy.enabled } });
    });
    res.json(body);
  }));

  app.get('/api/v1/privacy/requests', requireRoles('OWNER'), asyncHandler(async (req, res) => {
    if (options.previewAuth) { res.json({ requests: [] }); return; }
    const records = await prisma.systemSetting.findMany({
      where: { businessId: req.user!.businessId, key: { startsWith: privacyRequestPrefix } },
      orderBy: { updatedAt: 'desc' }, take: 100,
    });
    const requests = records.flatMap(row => {
      const request = PrivacyRequestRecord.safeParse(row.value);
      return request.success ? [{ id: row.key.slice(privacyRequestPrefix.length), ...request.data }] : [];
    });
    res.json({ requests });
  }));

  app.post('/api/v1/privacy/requests', requireRoles('OWNER'), asyncHandler(async (req, res) => {
    if (options.previewAuth) { res.status(403).json({ userMessage: 'Record privacy requests in the signed-in live application.' }); return; }
    const input = parseBody(PrivacyRequestInput, req.body, req.correlationId);
    const { businessId, userId } = req.user!;
    const id = crypto.randomUUID();
    const record = { ...input, receivedAt: new Date().toISOString(), status: 'OPEN' as const };
    await prisma.$transaction(async tx => {
      await tx.systemSetting.create({ data: { businessId, key: privacyRequestPrefix + id, value: record } });
      await recordAuditLog(tx as unknown as PrismaClient, { businessId, userId, correlationId: req.correlationId,
        action: 'PRIVACY_REQUEST_RECORDED', entityType: 'PRIVACY', entityId: id, metadata: { type: record.type } });
    });
    res.status(201).json({ id, ...record });
  }));

  app.patch('/api/v1/privacy/requests/:id', requireRoles('OWNER'), asyncHandler(async (req, res) => {
    if (options.previewAuth) { res.status(403).json({ userMessage: 'Review privacy requests in the signed-in live application.' }); return; }
    const id = parseBody(z.string().uuid(), req.params.id, req.correlationId);
    const { status, expectedStatus } = parseBody(z.object({ status: PrivacyRequestStatus, expectedStatus: PrivacyRequestStatus }), req.body, req.correlationId);
    const { businessId, userId } = req.user!;
    const key = privacyRequestPrefix + id;
    const result = await prisma.$transaction(async tx => {
      const row = await tx.systemSetting.findUnique({ where: { businessId_key: { businessId, key } } });
      const record = PrivacyRequestRecord.safeParse(row?.value).data;
      if (!row || !record) return 404;
      if (record.status !== expectedStatus) return 409;
      const changed = await tx.systemSetting.updateMany({ where: { id: row.id, businessId, updatedAt: row.updatedAt },
        data: { value: { ...record, status } } });
      if (changed.count !== 1) return 409;
      await recordAuditLog(tx as unknown as PrismaClient, { businessId, userId, correlationId: req.correlationId,
        action: 'PRIVACY_REQUEST_STATUS_CHANGED', entityType: 'PRIVACY', entityId: id, metadata: { status } });
      return 200;
    });
    if (result === 200) res.json({ id, status });
    else res.status(result).json({ userMessage: result === 404 ? 'Privacy request unavailable.' : 'The request changed. Refresh and retry.' });
  }));

  app.post('/api/v1/invoices/drafts/:id/reconcile', asyncHandler(async (req, res) => {
    const draft = await prisma.invoiceDraft.findFirst({ where: { id: String(req.params.id), businessId: req.user!.businessId }, include: { business: true, tallyVoucher: true } });
    if (!draft?.tallyVoucher) { res.status(404).json({ userMessage: 'No posting attempt found for this invoice.' }); return; }
    const voucher = draft.tallyVoucher;
    if (voucher.verificationStatus === 'VERIFIED') {
      res.json({ verified: true, voucherNumber: voucher.voucherNumber, ...await prepareFinalInvoice(req, draft.id) });
      return;
    }
    if (voucher.verificationStatus === 'REJECTED') { res.status(409).json({ userMessage: 'TallyPrime rejected the previous attempt. Fix the issue and retry posting from All Invoices.' }); return; }
    if (voucher.verificationStatus === 'PENDING' && Date.now() - new Date(voucher.postedAt).valueOf() < 120_000) {
      res.status(409).json({ userMessage: 'The save is still in progress. Refresh invoice history in a moment.' }); return;
    }
    const savedIdentity = await savedInvoiceIdentity(prisma, draft.businessId, draft.id);
    const customer = savedIdentity?.customer ?? await prisma.customer.findFirst({ where: { id: draft.customerId, businessId: req.user!.businessId } });
    const business = savedIdentity?.business ?? draft.business;
    const result = await gateway.sendCommand<TallyVerifyResult>(req.user!.businessId, 'tally.verify_voucher', {
      companyName: business.tallyCompanyName ?? business.name, idempotencyKey: voucher.idempotencyKey,
      dateYyyymmdd: tallyDate(new Date(voucher.voucherDate)), voucherType: business.defaultVoucherType,
      customerLedgerName: customer?.name, total: draft.grandTotal.toFixed(2),
      tax: { cgst: draft.cgstTotal.toFixed(2), sgst: draft.sgstTotal.toFixed(2), igst: draft.igstTotal.toFixed(2) },
    }, req.correlationId, 15000);
    if (!result.verified || !isTaxInvoiceNumber(result.voucherNumber)) {
      res.status(409).json({ userMessage: 'TallyPrime has not confirmed this reference. Check again from All Invoices when the company is available.' }); return;
    }
    await prisma.$transaction(async tx => {
      await tx.tallyVoucher.update({ where: { id: voucher.id }, data: { verificationStatus: 'VERIFIED', voucherNumber: result.voucherNumber,
        voucherGuid: result.voucherGuid, voucherDate: parseTallyDate(result.voucherDate), verifiedAt: new Date() } });
      await tx.invoiceDraft.update({ where: { id: draft.id }, data: { status: 'POSTED' } });
      await recordAuditLog(tx as unknown as PrismaClient, { businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId, action: 'TALLY_VOUCHER_RECONCILED', entityType: 'INVOICE_DRAFT', entityId: draft.id });
    });
    res.json({ verified: true, voucherNumber: result.voucherNumber, ...await prepareFinalInvoice(req, draft.id) });
  }));

  app.get('/api/v1/system/status', requireRoles('OWNER'), asyncHandler(async (_req, res) => {
    res.json({ sttProvider: 'sarvam', llmProvider: env.LLM_PROVIDER, audioRetentionSeconds: env.AUDIO_RETENTION_SECONDS,
      emailConfigured: Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS), whatsappConfigured: Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID), preview: Boolean(options.previewAuth) });
  }));

  app.patch('/api/v1/customers/:id', requireRoles('OWNER', 'ACCOUNTANT'), asyncHandler(async (req, res) => {
    const body = parseBody(CustomerUpsertSchema.partial(), req.body, req.correlationId);
    const businessId = req.user!.businessId;
    if (!options.previewAuth) {
      const target = await prisma.customer.findFirst({ where: { id: String(req.params.id), businessId } });
      if (!target) { res.status(404).json({ userMessage: 'Customer not found.' }); return; }
      const business = await prisma.business.findUnique({ where: { id: businessId } });
      if (business?.tallyCompanyName && !target.tallyLedgerId && target.status === 'UNVERIFIED' && body.status === 'ACTIVE') {
        const updated = { ...target, ...body };
        checkCustomerState(updated.state, updated.stateCode, updated.gstin, req.correlationId);
        if (!updated.billingAddress.trim()) { res.status(422).json({ userMessage: 'Enter the customer billing address.' }); return; }
        const { ledger } = await gateway.sendCommand<{ ledger: TallyCustomer }>(businessId, 'tally.create_customer', {
          companyName: business.tallyCompanyName,
          customer: { name: updated.name, address: updated.billingAddress, state: updated.state, gstin: updated.gstin, mobile: updated.mobile, email: updated.email },
        }, req.correlationId, 40_000);
        body.tallyLedgerId = ledger.tallyLedgerId;
        body.name = ledger.name;
      } else if (business?.tallyCompanyName && target.tallyLedgerId) {
        if ((body.name !== undefined && body.name !== target.name) ||
          (body.tallyLedgerId !== undefined && body.tallyLedgerId !== target.tallyLedgerId)) {
          res.status(422).json({ userMessage: 'Keep the existing TallyPrime ledger name and ID when updating billing details.' }); return;
        }
        const updated = { ...target, ...body };
        checkCustomerState(updated.state, updated.stateCode, updated.gstin, req.correlationId);
        if (!updated.billingAddress.trim()) { res.status(422).json({ userMessage: 'Enter the customer billing address.' }); return; }
        if (['billingAddress', 'state', 'stateCode', 'gstin', 'mobile', 'email'].some(key =>
          Object.hasOwn(body, key) && updated[key as keyof typeof updated] !== target[key as keyof typeof target])) {
          await gateway.sendCommand(businessId, 'tally.update_customer', {
            companyName: business.tallyCompanyName, ledgerId: target.tallyLedgerId,
            customer: { name: updated.name, address: updated.billingAddress, state: updated.state, gstin: updated.gstin, mobile: updated.mobile, email: updated.email },
          }, req.correlationId, 40_000);
        }
      }
    }
    const result = await prisma.$transaction(async tx => {
      const changed = await tx.customer.updateMany({ where: { id: String(req.params.id), businessId: req.user!.businessId }, data: body });
      if (changed.count) await recordAuditLog(tx as unknown as PrismaClient, { businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId, action: 'CUSTOMER_UPDATED', entityType: 'CUSTOMER', entityId: String(req.params.id) });
      return changed;
    });
    res.status(result.count ? 200 : 404).json({ updated: Boolean(result.count) });
  }));
  app.patch('/api/v1/products/:id', requireRoles('OWNER', 'ACCOUNTANT'), asyncHandler(async (req, res) => {
    const { businessId, userId } = req.user!;
    const companyName = await stockCompany(businessId);
    if (companyName) {
      const existing = await prisma.product.findFirst({ where: { id: String(req.params.id), businessId } });
      if (!existing) { res.status(404).json({ userMessage: 'Product not found.' }); return; }
      const edits = parseBody(TallyStockItemInputSchema.partial(), req.body, req.correlationId);
      const product = await saveConnectedStock(prisma, gateway, { businessId, userId, companyName, correlationId: req.correlationId }, {
        name: existing.tallyStockItemId ?? existing.name, category: existing.category, unit: existing.unit,
        hsnCode: existing.hsnCode, gstRatePercent: existing.gstRatePercent.toString(),
        ...edits,
      }, existing);
      stockCatalogCache.invalidate(businessId);
      res.json({ updated: true, product, tallyVerified: true });
      return;
    }
    const body = parseBody(ProductUpsertSchema.partial(), req.body, req.correlationId);
    const result = await prisma.$transaction(async tx => {
      const changed = await tx.product.updateMany({ where: { id: String(req.params.id), businessId: req.user!.businessId }, data: body });
      if (changed.count) await recordAuditLog(tx as unknown as PrismaClient, { businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId, action: 'PRODUCT_UPDATED', entityType: 'PRODUCT', entityId: String(req.params.id) });
      return changed;
    });
    res.status(result.count ? 200 : 404).json({ updated: Boolean(result.count) });
  }));
  app.patch('/api/v1/users/:id', requireRoles('OWNER'), asyncHandler(async (req, res) => {
    const body = parseBody(z.object({ fullName: z.string().trim().min(1).max(200).optional(), roleName: z.enum(['OWNER', 'ACCOUNTANT', 'STAFF']).optional(), isActive: z.boolean().optional(), password: newPasswordSchema.optional() }), req.body, req.correlationId);
    const target = await prisma.user.findUnique({ where: { id: String(req.params.id) }, include: { role: true } });
    if (!target || target.businessId !== req.user!.businessId) { res.status(404).json({ userMessage: 'User not found.' }); return; }
    if (target.role.name === 'OWNER' && (body.isActive === false || (body.roleName && body.roleName !== 'OWNER'))) { res.status(409).json({ userMessage: 'Owner accounts cannot be disabled or demoted here.' }); return; }
    const role = body.roleName ? await prisma.role.findUnique({ where: { businessId_name: { businessId: req.user!.businessId, name: body.roleName } } }) : null;
    if (body.roleName && !role) { res.status(400).json({ userMessage: 'Role not found.' }); return; }
    const passwordHash = body.password ? await hashPassword(body.password) : undefined;
    await prisma.$transaction(async tx => {
      await tx.user.update({ where: { id: target.id }, data: { fullName: body.fullName, isActive: body.isActive, roleId: role?.id, passwordHash, ...(passwordHash ? { failedLoginAttempts: 0, lockedUntil: null } : {}) } });
      await recordAuditLog(tx as unknown as PrismaClient, { businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId, action: passwordHash ? 'USER_PASSWORD_RESET' : 'USER_UPDATED', entityType: 'USER', entityId: target.id });
    });
    if (passwordHash || body.isActive === false || body.roleName) gateway.disconnectUser?.(req.user!.businessId, target.id);
    res.json({ updated: true });
  }));

  // --- Users & Audit Logs ---
  app.get(
    '/api/v1/users',
    requireRoles('OWNER'),
    asyncHandler(async (req, res) => {
      const users = await prisma.user.findMany({
        where: { businessId: req.user!.businessId },
        include: { role: true },
        orderBy: { createdAt: 'asc' },
      });
      res.json({
        users: users.map(({ passwordHash: _p, mfaSecretEncrypted: _m, ...u }) => ({
          ...u,
          roleName: u.role.name,
        })),
      });
    }),
  );

  app.post(
    '/api/v1/users',
    requireRoles('OWNER'),
    asyncHandler(async (req, res) => {
      const { email, fullName, password, roleName } = parseBody(z.object({ email: z.string().email().max(255), fullName: z.string().trim().min(1).max(200), password: newPasswordSchema, roleName: z.enum(['OWNER', 'STAFF', 'ACCOUNTANT']) }), req.body, req.correlationId);
      const role = await prisma.role.findUnique({
        where: { businessId_name: { businessId: req.user!.businessId, name: roleName } },
      });
      if (!role) {
        res.status(400).json({ error: 'Role not found' });
        return;
      }
      const passwordHash = await hashPassword(password);
      const user = await prisma.user.create({
        data: {
          businessId: req.user!.businessId,
          roleId: role.id,
          email: email.toLowerCase().trim(),
          fullName,
          passwordHash,
        },
      });
      await recordAuditLog(prisma, { businessId: req.user!.businessId, userId: req.user!.userId, correlationId: req.correlationId, action: 'USER_CREATED', entityType: 'USER', entityId: user.id });
      res.status(201).json({ id: user.id, email: user.email, fullName: user.fullName });
    }),
  );

  app.get(
    '/api/v1/audit-logs',
    requireRoles('OWNER', 'ACCOUNTANT'),
    asyncHandler(async (req, res) => {
      const logs = await prisma.auditLog.findMany({
        where: { businessId: req.user!.businessId },
        include: { user: { select: { email: true, fullName: true } } },
        orderBy: { createdAt: 'desc' },
        take: 150,
      });
      res.json({ logs });
    }),
  );

  app.use(errorHandler({ includeTechnicalDetails: env.NODE_ENV !== 'production' && !options.previewAuth }));
  return app;
}
