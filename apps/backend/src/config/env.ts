import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

loadDotenv();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('127.0.0.1'),
  CORS_ORIGIN: z.string().default('http://localhost:5173,http://127.0.0.1:5173,voxinvoice://desktop'),
  TRUST_PROXY: z.string().default('false'),
  TLS_CERT_FILE: z.string().optional(),
  TLS_KEY_FILE: z.string().optional(),
  TALLY_REQUIRE_LIVE_CATALOG: z.enum(['true', 'false']).default('false'),
  TALLY_LOCAL_BUSINESS_ID: z.string().uuid().optional(),
  TALLY_COMPANY_NAME: z.string().trim().optional(),
  TALLY_PORT: z.coerce.number().int().min(1).max(65535).default(9000),
  TALLY_MAX_CONCURRENT_POSTS: z.coerce.number().int().min(1).max(64).default(8),

  DATABASE_URL: z
    .string()
    .default('postgresql://postgres:postgres@localhost:5432/voxinvoice_db?schema=public'),

  JWT_ACCESS_SECRET: z
    .string()
    .min(32)
    .default('dev-only-access-secret-change-in-production-32bytes-minimum'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32)
    .default('dev-only-refresh-secret-change-in-production-32bytes-minimum'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),
  CONNECTOR_TOKEN_SECRET: z
    .string()
    .min(32)
    .default('dev-only-connector-secret-change-in-production-32bytes-min'),
  TOTP_ENCRYPTION_KEY: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),

  SARVAM_API_KEY: z.string().trim().optional(),
  LOCAL_STT_DEFAULT_LANGUAGE: z.enum(['auto', 'kn-IN']).default('auto'),
  HIMA_PYTHON: z.string().trim().min(1).optional(),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_PAID_PROJECT_CONFIRMED: z.enum(['true', 'false']).default('false'),
  GOOGLE_API_KEY: z.string().optional(),
  GEMINI_BILL_MODEL: z.string().regex(/^[\w.-]+$/).default('gemini-3.5-flash-lite'),
  GEMINI_INTENT_MODEL: z.string().regex(/^[\w.-]+$/).default('gemini-3.5-flash-lite'),
  STT_LANGUAGE: z.string().default('en-IN'),

  LLM_PROVIDER: z.enum(['sarvam', 'openai', 'gemini', 'anthropic', 'mock']).default('sarvam'),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().default('gpt-4o-mini'),

  AUDIO_RETENTION_SECONDS: z.coerce.number().int().min(0).default(0),
  MAX_AUDIO_UPLOAD_MB: z.coerce.number().int().positive().default(15),
  MAX_CONCURRENT_MEDIA_REQUESTS: z.coerce.number().int().min(1).max(32).default(4),
  BILL_VISION_PROVIDER: z.enum(['tesseract', 'glm-ocr', 'gemini', 'ollama']).default('tesseract'),
  TESSERACT_DATA_DIR: z.string().trim().min(1).optional(),
  BILL_PADDLE_MODEL_DIR: z.string().trim().min(1).optional(),
  BILL_PADDLE_RUNTIME_DIR: z.string().trim().min(1).optional(),
  BILL_ARJUNA_MODEL_DIR: z.string().trim().min(1).optional(),
  BILL_VISION_MODEL: z.string().default('gemma3:4b'),
  BILL_VISION_TIMEOUT_MS: z.coerce.number().int().positive().default(180000),

  PDF_STORAGE_DIR: z.string().default('./generated-pdfs'),

  EMAIL_PROVIDER: z.string().default('smtp'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z.string().default('false'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().default('VOXINVOICE Billing <billing@example.com>'),

  WHATSAPP_API_VERSION: z.string().default('v20.0'),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_TEMPLATE_NAME: z.string().default('invoice_delivery_v1'),
});

export const env = EnvSchema.parse(process.env);

export const allowedOrigins = new Set(env.CORS_ORIGIN.split(',').map(origin => origin.trim()).filter(Boolean));

export function validateProductionConfig(): void {
  if (env.NODE_ENV !== 'production') return;
  if (env.BCRYPT_ROUNDS < 10) throw new Error('Production requires BCRYPT_ROUNDS of at least 10.');
  const secrets = [env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET, env.CONNECTOR_TOKEN_SECRET];
  if (new Set(secrets).size !== secrets.length || secrets.some(value => /dev-only|change_me|example/i.test(value))) {
    throw new Error('Production requires distinct, non-default JWT and connector secrets.');
  }
  if (env.TOTP_ENCRYPTION_KEY === '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' ||
      new Set(env.TOTP_ENCRYPTION_KEY).size < 8) {
    throw new Error('Production requires a randomly generated, dedicated 32-byte TOTP encryption key.');
  }
  if (Boolean(env.TLS_CERT_FILE) !== Boolean(env.TLS_KEY_FILE) ||
      (!env.TLS_CERT_FILE && env.TRUST_PROXY === 'false') || env.TRUST_PROXY === 'true') {
    throw new Error('Configure a TLS certificate and key or explicitly list trusted reverse-proxy addresses.');
  }
  for (const origin of allowedOrigins) {
    if (origin === 'voxinvoice://desktop') continue;
    const url = new URL(origin);
    if (url.origin !== origin || url.protocol !== 'https:') throw new Error('Production CORS requires exact HTTPS origins.');
  }
}
