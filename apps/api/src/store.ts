import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  CreateIncidentInput,
  CreateServiceInput,
  Incident,
  IncidentStatus,
  LatencySample,
  OpsMetrics,
  OpsSnapshot,
  ProbeResult,
  Service,
  ServiceStatus,
  UpdateIncidentInput,
} from '../../../packages/shared/src/types.ts';
import { simulateProbe } from './probe.ts';

const MAX_SAMPLES = 24;

interface PersistedState {
  version: 1;
  services: Service[];
  incidents: Incident[];
}

export class StoreError extends Error {
  statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'StoreError';
    this.statusCode = statusCode;
  }
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'service';
}

function computePercentile(values: number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1));
  return sorted[idx];
}

function buildSeedSamples(
  baseLatency: number,
  targetStatus: ServiceStatus,
  nowMs: number,
  jitterSeed: number,
): LatencySample[] {
  const samples: LatencySample[] = [];
  for (let i = MAX_SAMPLES - 1; i >= 0; i--) {
    const wave = Math.sin((i + jitterSeed) * 0.65) * 0.14 + Math.cos((i + jitterSeed) * 0.27) * 0.08;
    const isTailSpike = targetStatus === 'degraded' && i < 6;
    const isOutageTail = targetStatus === 'outage' && i < 4;
    const factor = isOutageTail ? 3.2 : isTailSpike ? 1.85 : 1 + wave;
    const latencyMs = Math.max(6, Math.round(baseLatency * factor));
    const status: ServiceStatus = isOutageTail ? 'outage' : isTailSpike ? 'degraded' : 'operational';
    samples.push({
      timestamp: new Date(nowMs - i * 60_000).toISOString(),
      latencyMs,
      status,
      statusCode: status === 'outage' ? 503 : status === 'degraded' ? 429 : 200,
    });
  }
  return samples;
}

function recalcServiceStats(service: Service): void {
  const samples = service.samples;
  if (samples.length === 0) return;
  const latest = samples[samples.length - 1];
  const latencies = samples.map((s) => s.latencyMs);
  const operationalCount = samples.filter((s) => s.status === 'operational').length;
  const degradedCount = samples.filter((s) => s.status === 'degraded').length;
  const outageCount = samples.filter((s) => s.status === 'outage').length;

  service.status = latest.status;
  service.latencyMs = latest.latencyMs;
  service.p95Ms = computePercentile(latencies, 95);
  service.lastCheckedAt = latest.timestamp;

  const weightedHealthy = operationalCount + degradedCount * 0.65;
  const sampleUptime = (weightedHealthy / samples.length) * 100;
  service.uptimePct = Math.round((Math.min(99.99, Math.max(85, 92 + sampleUptime * 0.0799))) * 100) / 100;
  if (outageCount === 0 && degradedCount === 0) {
    service.uptimePct = Math.max(service.uptimePct, 99.9);
  }
  service.errorRatePct = Math.round(((outageCount + degradedCount * 0.35) / samples.length) * 1000) / 10;
}

