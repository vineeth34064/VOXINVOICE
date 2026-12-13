import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import * as OTPAuth from 'otpauth';
import { AppError, ErrorCodes, type RoleName } from '@voxinvoice/shared';
import { env } from '../config/env.js';
import { withLoginLookup, withTenant } from '../lib/tenant-db.js';
import { openMfaSecret, sealMfaSecret } from '../lib/mfa-secret.js';
import { matchesSessionCredentials, sessionCredentialVersion } from '../lib/session-credentials.js';
import { recordAuditLog } from './audit.service.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

export interface LoginResult {
  requiresMfa: boolean;
  mfaToken?: string;
  accessToken?: string;
  refreshToken?: string;
  user?: {
    id: string;
    email: string;
    fullName: string;
    role: RoleName;
    businessId: string;
    mfaEnabled: boolean;
  };
}

function signAccessToken(payload: {
  userId: string;
  businessId: string;
  role: RoleName;
  email: string;
  deviceId?: string;
  credentialVersion: string;
}): string {
  return jwt.sign({ ...payload, type: 'access' }, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'],
    jwtid: crypto.randomUUID(),
  });
}

function signRefreshToken(payload: { userId: string; businessId: string; deviceId?: string }): string {
  return jwt.sign({ ...payload, type: 'refresh' }, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_TTL as jwt.SignOptions['expiresIn'],
  });
}

