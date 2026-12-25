import type {
  CreateIncidentInput,
  CreateServiceInput,
  Incident,
  LatencySample,
  OpsMetrics,
  OpsSnapshot,
  ProbeResult,
  Service,
  ServiceStatus,
  UpdateIncidentInput,
} from '@shared/types';

const MAX_SAMPLES = 24;

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'service'
  );
}

function p95(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1))];
}

function recalcService(service: Service): void {
  const latest = service.samples[service.samples.length - 1];
  if (!latest) return;
  const ok = service.samples.filter((s) => s.status === 'operational').length;
  const deg = service.samples.filter((s) => s.status === 'degraded').length;
  const out = service.samples.filter((s) => s.status === 'outage').length;
  service.status = latest.status;
  service.latencyMs = latest.latencyMs;
  service.p95Ms = p95(service.samples.map((s) => s.latencyMs));
  service.lastCheckedAt = latest.timestamp;
  const ratio = ((ok + deg * 0.65) / service.samples.length) * 100;
  service.uptimePct = Math.round(Math.min(99.99, Math.max(85, 92 + ratio * 0.0799)) * 100) / 100;
  if (deg === 0 && out === 0) service.uptimePct = Math.max(service.uptimePct, 99.9);
  service.errorRatePct = Math.round(((out + deg * 0.35) / service.samples.length) * 1000) / 10;
}

function calcMetrics(services: Service[], incidents: Incident[]): OpsMetrics {
  const total = services.length;
  return {
    overallUptimePct:
      total === 0 ? 100 : Math.round((services.reduce((sum, s) => sum + s.uptimePct, 0) / total) * 100) / 100,
    avgLatencyMs: total === 0 ? 0 : Math.round(services.reduce((sum, s) => sum + s.latencyMs, 0) / total),
    activeIncidents: incidents.filter((i) => i.status !== 'resolved').length,
    healthyServices: services.filter((s) => s.status === 'operational').length,
    degradedServices: services.filter((s) => s.status === 'degraded').length,
    outageServices: services.filter((s) => s.status === 'outage').length,
    totalServices: total,
  };
}

function seedSamples(base: number, target: ServiceStatus, now: number, seed: number): LatencySample[] {
  const items: LatencySample[] = [];
  for (let i = MAX_SAMPLES - 1; i >= 0; i--) {
    const wave = Math.sin((i + seed) * 0.65) * 0.14 + Math.cos((i + seed) * 0.27) * 0.08;
    const isDegraded = target === 'degraded' && i < 6;
    const factor = isDegraded ? 1.85 : 1 + wave;
    const status: ServiceStatus = isDegraded ? 'degraded' : 'operational';
    items.push({
      timestamp: new Date(now - i * 60_000).toISOString(),
      latencyMs: Math.max(6, Math.round(base * factor)),
      status,
      statusCode: isDegraded ? 429 : 200,
    });
  }
  return items;
}

