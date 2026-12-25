import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import type {
  CreateIncidentInput,
  CreateServiceInput,
  IncidentSeverity,
  IncidentStatus,
  ServiceStatus,
  StreamEvent,
  UpdateIncidentInput,
} from '../../../packages/shared/src/types.ts';
import { isValidHttpUrl, probeHttp, simulateProbe } from './probe.ts';
import { OpsStore, StoreError } from './store.ts';

const MAX_BODY_BYTES = 64 * 1024;
const VALID_SERVICE_STATUSES = new Set<ServiceStatus>(['operational', 'degraded', 'outage']);
const VALID_INCIDENT_SEVERITIES = new Set<IncidentSeverity>(['sev1', 'sev2', 'sev3']);
const VALID_INCIDENT_STATUSES = new Set<IncidentStatus>(['open', 'acknowledged', 'resolved']);

export interface CreateServerOptions {
  dataFile?: string;
  corsOrigin?: string;
  enableBackgroundTick?: boolean;
  tickIntervalMs?: number;
  heartbeatIntervalMs?: number;
  probeTimeoutMs?: number;
}

class HttpInputError extends Error {
  statusCode: number;

  constructor(message: string, statusCode: number = 400) {
    super(message);
    this.name = 'HttpInputError';
    this.statusCode = statusCode;
  }
}

function setCorsHeaders(res: ServerResponse, corsOrigin: string): void {
  res.setHeader('Access-Control-Allow-Origin', corsOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new HttpInputError('Request body exceeds 64 KB limit', 413);
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpInputError('Request body must be valid JSON', 400);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpInputError('Request body must be a JSON object', 400);
  }

  return parsed as Record<string, unknown>;
}