export async function loginWithPassword(
  prisma: PrismaClient,
  params: {
    email: string;
    password: string;
    deviceId?: string;
    deviceName?: string;
    ipAddress?: string;
    correlationId: string;
  },
): Promise<LoginResult> {
  const email = params.email.toLowerCase().trim();
  const account = await withLoginLookup(email, () => prisma.user.findUnique({
    where: { email }, include: { role: true },
  }));

  if (!account || !account.isActive) {
    throw new AppError({
      errorCode: ErrorCodes.AUTH_INVALID_CREDENTIALS,
      category: 'AUTHORIZATION',
      userMessage: 'Invalid email or password.',
      correlationId: params.correlationId,
      retryEligible: true,
      recommendedAction: 'Check your email and password and try again.',
      httpStatus: 401,
    });
  }

  return withTenant(account.businessId, async () => {
    let user = account;
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await recordAuditLog(prisma, {
        businessId: user.businessId,
        userId: user.id,
        correlationId: params.correlationId,
        action: 'LOGIN_LOCKED_ATTEMPT',
        entityType: 'USER',
        entityId: user.id,
        ipAddress: params.ipAddress,
      });
      throw new AppError({
        errorCode: ErrorCodes.AUTH_ACCOUNT_LOCKED,
        category: 'AUTHORIZATION',
        userMessage: 'Account is temporarily locked due to repeated failed login attempts.',
        correlationId: params.correlationId,
        retryEligible: true,
        recommendedAction: `Wait ${LOCKOUT_MINUTES} minutes or contact the owner to unlock.`,
        httpStatus: 423,
      });
    }

    const passwordValid = Buffer.byteLength(params.password, 'utf8') <= 72 && await bcrypt.compare(params.password, user.passwordHash);
    if (!passwordValid) {
      for (let retry = 0; retry < MAX_FAILED_ATTEMPTS; retry++) {
        if (!user.isActive || user.passwordHash !== account.passwordHash || (user.lockedUntil && user.lockedUntil.valueOf() > Date.now())) break;
        const newAttempts = (user.lockedUntil ? 0 : user.failedLoginAttempts) + 1;
        const shouldLock = newAttempts >= MAX_FAILED_ATTEMPTS;
        const changed = await prisma.user.updateMany({
          where: { id: user.id, isActive: true, passwordHash: account.passwordHash,
            failedLoginAttempts: user.failedLoginAttempts, lockedUntil: user.lockedUntil },
          data: { failedLoginAttempts: newAttempts, lockedUntil: shouldLock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null },
        });
        if (changed.count) break;
        const latest = await prisma.user.findUnique({ where: { id: user.id }, include: { role: true } });
        if (!latest) break;
        user = latest;
      }
      await recordAuditLog(prisma, {
        businessId: user.businessId,
        userId: user.id,
        correlationId: params.correlationId,
        action: 'LOGIN_FAILED',
        entityType: 'USER',
        entityId: user.id,
        ipAddress: params.ipAddress,
      });
      throw new AppError({
        errorCode: ErrorCodes.AUTH_INVALID_CREDENTIALS,
        category: 'AUTHORIZATION',
        userMessage: 'Invalid email or password.',
        correlationId: params.correlationId,
        retryEligible: true,
        recommendedAction: 'Check your email and password and try again.',
        httpStatus: 401,
      });
    }

    const reset = await prisma.user.updateMany({
      where: { id: user.id, isActive: true, passwordHash: account.passwordHash,
        OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }] },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });
    if (reset.count !== 1) throw new AppError({ errorCode: ErrorCodes.AUTH_INVALID_CREDENTIALS, category: 'AUTHORIZATION',
      userMessage: 'Sign-in state changed during this attempt.', correlationId: params.correlationId,
      retryEligible: true, recommendedAction: 'Wait and sign in again.', httpStatus: 401 });

    let deviceId = params.deviceId;
    if (deviceId) {
      try {
        await prisma.device.upsert({
          where: { id: deviceId, businessId: user.businessId, deviceType: 'DESKTOP_CLIENT' },
          update: { lastSeenAt: new Date(), userId: user.id },
          create: {
            id: deviceId, businessId: user.businessId, userId: user.id,
            deviceName: params.deviceName ?? 'Desktop Client', deviceType: 'DESKTOP_CLIENT', lastSeenAt: new Date(),
          },
        });
      } catch (error) {
        if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'P2002') throw error;
        // A shared workstation can already have an identity in another tenant.
        deviceId = undefined;
      }
    }

    if (user.mfaEnabled) {
      const mfaToken = jwt.sign(
        { userId: user.id, businessId: user.businessId, type: 'mfa_challenge', deviceId, credentialVersion: sessionCredentialVersion(user) },
        env.JWT_ACCESS_SECRET,
        { expiresIn: '5m' },
      );
      return { requiresMfa: true, mfaToken };
    }

    const role = user.role.name as RoleName;
    const accessToken = signAccessToken({
      userId: user.id,
      businessId: user.businessId,
      role,
      email: user.email,
      deviceId,
      credentialVersion: sessionCredentialVersion(user),
    });
    const refreshToken = signRefreshToken({
      userId: user.id,
      businessId: user.businessId,
      deviceId,
    });

    await recordAuditLog(prisma, {
      businessId: user.businessId,
      userId: user.id,
      correlationId: params.correlationId,
      action: 'LOGIN_SUCCESS',
      entityType: 'USER',
      entityId: user.id,
      metadata: { deviceId },
      ipAddress: params.ipAddress,
    });

    return {
      requiresMfa: false,
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role,
        businessId: user.businessId,
        mfaEnabled: user.mfaEnabled,
      },
    };
  });
}

