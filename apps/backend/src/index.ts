import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs/promises';
import { TLSSocket } from 'node:tls';
import { WebSocketServer } from 'ws';
import { TallyLocalClient } from '@voxinvoice/shared/tally-masters';
import { TallyCommandClient } from '@voxinvoice/shared/tally-commands';
import { createApp } from './app.js';
import { allowedOrigins, env, validateProductionConfig } from './config/env.js';
import { logger } from './lib/logger.js';
import { disconnectPrisma, getPrisma } from './lib/prisma.js';
import { assertTenantDatabase, tenantPrisma } from './lib/tenant-db.js';
import { ConnectorGateway } from './services/connector-gateway.js';

async function main() {
  validateProductionConfig();
  const db = getPrisma();
  if (env.NODE_ENV === 'production') await assertTenantDatabase(db);
  const prisma = tenantPrisma(db);
  if (env.TALLY_LOCAL_BUSINESS_ID && (env.HOST !== '127.0.0.1' || !env.TALLY_COMPANY_NAME)) {
    throw new Error('Local TallyPrime requires a loopback backend and an exact company name.');
  }
  const local = env.TALLY_LOCAL_BUSINESS_ID && env.TALLY_COMPANY_NAME
    ? { businessId: env.TALLY_LOCAL_BUSINESS_ID, commands: new TallyCommandClient(new TallyLocalClient('127.0.0.1', env.TALLY_PORT, 7000), env.TALLY_COMPANY_NAME) }
    : undefined;
  const gateway = new ConnectorGateway(prisma, local);
  let draining = false;
  let databaseProbe: Promise<boolean> | undefined;
  const app = createApp(prisma, gateway, {
    async checkReadiness() {
      if (draining) return false;
      databaseProbe ??= db.$queryRaw`SELECT 1`.then(() => true, () => false)
        .finally(() => { databaseProbe = undefined; });
      const pending = databaseProbe;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([pending, new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 1500); })])
          && !draining;
      } finally {
        clearTimeout(timer);
      }
    },
  });
  const server = env.TLS_CERT_FILE && env.TLS_KEY_FILE
    ? https.createServer({ cert: await fs.readFile(env.TLS_CERT_FILE), key: await fs.readFile(env.TLS_KEY_FILE), minVersion: 'TLSv1.2' }, app)
    : http.createServer(app);

  const wssConnector = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  const wssDesktop = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  gateway.attachWebSocketServers(wssConnector, wssDesktop);

  server.on('upgrade', (request, socket, head) => {
    const origin = request.headers.origin;
    const trustProxy = app.get('trust proxy fn') as (address: string, hop: number) => boolean;
    const encrypted = request.socket instanceof TLSSocket ||
      (trustProxy(request.socket.remoteAddress ?? '', 0) && request.headers['x-forwarded-proto'] === 'https');
    if (draining || (env.NODE_ENV === 'production' && !encrypted) || (origin && !allowedOrigins.has(origin))) {
      socket.destroy();
      return;
    }
    const pathname = request.url?.split('?')[0];
    if (pathname === '/ws/connector') {
      wssConnector.handleUpgrade(request, socket, head, (ws) => {
        wssConnector.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/desktop') {
      wssDesktop.handleUpgrade(request, socket, head, (ws) => {
        wssDesktop.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  server.listen(env.PORT, env.HOST, () => {
    logger.info({ port: env.PORT, host: env.HOST }, 'VOXINVOICE AI Central Backend listening');
  });

  const shutdown = async () => {
    if (draining) return;
    draining = true;
    logger.info('Draining HTTP requests and closing WebSockets');
    const deadline = setTimeout(() => {
      logger.warn('Graceful shutdown exceeded its deadline');
      process.exit(1);
    }, 35_000);
    deadline.unref();
    const drained = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    for (const ws of [...wssConnector.clients, ...wssDesktop.clients]) ws.close(1012, 'Service restarting');
    server.closeIdleConnections();
    try {
      await drained;
      await disconnectPrisma();
      clearTimeout(deadline);
      process.exit(0);
    } catch {
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main();
