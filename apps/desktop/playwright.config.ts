import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

type Persona = {
  id: string;
  platform: string;
  locale: string;
  device: { emulate: string; theme: 'light' | 'dark'; reduce_motion?: boolean; increase_contrast?: boolean };
};

const upstreamPath = process.env.MOBILE_AGENT_TESTERS_DIR;
// Defaults mirror the upstream web matrix so the regression suite works without a second checkout.
const webPersonas: Persona[] = upstreamPath
  ? (JSON.parse(readFileSync(join(upstreamPath, 'personas.json'), 'utf8')) as Persona[]).filter(persona => persona.platform === 'web')
  : [
    { id: 'tom', platform: 'web', locale: 'en-GB', device: { emulate: 'iPhone SE', theme: 'light' } },
    { id: 'amelie', platform: 'web', locale: 'fr-FR', device: { emulate: 'Pixel 7', theme: 'dark' } },
    { id: 'lena', platform: 'web', locale: 'de-DE', device: { emulate: 'iPhone 15 Pro Max', theme: 'light', reduce_motion: true } },
    { id: 'arjun', platform: 'web', locale: 'en-IN', device: { emulate: 'Galaxy S24', theme: 'light', increase_contrast: true } },
  ];

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.pw.ts',
  timeout: 90_000,
  workers: 2,
  use: {
    baseURL: 'http://127.0.0.1:5173',
    actionTimeout: 15_000,
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'pnpm --config.verify-deps-before-run=false --filter @voxinvoice/backend dev:preview',
      cwd: '../..',
      env: { VOX_PREVIEW_PORT: '4400', PREVIEW_TALLY_COMPANY_NAME: '', NODE_ENV: 'development' },
      url: 'http://127.0.0.1:4400/health',
      timeout: 60_000,
    },
    {
      command: 'pnpm --config.verify-deps-before-run=false --filter @voxinvoice/desktop dev:preview',
      cwd: '../..',
      url: 'http://127.0.0.1:5173/?preview=1',
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
  projects: [
    ...webPersonas.map(({ id, locale, device }) => ({
      name: id + ' - ' + device.emulate,
      use: {
        ...devices[device.emulate],
        locale,
        colorScheme: device.theme,
        reducedMotion: device.reduce_motion ? 'reduce' as const : 'no-preference' as const,
        contrast: device.increase_contrast ? 'more' as const : 'no-preference' as const,
      },
    })),
    { name: 'compact 320px with larger text', use: { ...devices['iPhone SE'], viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' } },
    { name: 'landscape phone', use: { ...devices['iPhone SE landscape'] } },
    { name: 'tablet', use: { ...devices['iPad Mini'] } },
    { name: 'laptop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1600, height: 900 } } },
  ],
});