export async function verifyMfaLogin(
  prisma: PrismaClient,
  params: { mfaToken: string; code: string; correlationId: string; ipAddress?: string },
): Promise<LoginResult> {
  let decoded: { userId: string; businessId: string; type: string; exp?: number; deviceId?: string; credentialVersion?: string };
  try {
    decoded = jwt.verify(params.mfaToken, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }) as typeof decoded;
    if (decoded.type !== 'mfa_challenge' || !Number.isFinite(decoded.exp)) throw new Error('Invalid MFA token');
  } catch {
    throw new AppError({
      errorCode: ErrorCodes.AUTH_MFA_INVALID,
      category: 'AUTHORIZATION',
      userMessage: 'MFA session expired. Please sign in again.',
      correlationId: params.correlationId,
      retryEligible: false,
      recommendedAction: 'Restart login.',
      httpStatus: 401,
    });
  }

  return withTenant(decoded.businessId, async () => {
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      include: { role: true },
    });
    if (!user || !user.isActive || !user.mfaEnabled || user.businessId !== decoded.businessId || !user.mfaSecretEncrypted) {
      throw new AppError({
        errorCode: ErrorCodes.AUTH_MFA_INVALID,
        category: 'AUTHORIZATION',
        userMessage: 'MFA is not configured for this account.',
        correlationId: params.correlationId,
        retryEligible: false,
        recommendedAction: 'Contact administrator.',
        httpStatus: 400,
      });
    }

    if (!matchesSessionCredentials(user, decoded.credentialVersion)) {
      throw new AppError({ errorCode: ErrorCodes.AUTH_MFA_INVALID, category: 'AUTHORIZATION',
        userMessage: 'The sign-in credentials changed. Sign in again.', correlationId: params.correlationId,
        retryEligible: false, recommendedAction: 'Restart login.', httpStatus: 401 });
    }

    let mfa: ReturnType<typeof openMfaSecret>;
    try {
      mfa = openMfaSecret(user.mfaSecretEncrypted, user.id);
    } catch {
      throw new AppError({ errorCode: ErrorCodes.AUTH_MFA_INVALID, category: 'AUTHORIZATION',
        userMessage: 'MFA is unavailable for this account.', correlationId: params.correlationId,
        retryEligible: false, recommendedAction: 'Contact the administrator to restore MFA.', httpStatus: 401 });
    }
    const totp = new OTPAuth.TOTP({
      issuer: 'VOXINVOICE AI',
      label: user.email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(mfa.secret),
    });

    const timestamp = Date.now();
    const delta = totp.validate({ token: params.code, window: 1, timestamp });
    const step = Math.floor(timestamp / 30_000) + (delta ?? 0);
    if (delta === null || step <= mfa.lastUsedStep) {
      throw new AppError({
        errorCode: ErrorCodes.AUTH_MFA_INVALID,
        category: 'AUTHORIZATION',
        userMessage: 'Invalid 6-digit authentication code.',
        correlationId: params.correlationId,
        retryEligible: true,
        recommendedAction: 'Enter the current 6-digit code from your authenticator app.',
        httpStatus: 401,
      });
    }

    const consumed = await prisma.user.updateMany({
      where: { id: user.id, isActive: true, passwordHash: user.passwordHash, mfaEnabled: true, mfaSecretEncrypted: user.mfaSecretEncrypted },
      data: { mfaSecretEncrypted: sealMfaSecret(mfa.secret, user.id, step) },
    });
    if (consumed.count !== 1) throw new AppError({ errorCode: ErrorCodes.AUTH_MFA_INVALID, category: 'AUTHORIZATION',
      userMessage: 'This authentication code can no longer be used.', correlationId: params.correlationId,
      retryEligible: true, recommendedAction: 'Wait for the next authenticator code and retry.', httpStatus: 401 });

    const role = user.role.name as RoleName;
    const accessToken = signAccessToken({
      userId: user.id,
      businessId: user.businessId,
      role,
      email: user.email,
      deviceId: decoded.deviceId,
      credentialVersion: sessionCredentialVersion(user),
    });
    const refreshToken = signRefreshToken({
      userId: user.id,
      businessId: user.businessId,
      deviceId: decoded.deviceId,
    });

    await recordAuditLog(prisma, {
      businessId: user.businessId,
      userId: user.id,
      correlationId: params.correlationId,
      action: 'LOGIN_MFA_SUCCESS',
      entityType: 'USER',
      entityId: user.id,
      ipAddress: params.ipAddress,
    });

    return {
      requiresMfa: false,
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role,
        businessId: user.businessId,
        mfaEnabled: user.mfaEnabled,
      },
    };
  });
}

export async function hashPassword(password: string): Promise<string> {
  if (Buffer.byteLength(password, 'utf8') > 72) throw new Error('Password exceeds bcrypt’s 72-byte limit.');
  // bcrypt stores the cost and per-password random salt in the encoded hash.
  return bcrypt.hash(password, await bcrypt.genSalt(env.BCRYPT_ROUNDS));
}

export function generateConnectorChallenge(): string {
  return crypto.randomBytes(32).toString('hex');
}
