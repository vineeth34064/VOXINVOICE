import crypto from 'node:crypto';
import type { IncomingMessage } from 'http';
import type { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { WebSocket, WebSocketServer } from 'ws';
import { AppError, ErrorCodes } from '@voxinvoice/shared';
import type { TallyCommandClient, TallyHealth } from '@voxinvoice/shared/tally-commands';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { withTenant } from '../lib/tenant-db.js';
import { recordAuditLog } from './audit.service.js';
import { matchesSessionCredentials } from '../lib/session-credentials.js';
import { accessSessionKey, isAccessSessionRevoked } from '../lib/access-session.js';

interface PendingRpc {
  connector: ActiveConnector;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface ActiveConnector {
  deviceId: string;
  businessId: string;
  sessionId: string;
  ws: WebSocket;
  lastHeartbeat: Date;
}

export class ConnectorGateway {
  private connectors = new Map<string, ActiveConnector>(); // keyed by businessId
  private pendingRpcs = new Map<string, PendingRpc>();
  private desktopClients = new Map<string, Map<WebSocket, { userId: string; sessionKey: string }>>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly local?: { businessId: string; commands: TallyCommandClient },
  ) {}

  localHealth(businessId: string) {
    return this.local?.businessId === businessId ? this.local.commands.health() : undefined;
  }

  postingHealth(businessId: string, correlationId: string): Promise<TallyHealth | undefined> {
    return this.localHealth(businessId) ?? this.sendCommand<TallyHealth>(businessId, 'tally.health', {}, correlationId, 5_000)
      .catch(() => undefined);
  }

  attachWebSocketServers(wssConnector: WebSocketServer, wssDesktop: WebSocketServer): void {
    wssConnector.on('connection', (ws, req) => {
      ws.on('error', () => ws.terminate());
      void this.handleConnectorConnection(ws, req);
    });

    wssDesktop.on('connection', (ws, req) => {
      ws.on('error', () => ws.terminate());
      void this.handleDesktopConnection(ws, req);
    });
  }

  private async handleDesktopConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
    try {
      const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
      if (!token) {
        ws.close(4001, 'Missing auth token');
        return;
      }
      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }) as {
        businessId: string; userId: string; type: string; exp: number; credentialVersion?: string;
      };
      if (decoded.type !== 'access' || !decoded.userId || !decoded.businessId || !Number.isSafeInteger(decoded.exp)) throw new Error('Invalid session');
      const sessionKey = accessSessionKey(token, decoded.exp);
      const [active, revoked] = await withTenant(decoded.businessId, () => Promise.all([this.prisma.user.findFirst({
        where: { id: decoded.userId, businessId: decoded.businessId, isActive: true },
        select: { id: true, passwordHash: true, mfaEnabled: true, role: { select: { name: true } } },
      }), isAccessSessionRevoked(this.prisma, decoded.businessId, sessionKey)]));
      if (revoked || !active || !matchesSessionCredentials(active, decoded.credentialVersion)) throw new Error('Inactive session');
      if (ws.readyState !== WebSocket.OPEN) return;
      let set = this.desktopClients.get(decoded.businessId);
      if (!set) {
        set = new Map();
        this.desktopClients.set(decoded.businessId, set);
      }
      set.set(ws, { userId: decoded.userId, sessionKey });
      const expiry = setTimeout(() => ws.close(4001, 'Session expired'), Math.max(0, decoded.exp * 1000 - Date.now()));
      expiry.unref();
      ws.on('close', () => {
        clearTimeout(expiry);
        set?.delete(ws);
        if (!set?.size && this.desktopClients.get(decoded.businessId) === set) this.desktopClients.delete(decoded.businessId);
      });
      if (await withTenant(decoded.businessId, () => isAccessSessionRevoked(this.prisma, decoded.businessId, sessionKey))) {
        this.disconnectSession(decoded.businessId, sessionKey);
      }
    } catch {
      ws.close(4001, 'Unauthorized');
    }
  }

  public broadcastToBusiness(businessId: string, event: string, payload: unknown): void {
    const clients = this.desktopClients.get(businessId);
    if (!clients) return;
    const msg = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
    for (const ws of clients.keys()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msg);
      }
    }
  }

  public disconnectUser(businessId: string, userId: string): void {
    const clients = this.desktopClients.get(businessId);
    if (!clients) return;
    for (const [ws, connectedUser] of clients) {
      if (connectedUser.userId !== userId) continue;
      clients.delete(ws);
      ws.close(4001, 'Account credentials or permissions changed');
    }
    if (!clients.size) this.desktopClients.delete(businessId);
  }

  public disconnectSession(businessId: string, sessionKey: string): void {
    const clients = this.desktopClients.get(businessId);
    if (!clients) return;
    for (const [ws, session] of clients) {
      if (session.sessionKey !== sessionKey) continue;
      clients.delete(ws);
      ws.close(4001, 'Session signed out');
    }
    if (!clients.size) this.desktopClients.delete(businessId);
  }

  private async handleConnectorConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
    const deviceId = req.headers['x-device-id'] as string | undefined;
    const authHeader = req.headers['authorization'];
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;

    if (!deviceId || !token) {
      ws.close(4001, 'Missing connector credentials');
      return;
    }

    try {
      const decoded = jwt.verify(token, env.CONNECTOR_TOKEN_SECRET, { algorithms: ['HS256'] }) as {
        deviceId: string;
        businessId: string;
        type: string;
        exp: number;
      };
      if (decoded.type !== 'connector' || decoded.deviceId !== deviceId || !Number.isFinite(decoded.exp)) {
        ws.close(4003, 'Invalid connector token');
        return;
      }

      const device = await withTenant(decoded.businessId, () => this.prisma.device.findFirst({
        where: { id: deviceId, businessId: decoded.businessId, deviceType: 'TALLY_CONNECTOR' },
      }));
      if (!device || device.isRevoked) {
        ws.close(4003, 'Device revoked or unknown');
        return;
      }

      const session = await withTenant(device.businessId, () => this.prisma.connectorSession.create({
        data: {
          deviceId: device.id,
          ipAddress: req.socket.remoteAddress ?? null,
          status: 'ONLINE',
        },
      }));

      const active: ActiveConnector = {
        deviceId: device.id,
        businessId: device.businessId,
        sessionId: session.id,
        ws,
        lastHeartbeat: new Date(),
      };
      if (ws.readyState !== WebSocket.OPEN) {
        await withTenant(active.businessId, () => this.handleConnectorDisconnect(active));
        return;
      }
      this.connectors.get(device.businessId)?.ws.close(4001, 'Connector replaced');
      this.connectors.set(device.businessId, active);
      const expiry = setTimeout(() => ws.close(4001, 'Connector token expired'), Math.max(0, decoded.exp * 1000 - Date.now()));
      expiry.unref();
      const onClose = () => {
        clearTimeout(expiry);
        void withTenant(active.businessId, () => this.handleConnectorDisconnect(active)).catch(() => {
          logger.warn({ deviceId }, 'Could not persist connector disconnect');
        });
      };
      ws.once('close', onClose);

      await withTenant(device.businessId, () => recordAuditLog(this.prisma, {
        businessId: device.businessId,
        action: 'CONNECTOR_ONLINE',
        entityType: 'DEVICE',
        entityId: device.id,
        ipAddress: req.socket.remoteAddress,
      }));

      if (ws.readyState !== WebSocket.OPEN || this.connectors.get(device.businessId) !== active) return;
      this.broadcastToBusiness(device.businessId, 'connector.status', {
        online: true,
        deviceId: device.id,
      });

      ws.on('message', (raw) => {
        if (this.connectors.get(active.businessId) === active) {
          void withTenant(active.businessId, () => this.handleConnectorMessage(active, raw.toString()));
        }
      });

    } catch (err) {
      logger.warn({ errorName: err instanceof Error ? err.name : 'Unknown', deviceId }, 'Connector auth failed');
      ws.close(4001, 'Unauthorized connector');
    }
  }

  private async handleConnectorMessage(active: ActiveConnector, raw: string): Promise<void> {
    try {
      const msg = JSON.parse(raw) as {
        type: string;
        requestId?: string;
        ok?: boolean;
        data?: unknown;
        error?: { code: string; message: string };
      };

      if (msg.type === 'heartbeat') {
        active.lastHeartbeat = new Date();
        await this.prisma.connectorSession.update({
          where: { id: active.sessionId },
          data: { lastHeartbeat: active.lastHeartbeat },
        });
        if (msg.data && typeof msg.data === 'object') {
          const d = msg.data as {
            isTallyAvailable?: boolean;
            loadedCompanyName?: string;
            tallyVersion?: string;
          };
          await this.prisma.tallyConnection.upsert({
            where: { businessId: active.businessId },
            update: {
              isTallyAvailable: Boolean(d.isTallyAvailable),
              loadedCompanyName: d.loadedCompanyName ?? null,
              tallyVersion: d.tallyVersion ?? null,
              lastCheckedAt: new Date(),
            },
            create: {
              businessId: active.businessId,
              isTallyAvailable: Boolean(d.isTallyAvailable),
              loadedCompanyName: d.loadedCompanyName ?? null,
              tallyVersion: d.tallyVersion ?? null,
              lastCheckedAt: new Date(),
            },
          });
        }
        return;
      }

      if (msg.type === 'rpc_response' && msg.requestId) {
        const pending = this.pendingRpcs.get(msg.requestId);
        if (!pending || pending.connector !== active) return;
        clearTimeout(pending.timer);
        this.pendingRpcs.delete(msg.requestId);
        if (msg.ok) {
          pending.resolve(msg.data);
        } else {
          pending.reject(new Error(msg.error?.message ?? 'Connector RPC failed'));
        }
      }
    } catch (err) {
      logger.error({ errorName: err instanceof Error ? err.name : 'Unknown' }, 'Malformed message from connector');
    }
  }

  private async handleConnectorDisconnect(active: ActiveConnector): Promise<void> {
    const current = this.connectors.get(active.businessId);
    const wasCurrent = current?.sessionId === active.sessionId;
    if (wasCurrent) {
      this.connectors.delete(active.businessId);
    }
    await this.prisma.connectorSession.updateMany({
      where: { id: active.sessionId },
      data: { status: 'OFFLINE', disconnectedAt: new Date() },
    });
    await recordAuditLog(this.prisma, {
      businessId: active.businessId,
      action: 'CONNECTOR_OFFLINE',
      entityType: 'DEVICE',
      entityId: active.deviceId,
    });
    if (wasCurrent && !this.connectors.has(active.businessId)) this.broadcastToBusiness(active.businessId, 'connector.status', {
      online: false,
      deviceId: active.deviceId,
    });
  }

  public isConnectorOnline(businessId: string): boolean {
    if (this.local?.businessId === businessId) return true;
    const conn = this.connectors.get(businessId);
    return Boolean(conn && conn.ws.readyState === WebSocket.OPEN);
  }

  public disconnectDevice(businessId: string, deviceId: string): void {
    const active = this.connectors.get(businessId);
    if (active?.deviceId === deviceId) {
      active.ws.close(4003, 'Connector revoked');
    }
  }

  public async sendCommand<TResponse = unknown>(
    businessId: string,
    command: string,
    payload: unknown,
    correlationId: string,
    timeoutMs = 20_000,
  ): Promise<TResponse> {
    if (this.local?.businessId === businessId) {
      try {
        return await this.local.commands.execute(command, payload) as TResponse;
      } catch (error) {
        if (command === 'tally.post_voucher') throw error;
        throw new AppError({
          errorCode: ErrorCodes.VALIDATION_FAILED, category: 'INTEGRATION', httpStatus: 502, correlationId,
          userMessage: error instanceof Error ? error.message.slice(0, 350) : 'TallyPrime could not complete the request.',
          retryEligible: true, recommendedAction: 'Check the TallyPrime connection and refresh before retrying.',
        });
      }
    }
    const conn = this.connectors.get(businessId);
    if (!conn || conn.ws.readyState !== WebSocket.OPEN) {
      throw new AppError({
        errorCode: ErrorCodes.CONNECTOR_OFFLINE,
        category: 'INTEGRATION',
        userMessage: 'Local Windows TallyPrime Connector is offline.',
        correlationId,
        retryEligible: true,
        recommendedAction: 'Start the VOXINVOICE Tally Connector service on the owner PC, or use the same-PC connection.',
        httpStatus: 503,
      });
    }

    const requestId = crypto.randomUUID();
    return new Promise<TResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(requestId);
        reject(
          new AppError({
            errorCode: ErrorCodes.TALLY_POSTING_UNKNOWN,
            category: 'UNKNOWN_TRANSACTION_STATUS',
            userMessage: 'Timed out waiting for TallyPrime Connector response.',
            correlationId,
            retryEligible: false,
            recommendedAction: command === 'tally.save_stock'
              ? 'Refresh TallyPrime stock and check whether the item was saved before retrying.'
              : command === 'tally.post_voucher' || command === 'tally.verify_voucher'
                ? 'Run voucher reconciliation before retrying.'
                : 'Check the TallyPrime connection, then try the request again.',
            httpStatus: 504,
          }),
        );
      }, timeoutMs);

      this.pendingRpcs.set(requestId, {
        connector: conn,
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      conn.ws.send(
        JSON.stringify({
          type: 'rpc_request',
          requestId,
          correlationId,
          command,
          payload,
        }),
      );
    });
  }
}