function formatSseMessage(event: StreamEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`;
}

function validateCreateService(body: Record<string, unknown>): CreateServiceInput {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  const region = typeof body.region === 'string' ? body.region.trim() : undefined;
  const description = typeof body.description === 'string' ? body.description.trim() : undefined;
  const probeUrl = typeof body.probeUrl === 'string' ? body.probeUrl.trim() : undefined;

  if (name.length < 2 || name.length > 64) {
    throw new HttpInputError('Field "name" must be between 2 and 64 characters');
  }
  if (endpoint.length < 3 || endpoint.length > 200) {
    throw new HttpInputError('Field "endpoint" must be between 3 and 200 characters');
  }
  if (region && region.length > 40) {
    throw new HttpInputError('Field "region" must be at most 40 characters');
  }
  if (description && description.length > 240) {
    throw new HttpInputError('Field "description" must be at most 240 characters');
  }
  if (probeUrl && !isValidHttpUrl(probeUrl)) {
    throw new HttpInputError('Field "probeUrl" must be a valid http or https URL');
  }

  return { name, endpoint, region, description, probeUrl: probeUrl || undefined };
}

function validateCreateIncident(body: Record<string, unknown>): CreateIncidentInput {
  const serviceId = typeof body.serviceId === 'string' ? body.serviceId.trim() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const summary = typeof body.summary === 'string' ? body.summary.trim() : undefined;
  const severity = typeof body.severity === 'string' ? (body.severity.trim() as IncidentSeverity) : 'sev2';
  const owner = typeof body.owner === 'string' ? body.owner.trim() : undefined;

  if (!serviceId) {
    throw new HttpInputError('Field "serviceId" is required');
  }
  if (title.length < 3 || title.length > 120) {
    throw new HttpInputError('Field "title" must be between 3 and 120 characters');
  }
  if (!VALID_INCIDENT_SEVERITIES.has(severity)) {
    throw new HttpInputError('Field "severity" must be one of: sev1, sev2, sev3');
  }
  if (summary && summary.length > 500) {
    throw new HttpInputError('Field "summary" must be at most 500 characters');
  }
  if (owner && owner.length > 48) {
    throw new HttpInputError('Field "owner" must be at most 48 characters');
  }

  return { serviceId, title, summary, severity, owner };
}

function validateUpdateIncident(body: Record<string, unknown>): UpdateIncidentInput {
  const patch: UpdateIncidentInput = {};

  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !VALID_INCIDENT_STATUSES.has(body.status as IncidentStatus)) {
      throw new HttpInputError('Field "status" must be one of: open, acknowledged, resolved');
    }
    patch.status = body.status as IncidentStatus;
  }
  if (body.summary !== undefined) {
    if (typeof body.summary !== 'string' || body.summary.trim().length > 500) {
      throw new HttpInputError('Field "summary" must be a string up to 500 characters');
    }
    patch.summary = body.summary;
  }
  if (body.owner !== undefined) {
    if (typeof body.owner !== 'string' || body.owner.trim().length > 48) {
      throw new HttpInputError('Field "owner" must be a string up to 48 characters');
    }
    patch.owner = body.owner;
  }

  if (patch.status === undefined && patch.summary === undefined && patch.owner === undefined) {
    throw new HttpInputError('Provide at least one updatable field: status, summary, or owner');
  }

  return patch;
}

export function createServer(options: CreateServerOptions = {}): http.Server {
  const store = new OpsStore(options.dataFile);
  const corsOrigin = options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*';
  const tickIntervalMs = options.tickIntervalMs ?? Number(process.env.TICK_INTERVAL_MS ?? 4000);
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 15_000;
  const probeTimeoutMs = options.probeTimeoutMs ?? 4000;
  const enableBackgroundTick = options.enableBackgroundTick ?? true;

  const clients = new Set<ServerResponse>();

  const broadcast = (event: StreamEvent): void => {
    const chunk = formatSseMessage(event);
    for (const client of clients) {
      if (client.writableEnded || client.destroyed) {
        clients.delete(client);
        continue;
      }
      client.write(chunk);
    }
  };

  const broadcastUpdate = (reason: string): void => {
    broadcast({
      type: 'update',
      payload: {
        reason,
        snapshot: store.getSnapshot(),
      },
    });
  };

  const server = http.createServer(async (req, res) => {
    setCorsHeaders(res, corsOrigin);

    const method = req.method ?? 'GET';
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const host = req.headers.host ?? 'localhost';
    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://${host}`);
    } catch {
      sendJson(res, 400, { error: 'Invalid request URL' });
      return;
    }

    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          status: 'ok',
          service: 'nexus-ops-api',
          uptimeSec: Math.round(process.uptime()),
          timestamp: new Date().toISOString(),
          clients: clients.size,
          services: store.listServices().length,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/snapshot') {
        sendJson(res, 200, store.getSnapshot());
        return;
      }

      if (method === 'GET' && pathname === '/api/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders?.();
        res.write(formatSseMessage({ type: 'snapshot', payload: store.getSnapshot() }));
        clients.add(res);

        const cleanup = () => {
          clients.delete(res);
        };
        req.on('close', cleanup);
        res.on('close', cleanup);
        return;
      }

      if (method === 'GET' && pathname === '/api/services') {
        const statusParam = url.searchParams.get('status');
        if (statusParam && !VALID_SERVICE_STATUSES.has(statusParam as ServiceStatus)) {
          sendJson(res, 400, { error: 'Invalid status filter. Use operational, degraded, or outage.' });
          return;
        }
        sendJson(res, 200, {
          services: store.listServices(statusParam ? (statusParam as ServiceStatus) : undefined),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/services') {
        const body = await readJsonBody(req);
        const input = validateCreateService(body);
        const service = store.addService(input);
        broadcastUpdate('service.created');
        sendJson(res, 201, service);
        return;
      }

      const serviceCheckMatch = pathname.match(/^\/api\/services\/([^/]+)\/check$/);
      if (method === 'POST' && serviceCheckMatch) {
        const id = decodeURIComponent(serviceCheckMatch[1]);
        const target = store.getService(id);
        if (!target) {
          sendJson(res, 404, { error: `Service "${id}" not found` });
          return;
        }
        const probe = target.probeUrl
          ? await probeHttp(target.probeUrl, probeTimeoutMs)
          : simulateProbe(target);
        const updated = store.recordProbe(id, probe);
        broadcastUpdate('service.checked');
        sendJson(res, 200, { service: updated, probe });
        return;
      }

      const serviceItemMatch = pathname.match(/^\/api\/services\/([^/]+)$/);
      if (method === 'DELETE' && serviceItemMatch) {
        const id = decodeURIComponent(serviceItemMatch[1]);
        const deleted = store.deleteService(id);
        if (!deleted) {
          sendJson(res, 404, { error: `Service "${id}" not found` });
          return;
        }
        broadcastUpdate('service.deleted');
        sendJson(res, 200, { deleted: true, id });
        return;
      }

      if (method === 'GET' && pathname === '/api/incidents') {
        const statusParam = url.searchParams.get('status');
        if (statusParam && !VALID_INCIDENT_STATUSES.has(statusParam as IncidentStatus)) {
          sendJson(res, 400, { error: 'Invalid status filter. Use open, acknowledged, or resolved.' });
          return;
        }
        sendJson(res, 200, {
          incidents: store.listIncidents(statusParam ? (statusParam as IncidentStatus) : undefined),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/incidents') {
        const body = await readJsonBody(req);
        const input = validateCreateIncident(body);
        const incident = store.createIncident(input);
        broadcastUpdate('incident.created');
        sendJson(res, 201, incident);
        return;
      }

      const incidentItemMatch = pathname.match(/^\/api\/incidents\/([^/]+)$/);
      if (method === 'PATCH' && incidentItemMatch) {
        const id = decodeURIComponent(incidentItemMatch[1]);
        const body = await readJsonBody(req);
        const patch = validateUpdateIncident(body);
        const updated = store.updateIncident(id, patch);
        if (!updated) {
          sendJson(res, 404, { error: `Incident "${id}" not found` });
          return;
        }
        broadcastUpdate('incident.updated');
        sendJson(res, 200, updated);
        return;
      }

      sendJson(res, 404, { error: `Route ${method} ${pathname} not found` });
    } catch (err) {
      if (err instanceof HttpInputError || err instanceof StoreError) {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
      sendJson(res, 500, { error: 'Internal server error' });
    }
  });

  const heartbeatTimer = setInterval(() => {
    if (clients.size === 0) return;
    broadcast({ type: 'heartbeat', payload: { timestamp: new Date().toISOString() } });
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  let tickTimer: NodeJS.Timeout | undefined;
  if (enableBackgroundTick && tickIntervalMs > 0) {
    tickTimer = setInterval(() => {
      const snapshot = store.tickSimulation();
      if (clients.size > 0) {
        broadcast({ type: 'update', payload: { reason: 'probe.tick', snapshot } });
      }
    }, tickIntervalMs);
    tickTimer.unref?.();
  }

  server.on('close', () => {
    clearInterval(heartbeatTimer);
    if (tickTimer) clearInterval(tickTimer);
    for (const client of clients) {
      if (!client.writableEnded) client.end();
    }
    clients.clear();
  });

  return server;
}

const isDirectRun = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (isDirectRun) {
  const port = Number(process.env.PORT ?? 4000);
  const host = process.env.HOST ?? '0.0.0.0';
  const server = createServer({
    dataFile: process.env.DATA_FILE,
    corsOrigin: process.env.CORS_ORIGIN ?? '*',
  });

  server.listen(port, host, () => {
    console.log(`[nexus-ops-api] listening on http://${host}:${port}`);
  });

  const shutdown = () => {
    console.log('[nexus-ops-api] shutting down');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