function createInitialState(): PersistedState {
  const now = Date.now();
  const iso = (offsetMinutes: number) => new Date(now - offsetMinutes * 60_000).toISOString();

  const definitions: Array<{
    id: string;
    name: string;
    region: string;
    endpoint: string;
    description: string;
    baseLatency: number;
    status: ServiceStatus;
    seed: number;
  }> = [
    {
      id: 'svc-auth',
      name: 'Auth Gateway',
      region: 'eu-central-1',
      endpoint: 'https://auth.internal.nexus/health',
      description: 'OAuth token issuance, session refresh, and JWKS edge validation.',
      baseLatency: 42,
      status: 'operational',
      seed: 1,
    },
    {
      id: 'svc-billing',
      name: 'Billing API',
      region: 'us-east-1',
      endpoint: 'https://billing.internal.nexus/health',
      description: 'Invoice ledger, subscription webhooks, and payment idempotency.',
      baseLatency: 68,
      status: 'operational',
      seed: 3,
    },
    {
      id: 'svc-search',
      name: 'Search Index',
      region: 'eu-west-1',
      endpoint: 'https://search.internal.nexus/health',
      description: 'Full-text catalog query cluster and incremental indexing pipeline.',
      baseLatency: 185,
      status: 'degraded',
      seed: 7,
    },
    {
      id: 'svc-webhooks',
      name: 'Webhook Worker',
      region: 'us-west-2',
      endpoint: 'https://hooks.internal.nexus/health',
      description: 'Outbound delivery queue with exponential retry and dead-letter store.',
      baseLatency: 92,
      status: 'operational',
      seed: 11,
    },
    {
      id: 'svc-postgres',
      name: 'Postgres Primary',
      region: 'eu-central-1',
      endpoint: 'pg://primary.db.nexus:5432',
      description: 'Transactional primary node with streaming read replica in eu-west-1.',
      baseLatency: 18,
      status: 'operational',
      seed: 15,
    },
    {
      id: 'svc-cdn',
      name: 'CDN Edge',
      region: 'global-anycast',
      endpoint: 'https://edge.cdn.nexus/ping',
      description: 'Static asset caching, TLS termination, and regional request routing.',
      baseLatency: 24,
      status: 'operational',
      seed: 19,
    },
  ];

  const services: Service[] = definitions.map((def) => {
    const samples = buildSeedSamples(def.baseLatency, def.status, now, def.seed);
    const service: Service = {
      id: def.id,
      name: def.name,
      slug: slugify(def.name),
      region: def.region,
      endpoint: def.endpoint,
      description: def.description,
      status: def.status,
      uptimePct: 99.95,
      latencyMs: def.baseLatency,
      p95Ms: def.baseLatency,
      errorRatePct: 0,
      lastCheckedAt: samples[samples.length - 1].timestamp,
      samples,
    };
    recalcServiceStats(service);
    return service;
  });

  const incidents: Incident[] = [
    {
      id: 'inc-1042',
      serviceId: 'svc-search',
      serviceName: 'Search Index',
      title: 'Elevated p95 query latency in eu-west-1',
      summary: 'Shard rebalancing after a bulk catalog import pushed tail latency above 300ms.',
      severity: 'sev2',
      status: 'open',
      owner: 'oncall-search',
      createdAt: iso(18),
      updatedAt: iso(6),
    },
    {
      id: 'inc-1041',
      serviceId: 'svc-webhooks',
      serviceName: 'Webhook Worker',
      title: 'Delayed outbound retries on partner endpoint',
      summary: 'One downstream receiver returned 429 bursts; worker isolated retries to its own queue.',
      severity: 'sev3',
      status: 'acknowledged',
      owner: 'platform-core',
      createdAt: iso(95),
      acknowledgedAt: iso(84),
      updatedAt: iso(42),
    },
    {
      id: 'inc-1040',
      serviceId: 'svc-billing',
      serviceName: 'Billing API',
      title: 'Connection pool saturation during invoice batch',
      summary: 'Raised PgBouncer pool cap from 40 to 80 connections and staggered nightly invoice jobs.',
      severity: 'sev2',
      status: 'resolved',
      owner: 'billing-sre',
      createdAt: iso(340),
      acknowledgedAt: iso(332),
      resolvedAt: iso(295),
      updatedAt: iso(295),
    },
  ];

  return { version: 1, services, incidents };
}

export class OpsStore {
  private services: Service[];
  private incidents: Incident[];
  private dataFile?: string;

  constructor(dataFile?: string) {
    this.dataFile = dataFile;
    const loaded = dataFile ? this.loadFromDisk(dataFile) : null;
    const initial = loaded ?? createInitialState();
    this.services = initial.services;
    this.incidents = initial.incidents;
    if (dataFile && !loaded) {
      this.persist();
    }
  }

