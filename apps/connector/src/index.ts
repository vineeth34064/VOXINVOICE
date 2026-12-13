import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { TallyConnectorService } from './connector-service.js';

// Windows services can start outside the connector directory.
dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const backendWsUrl = process.env.BACKEND_WS_URL || 'ws://127.0.0.1:4000/ws/connector';
const backendHttpUrl =
  process.env.BACKEND_HTTP_URL ||
  backendWsUrl.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/ws\/connector$/, '');

const service = new TallyConnectorService({
  backendWsUrl,
  backendHttpUrl,
  deviceId: process.env.CONNECTOR_DEVICE_ID || '',
  deviceSecret: process.env.CONNECTOR_DEVICE_SECRET || '',
  companyName: process.env.TALLY_COMPANY_NAME || '',
  heartbeatIntervalMs: Number(process.env.CONNECTOR_HEARTBEAT_INTERVAL_MS || 10000),
});

void service.start();

process.on('SIGINT', () => void service.stop().then(() => process.exit(0)));
process.on('SIGTERM', () => void service.stop().then(() => process.exit(0)));
