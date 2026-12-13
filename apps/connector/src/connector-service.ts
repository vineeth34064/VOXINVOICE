import { config as loadDotenv } from 'dotenv';
import pino from 'pino';
import WebSocket from 'ws';
import { TallyLocalClient } from '@voxinvoice/shared/tally-masters';
import { TallyCommandClient } from '@voxinvoice/shared/tally-commands';

loadDotenv();

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  redact: ['deviceSecret', 'token', 'Authorization'],
});

export class TallyConnectorService {
  private ws: WebSocket | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private isShuttingDown = false;
  private readonly commands: TallyCommandClient;

  constructor(
    private readonly config: {
      backendWsUrl: string;
      backendHttpUrl: string;
      deviceId: string;
      deviceSecret: string;
      companyName: string;
      heartbeatIntervalMs: number;
    },
  ) {
    for (const [value, secure, insecure] of [
      [config.backendHttpUrl, 'https:', 'http:'], [config.backendWsUrl, 'wss:', 'ws:'],
    ] as const) {
      const url = new URL(value);
      const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
      if (url.username || url.password || url.hash || url.search ||
          (url.protocol !== secure && !(loopback && url.protocol === insecure))) {
        throw new Error('The connector backend requires HTTPS and WSS outside loopback.');
      }
    }
    this.commands = new TallyCommandClient(new TallyLocalClient(
      process.env.TALLY_HOST || '127.0.0.1',
      Number(process.env.TALLY_PORT || 9000),
      Number(process.env.TALLY_REQUEST_TIMEOUT_MS || 15000),
    ), config.companyName);
  }

  private async fetchShortLivedToken(): Promise<string> {
    const res = await fetch(`${this.config.backendHttpUrl}/api/v1/auth/connector/token`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: this.config.deviceId,
        deviceSecret: this.config.deviceSecret,
      }),
    });
    if (!res.ok) {
      throw new Error(`Connector token exchange failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as { token: string };
    return data.token;
  }

  async start(): Promise<void> {
    this.isShuttingDown = false;
    await this.connect();
  }

  private async connect(): Promise<void> {
    if (this.isShuttingDown) return;
    try {
      const token = await this.fetchShortLivedToken();
      const ws = new WebSocket(this.config.backendWsUrl, {
        headers: {
          'x-device-id': this.config.deviceId,
          Authorization: `Bearer ${token}`,
        },
      });
      this.ws = ws;

      ws.on('open', () => {
        this.reconnectAttempts = 0;
        logger.info('Connected outbound to VOXINVOICE Central Backend');
        this.startHeartbeat();
      });

      ws.on('message', (raw) => {
        void this.handleMessage(raw.toString());
      });

      ws.on('close', (code, reason) => {
        this.stopHeartbeat();
        logger.warn({ code, reason: reason.toString() }, 'Connector WebSocket closed');
        this.scheduleReconnect();
      });

      ws.on('error', (err) => {
        logger.error({ err }, 'Connector WebSocket error');
      });
    } catch (err) {
      logger.error({ err }, 'Failed to connect to Central Backend');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.isShuttingDown) return;
    const delayMs = Math.min(30_000, 1000 * 2 ** this.reconnectAttempts);
    this.reconnectAttempts++;
    logger.info({ delayMs, attempt: this.reconnectAttempts }, 'Scheduling connector reconnect');
    setTimeout(() => {
      void this.connect();
    }, delayMs);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    const sendBeat = async () => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const health = await this.checkTallyHealth();
      this.ws.send(
        JSON.stringify({
          type: 'heartbeat',
          data: health,
        }),
      );
    };
    void sendBeat();
    this.heartbeatTimer = setInterval(() => void sendBeat(), this.config.heartbeatIntervalMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  async checkTallyHealth() {
    const result = await this.commands.health();
    return { ...result, tallyVersion: result.isTallyAvailable ? 'TallyPrime XML/HTTP' : undefined };
  }

  private async handleMessage(raw: string): Promise<void> {
    let msg: { type: string; requestId?: string; correlationId?: string; command?: string; payload?: unknown };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type !== 'rpc_request' || !msg.requestId || !msg.command) return;

    try {
      const data = await this.commands.execute(msg.command, msg.payload);
      this.ws?.send(
        JSON.stringify({
          type: 'rpc_response',
          requestId: msg.requestId,
          correlationId: msg.correlationId,
          ok: true,
          data,
        }),
      );
    } catch (err) {
      this.ws?.send(
        JSON.stringify({
          type: 'rpc_response',
          requestId: msg.requestId,
          correlationId: msg.correlationId,
          ok: false,
          error: {
            code: 'TALLY_RPC_ERROR',
            message: err instanceof Error ? err.message : 'Unknown connector error',
          },
        }),
      );
    }
  }

  async stop(): Promise<void> {
    this.isShuttingDown = true;
    this.stopHeartbeat();
    this.ws?.close(1000, 'Graceful shutdown');
  }
}
