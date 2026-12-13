export type ErrorCategory =
  | 'RECOVERABLE'
  | 'VALIDATION'
  | 'AUTHORIZATION'
  | 'INTEGRATION'
  | 'PERMANENT'
  | 'UNKNOWN_TRANSACTION_STATUS';

export interface StructuredErrorPayload {
  errorCode: string;
  category: ErrorCategory;
  userMessage: string;
  technicalDetails?: string;
  correlationId: string;
  timestamp: string;
  retryEligible: boolean;
  recommendedAction: string;
  httpStatus: number;
}

export class AppError extends Error {
  public readonly errorCode: string;
  public readonly category: ErrorCategory;
  public readonly userMessage: string;
  public readonly technicalDetails?: string;
  public readonly correlationId: string;
  public readonly timestamp: string;
  public readonly retryEligible: boolean;
  public readonly recommendedAction: string;
  public readonly httpStatus: number;

  constructor(params: Omit<StructuredErrorPayload, 'timestamp'> & { timestamp?: string }) {
    super(params.userMessage);
    this.name = 'AppError';
    this.errorCode = params.errorCode;
    this.category = params.category;
    this.userMessage = params.userMessage;
    this.technicalDetails = params.technicalDetails;
    this.correlationId = params.correlationId;
    this.timestamp = params.timestamp ?? new Date().toISOString();
    this.retryEligible = params.retryEligible;
    this.recommendedAction = params.recommendedAction;
    this.httpStatus = params.httpStatus;
  }

  toJSON(): StructuredErrorPayload {
    return {
      errorCode: this.errorCode,
      category: this.category,
      userMessage: this.userMessage,
      technicalDetails: this.technicalDetails,
      correlationId: this.correlationId,
      timestamp: this.timestamp,
      retryEligible: this.retryEligible,
      recommendedAction: this.recommendedAction,
      httpStatus: this.httpStatus,
    };
  }
}

export const ErrorCodes = {
  AUTH_INVALID_CREDENTIALS: 'AUTH_INVALID_CREDENTIALS',
  AUTH_ACCOUNT_LOCKED: 'AUTH_ACCOUNT_LOCKED',
  AUTH_MFA_REQUIRED: 'AUTH_MFA_REQUIRED',
  AUTH_MFA_INVALID: 'AUTH_MFA_INVALID',
  AUTH_UNAUTHORIZED: 'AUTH_UNAUTHORIZED',
  AUTH_FORBIDDEN: 'AUTH_FORBIDDEN',
  AUTH_RATE_LIMITED: 'AUTH_RATE_LIMITED',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  CUSTOMER_NOT_FOUND: 'CUSTOMER_NOT_FOUND',
  CUSTOMER_AMBIGUOUS: 'CUSTOMER_AMBIGUOUS',
  CUSTOMER_UNVERIFIED: 'CUSTOMER_UNVERIFIED',
  PRODUCT_NOT_FOUND: 'PRODUCT_NOT_FOUND',
  PRODUCT_AMBIGUOUS: 'PRODUCT_AMBIGUOUS',
  PRODUCT_INACTIVE: 'PRODUCT_INACTIVE',
  CALCULATION_INVALID: 'CALCULATION_INVALID',
  APPROVAL_REQUIRED: 'APPROVAL_REQUIRED',
  APPROVAL_HASH_MISMATCH: 'APPROVAL_HASH_MISMATCH',
  APPROVAL_SELF_FORBIDDEN: 'APPROVAL_SELF_FORBIDDEN',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  CONNECTOR_OFFLINE: 'CONNECTOR_OFFLINE',
  TALLY_OFFLINE: 'TALLY_OFFLINE',
  TALLY_BUSY: 'TALLY_BUSY',
  TALLY_WRONG_COMPANY: 'TALLY_WRONG_COMPANY',
  TALLY_VOUCHER_REJECTED: 'TALLY_VOUCHER_REJECTED',
  TALLY_POSTING_UNKNOWN: 'TALLY_POSTING_UNKNOWN',
  PDF_NOT_VERIFIED: 'PDF_NOT_VERIFIED',
  PDF_GENERATION_FAILED: 'PDF_GENERATION_FAILED',
  COMM_DELIVERY_FAILED: 'COMM_DELIVERY_FAILED',
  STT_UNAVAILABLE: 'STT_UNAVAILABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;