  private loadFromDisk(filePath: string): PersistedState | null {
    if (!existsSync(filePath)) return null;
    try {
      const raw = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (Array.isArray(parsed.services) && Array.isArray(parsed.incidents)) {
        return {
          version: 1,
          services: parsed.services,
          incidents: parsed.incidents,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  private persist(): void {
    if (!this.dataFile) return;
    const dir = dirname(this.dataFile);
    mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.dataFile}.tmp`;
    const payload: PersistedState = {
      version: 1,
      services: this.services,
      incidents: this.incidents,
    };
    writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    renameSync(tmpPath, this.dataFile);
  }

  private computeMetrics(): OpsMetrics {
    const totalServices = this.services.length;
    const healthyServices = this.services.filter((s) => s.status === 'operational').length;
    const degradedServices = this.services.filter((s) => s.status === 'degraded').length;
    const outageServices = this.services.filter((s) => s.status === 'outage').length;
    const overallUptimePct =
      totalServices === 0
        ? 100
        : Math.round((this.services.reduce((acc, s) => acc + s.uptimePct, 0) / totalServices) * 100) / 100;
    const avgLatencyMs =
      totalServices === 0
        ? 0
        : Math.round(this.services.reduce((acc, s) => acc + s.latencyMs, 0) / totalServices);
    const activeIncidents = this.incidents.filter((i) => i.status !== 'resolved').length;

    return {
      overallUptimePct,
      avgLatencyMs,
      activeIncidents,
      healthyServices,
      degradedServices,
      outageServices,
      totalServices,
    };
  }

  getSnapshot(): OpsSnapshot {
    return {
      generatedAt: new Date().toISOString(),
      mode: 'live',
      metrics: this.computeMetrics(),
      services: structuredClone(this.services),
      incidents: structuredClone(this.incidents),
    };
  }

  listServices(status?: ServiceStatus): Service[] {
    const items = status ? this.services.filter((s) => s.status === status) : this.services;
    return structuredClone(items);
  }

  getService(id: string): Service | undefined {
    const found = this.services.find((s) => s.id === id);
    return found ? structuredClone(found) : undefined;
  }

  addService(input: CreateServiceInput): Service {
    const slug = slugify(input.name);
    if (this.services.some((s) => s.slug === slug)) {
      throw new StoreError(`Service with name "${input.name}" already exists`, 409);
    }

    const now = new Date().toISOString();
    const initialLatency = 45;
    const service: Service = {
      id: `svc-${randomUUID().slice(0, 8)}`,
      name: input.name.trim(),
      slug,
      region: (input.region?.trim() || 'eu-central-1'),
      endpoint: input.endpoint.trim(),
      probeUrl: input.probeUrl?.trim() || undefined,
      description: input.description?.trim() || 'Custom monitored service endpoint.',
      status: 'operational',
      uptimePct: 100,
      latencyMs: initialLatency,
      p95Ms: initialLatency,
      errorRatePct: 0,
      lastCheckedAt: now,
      samples: [
        {
          timestamp: now,
          latencyMs: initialLatency,
          status: 'operational',
          statusCode: 200,
        },
      ],
    };

    this.services.push(service);
    this.persist();
    return structuredClone(service);
  }

  recordProbe(id: string, result: ProbeResult): Service | undefined {
    const service = this.services.find((s) => s.id === id);
    if (!service) return undefined;

    service.samples.push({
      timestamp: result.checkedAt,
      latencyMs: result.latencyMs,
      status: result.status,
      statusCode: result.statusCode,
    });
    if (service.samples.length > MAX_SAMPLES) {
      service.samples.splice(0, service.samples.length - MAX_SAMPLES);
    }

    recalcServiceStats(service);
    this.persist();
    return structuredClone(service);
  }

  deleteService(id: string): boolean {
    const index = this.services.findIndex((s) => s.id === id);
    if (index === -1) return false;
    this.services.splice(index, 1);

    const now = new Date().toISOString();
    for (const incident of this.incidents) {
      if (incident.serviceId === id && incident.status !== 'resolved') {
        incident.status = 'resolved';
        incident.resolvedAt = incident.resolvedAt ?? now;
        incident.updatedAt = now;
      }
    }

    this.persist();
    return true;
  }

  listIncidents(status?: IncidentStatus): Incident[] {
    const items = status ? this.incidents.filter((i) => i.status === status) : this.incidents;
    return structuredClone(items);
  }

  getIncident(id: string): Incident | undefined {
    const found = this.incidents.find((i) => i.id === id);
    return found ? structuredClone(found) : undefined;
  }

  createIncident(input: CreateIncidentInput): Incident {
    const service = this.services.find((s) => s.id === input.serviceId);
    if (!service) {
      throw new StoreError(`Service "${input.serviceId}" not found`, 404);
    }

    const now = new Date().toISOString();
    const incident: Incident = {
      id: `inc-${randomUUID().slice(0, 8)}`,
      serviceId: service.id,
      serviceName: service.name,
      title: input.title.trim(),
      summary: input.summary?.trim() || 'Investigating reported anomaly.',
      severity: input.severity,
      status: 'open',
      owner: input.owner?.trim() || 'oncall',
      createdAt: now,
      updatedAt: now,
    };

    this.incidents.unshift(incident);
    this.persist();
    return structuredClone(incident);
  }

  updateIncident(id: string, patch: UpdateIncidentInput): Incident | undefined {
    const incident = this.incidents.find((i) => i.id === id);
    if (!incident) return undefined;

    const now = new Date().toISOString();
    if (patch.summary !== undefined) {
      incident.summary = patch.summary.trim();
    }
    if (patch.owner !== undefined) {
      incident.owner = patch.owner.trim() || incident.owner;
    }
    if (patch.status !== undefined) {
      incident.status = patch.status;
      if (patch.status === 'acknowledged') {
        incident.acknowledgedAt = incident.acknowledgedAt ?? now;
      } else if (patch.status === 'resolved') {
        incident.acknowledgedAt = incident.acknowledgedAt ?? now;
        incident.resolvedAt = incident.resolvedAt ?? now;
      } else if (patch.status === 'open') {
        incident.resolvedAt = undefined;
      }
    }
    incident.updatedAt = now;
    this.persist();
    return structuredClone(incident);
  }

  tickSimulation(): OpsSnapshot {
    for (const service of this.services) {
      if (service.probeUrl) continue;
      const result = simulateProbe(service);
      service.samples.push({
        timestamp: result.checkedAt,
        latencyMs: result.latencyMs,
        status: result.status,
        statusCode: result.statusCode,
      });
      if (service.samples.length > MAX_SAMPLES) {
        service.samples.splice(0, service.samples.length - MAX_SAMPLES);
      }
      recalcServiceStats(service);
    }
    this.persist();
    return this.getSnapshot();
  }
}