export function createDemoSnapshot(): OpsSnapshot {
  const now = Date.now();
  const iso = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();

  const defs: Array<{
    id: string;
    name: string;
    region: string;
    endpoint: string;
    description: string;
    base: number;
    status: ServiceStatus;
    seed: number;
  }> = [
    {
      id: 'svc-auth',
      name: 'Auth Gateway',
      region: 'eu-central-1',
      endpoint: 'https://auth.internal.nexus/health',
      description: 'OAuth token issuance, session refresh, and JWKS edge validation.',
      base: 42,
      status: 'operational',
      seed: 1,
    },
    {
      id: 'svc-billing',
      name: 'Billing API',
      region: 'us-east-1',
      endpoint: 'https://billing.internal.nexus/health',
      description: 'Invoice ledger, subscription webhooks, and payment idempotency.',
      base: 68,
      status: 'operational',
      seed: 3,
    },
    {
      id: 'svc-search',
      name: 'Search Index',
      region: 'eu-west-1',
      endpoint: 'https://search.internal.nexus/health',
      description: 'Full-text catalog query cluster and incremental indexing pipeline.',
      base: 185,
      status: 'degraded',
      seed: 7,
    },
    {
      id: 'svc-webhooks',
      name: 'Webhook Worker',
      region: 'us-west-2',
      endpoint: 'https://hooks.internal.nexus/health',
      description: 'Outbound delivery queue with exponential retry and dead-letter store.',
      base: 92,
      status: 'operational',
      seed: 11,
    },
    {
      id: 'svc-postgres',
      name: 'Postgres Primary',
      region: 'eu-central-1',
      endpoint: 'pg://primary.db.nexus:5432',
      description: 'Transactional primary node with streaming read replica in eu-west-1.',
      base: 18,
      status: 'operational',
      seed: 15,
    },
    {
      id: 'svc-cdn',
      name: 'CDN Edge',
      region: 'global-anycast',
      endpoint: 'https://edge.cdn.nexus/ping',
      description: 'Static asset caching, TLS termination, and regional request routing.',
      base: 24,
      status: 'operational',
      seed: 19,
    },
  ];

  const services: Service[] = defs.map((def) => {
    const samples = seedSamples(def.base, def.status, now, def.seed);
    const service: Service = {
      id: def.id,
      name: def.name,
      slug: slugify(def.name),
      region: def.region,
      endpoint: def.endpoint,
      description: def.description,
      status: def.status,
      uptimePct: 99.95,
      latencyMs: def.base,
      p95Ms: def.base,
      errorRatePct: 0,
      lastCheckedAt: samples[samples.length - 1].timestamp,
      samples,
    };
    recalcService(service);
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

  return {
    generatedAt: new Date(now).toISOString(),
    mode: 'demo',
    metrics: calcMetrics(services, incidents),
    services,
    incidents,
  };
}

function nextSample(service: Service): ProbeResult {
  const checkedAt = new Date().toISOString();
  const base = Math.max(18, Math.min(200, service.samples[0]?.latencyMs ?? 60));
  const roll = Math.random();
  let status: ServiceStatus = service.status;
  let mult = 0.85 + Math.random() * 0.4;

  if (service.status === 'outage') {
    if (roll < 0.45) {
      status = 'degraded';
      mult = 1.9 + Math.random() * 0.5;
    } else {
      mult = 3.1 + Math.random() * 0.9;
    }
  } else if (service.status === 'degraded') {
    if (roll < 0.28) {
      status = 'operational';
      mult = 0.85 + Math.random() * 0.35;
    } else if (roll > 0.95) {
      status = 'outage';
      mult = 3.0 + Math.random() * 0.8;
    } else {
      mult = 1.65 + Math.random() * 0.65;
    }
  } else if (roll > 0.965) {
    status = 'outage';
    mult = 3.2 + Math.random() * 0.9;
  } else if (roll > 0.90) {
    status = 'degraded';
    mult = 1.8 + Math.random() * 0.6;
  }

  return {
    status,
    latencyMs: Math.max(6, Math.round(base * mult)),
    statusCode: status === 'outage' ? 503 : status === 'degraded' && roll > 0.55 ? 429 : 200,
    checkedAt,
  };
}

function toLatencySample(probe: ProbeResult): LatencySample {
  return {
    timestamp: probe.checkedAt,
    latencyMs: probe.latencyMs,
    status: probe.status,
    statusCode: probe.statusCode,
  };
}

export function tickDemoSnapshot(current: OpsSnapshot): OpsSnapshot {
  const services = current.services.map((svc) => {
    const sample = nextSample(svc);
    const clone: Service = {
      ...svc,
      samples: [...svc.samples, toLatencySample(sample)].slice(-MAX_SAMPLES),
    };
    recalcService(clone);
    return clone;
  });
  return {
    generatedAt: new Date().toISOString(),
    mode: 'demo',
    metrics: calcMetrics(services, current.incidents),
    services,
    incidents: current.incidents,
  };
}

export function demoProbeService(current: OpsSnapshot, id: string): { snapshot: OpsSnapshot; probe: ProbeResult } {
  const target = current.services.find((s) => s.id === id);
  const probe = target ? nextSample(target) : { status: 'operational' as const, latencyMs: 40, statusCode: 200, checkedAt: new Date().toISOString() };
  const services = current.services.map((svc) => {
    if (svc.id !== id) return svc;
    const clone: Service = {
      ...svc,
      samples: [...svc.samples, toLatencySample(probe)].slice(-MAX_SAMPLES),
    };
    recalcService(clone);
    return clone;
  });
  return {
    probe,
    snapshot: {
      generatedAt: new Date().toISOString(),
      mode: 'demo',
      metrics: calcMetrics(services, current.incidents),
      services,
      incidents: current.incidents,
    },
  };
}

export function demoAddService(current: OpsSnapshot, input: CreateServiceInput): OpsSnapshot {
  const now = new Date().toISOString();
  const svc: Service = {
    id: `svc-${Math.random().toString(36).slice(2, 10)}`,
    name: input.name.trim(),
    slug: slugify(input.name),
    region: input.region?.trim() || 'eu-central-1',
    endpoint: input.endpoint.trim(),
    probeUrl: input.probeUrl?.trim() || undefined,
    description: input.description?.trim() || 'Custom monitored service endpoint.',
    status: 'operational',
    uptimePct: 100,
    latencyMs: 44,
    p95Ms: 44,
    errorRatePct: 0,
    lastCheckedAt: now,
    samples: [{ timestamp: now, latencyMs: 44, status: 'operational', statusCode: 200 }],
  };
  const services = [...current.services, svc];
  return {
    generatedAt: now,
    mode: 'demo',
    metrics: calcMetrics(services, current.incidents),
    services,
    incidents: current.incidents,
  };
}

export function demoDeleteService(current: OpsSnapshot, id: string): OpsSnapshot {
  const now = new Date().toISOString();
  const services = current.services.filter((s) => s.id !== id);
  const incidents = current.incidents.map((inc) =>
    inc.serviceId === id && inc.status !== 'resolved'
      ? { ...inc, status: 'resolved' as const, resolvedAt: inc.resolvedAt ?? now, updatedAt: now }
      : inc,
  );
  return {
    generatedAt: now,
    mode: 'demo',
    metrics: calcMetrics(services, incidents),
    services,
    incidents,
  };
}

export function demoCreateIncident(current: OpsSnapshot, input: CreateIncidentInput): OpsSnapshot {
  const svc = current.services.find((s) => s.id === input.serviceId);
  const now = new Date().toISOString();
  const inc: Incident = {
    id: `inc-${Math.floor(1043 + Math.random() * 8000)}`,
    serviceId: input.serviceId,
    serviceName: svc?.name ?? 'Unknown service',
    title: input.title.trim(),
    summary: input.summary?.trim() || 'Investigating reported anomaly.',
    severity: input.severity,
    status: 'open',
    owner: input.owner?.trim() || 'oncall',
    createdAt: now,
    updatedAt: now,
  };
  const incidents = [inc, ...current.incidents];
  return {
    generatedAt: now,
    mode: 'demo',
    metrics: calcMetrics(current.services, incidents),
    services: current.services,
    incidents,
  };
}

export function demoUpdateIncident(current: OpsSnapshot, id: string, patch: UpdateIncidentInput): OpsSnapshot {
  const now = new Date().toISOString();
  const incidents = current.incidents.map((inc) => {
    if (inc.id !== id) return inc;
    const next: Incident = { ...inc, updatedAt: now };
    if (patch.summary !== undefined) next.summary = patch.summary.trim();
    if (patch.owner !== undefined) next.owner = patch.owner.trim() || inc.owner;
    if (patch.status !== undefined) {
      next.status = patch.status;
      if (patch.status === 'acknowledged') {
        next.acknowledgedAt = next.acknowledgedAt ?? now;
      } else if (patch.status === 'resolved') {
        next.acknowledgedAt = next.acknowledgedAt ?? now;
        next.resolvedAt = next.resolvedAt ?? now;
      } else if (patch.status === 'open') {
        next.resolvedAt = undefined;
      }
    }
    return next;
  });
  return {
    generatedAt: now,
    mode: 'demo',
    metrics: calcMetrics(current.services, incidents),
    services: current.services,
    incidents,
  };
}
