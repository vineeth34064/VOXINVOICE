import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import { AppError, ErrorCodes, type RoleName } from '@voxinvoice/shared';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { accessSessionKey } from '../lib/access-session.js';

export interface AuthUserContext {
  userId: string;
  businessId: string;
  role: RoleName;
  email: string;
  deviceId?: string;
  credentialVersion: string;
  sessionKey: string;
}

declare global {
  namespace Express {
    interface Request {
      correlationId: string;
      user?: AuthUserContext;
    }
  }
}

export function correlationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const headerId = req.header('x-correlation-id');
  const id =
    headerId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(headerId)
      ? headerId
      : crypto.randomUUID();
  req.correlationId = id;
  res.setHeader('x-correlation-id', id);
  next();
}

export function authenticateJwt(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.header('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(
      new AppError({
        errorCode: ErrorCodes.AUTH_UNAUTHORIZED,
        category: 'AUTHORIZATION',
        userMessage: 'Authentication required. Please sign in.',
        correlationId: req.correlationId,
        retryEligible: false,
        recommendedAction: 'Sign in with a valid account.',
        httpStatus: 401,
      }),
    );
    return;
  }

  const token = authHeader.slice(7).trim();
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }) as AuthUserContext & { type?: string; exp?: number };
    if (decoded.type !== 'access' || typeof decoded.userId !== 'string' || typeof decoded.businessId !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(decoded.userId) || !/^[0-9a-f-]{36}$/i.test(decoded.businessId) ||
      typeof decoded.exp !== 'number' || !Number.isSafeInteger(decoded.exp) || typeof decoded.credentialVersion !== 'string') {
      throw new Error('Invalid token type');
    }
    req.user = {
      userId: decoded.userId,
      businessId: decoded.businessId,
      role: decoded.role,
      email: decoded.email,
      deviceId: decoded.deviceId,
      credentialVersion: decoded.credentialVersion,
      sessionKey: accessSessionKey(token, decoded.exp),
    };
    next();
  } catch (err) {
    next(
      new AppError({
        errorCode: ErrorCodes.AUTH_UNAUTHORIZED,
        category: 'AUTHORIZATION',
        userMessage: 'Your session has expired or is invalid.',
        technicalDetails: err instanceof Error ? err.message : undefined,
        correlationId: req.correlationId,
        retryEligible: false,
        recommendedAction: 'Sign in again to obtain a fresh session.',
        httpStatus: 401,
      }),
    );
  }
}

export function requireRoles(...allowedRoles: RoleName[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(
        new AppError({
          errorCode: ErrorCodes.AUTH_UNAUTHORIZED,
          category: 'AUTHORIZATION',
          userMessage: 'Authentication required.',
          correlationId: req.correlationId,
          retryEligible: false,
          recommendedAction: 'Sign in first.',
          httpStatus: 401,
        }),
      );
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError({
          errorCode: ErrorCodes.AUTH_FORBIDDEN,
          category: 'AUTHORIZATION',
          userMessage: 'You do not have permission to perform this action.',
          technicalDetails: `Role ${req.user.role} is not in [${allowedRoles.join(', ')}]`,
          correlationId: req.correlationId,
          retryEligible: false,
          recommendedAction: 'Contact the business owner for elevated access.',
          httpStatus: 403,
        }),
      );
      return;
    }
    next();
  };
}

export function errorHandler({ includeTechnicalDetails }: { includeTechnicalDetails: boolean }) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const correlationId = req.correlationId ?? crypto.randomUUID();
    if (err instanceof AppError) {
      logger.warn({ correlationId, errorCode: err.errorCode, route: req.route?.path }, 'Request rejected');
      const payload = err.toJSON();
      res.status(err.httpStatus).json(includeTechnicalDetails ? payload : { ...payload, technicalDetails: undefined });
      return;
    }
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FIELD_VALUE' ? 413 : 400;
      res.status(status).json({ userMessage: status === 413 ? 'The upload exceeds the allowed size.' : 'Invalid multipart upload.', correlationId });
      return;
    }
    if (typeof err === 'object' && err && 'type' in err && (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')) {
      res.status(err.type === 'entity.too.large' ? 413 : 400).json({ userMessage: 'Invalid or oversized request body.', correlationId });
      return;
    }

    const message = err instanceof Error ? err.message : 'Unexpected server error';
    logger.error({ errorName: err instanceof Error ? err.name : 'Unknown', correlationId, route: req.route?.path }, 'Unhandled error');
    res.status(500).json({
      errorCode: ErrorCodes.INTERNAL_ERROR,
      category: 'PERMANENT',
      userMessage: 'An unexpected error occurred while processing your request.',
      technicalDetails: includeTechnicalDetails ? message : undefined,
      correlationId,
      timestamp: new Date().toISOString(),
      retryEligible: false,
      recommendedAction: 'Retry the operation or contact support with the correlation ID.',
      httpStatus: 500,
    });
  };
}
