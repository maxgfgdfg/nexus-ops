import type { ProbeResult, Service, ServiceStatus } from '../../../packages/shared/src/types.ts';

const DEFAULT_TIMEOUT_MS = 4000;
const DEGRADED_LATENCY_MS = 800;

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function probeHttp(url: string, timeoutMs: number = DEFAULT_TIMEOUT_MS): Promise<ProbeResult> {
  const checkedAt = new Date().toISOString();
  if (!isValidHttpUrl(url)) {
    return {
      status: 'outage',
      latencyMs: 0,
      error: 'Probe URL must use http or https protocol',
      checkedAt,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      redirect: 'manual',
      headers: {
        'user-agent': 'nexus-ops-probe/1.0',
      },
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const statusCode = response.status;

    let status: ServiceStatus = 'operational';
    if (statusCode >= 500) {
      status = 'outage';
    } else if (statusCode === 429 || statusCode >= 400 || latencyMs >= DEGRADED_LATENCY_MS) {
      status = 'degraded';
    }

    return {
      status,
      latencyMs,
      statusCode,
      checkedAt,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      status: 'outage',
      latencyMs,
      error: isAbort ? `Request timed out after ${timeoutMs}ms` : err instanceof Error ? err.message : 'Probe failed',
      checkedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

const BASELINE_LATENCY_BY_SLUG: Record<string, number> = {
  'auth-gateway': 42,
  'billing-api': 68,
  'search-index': 190,
  'webhook-worker': 94,
  'postgres-primary': 18,
  'cdn-edge': 24,
};

export function simulateProbe(service: Service, rng: () => number = Math.random): ProbeResult {
  const checkedAt = new Date().toISOString();
  const baseline = BASELINE_LATENCY_BY_SLUG[service.slug] ?? Math.max(25, Math.min(220, service.latencyMs || 65));
  const roll = rng();

  let status: ServiceStatus = service.status;
  let multiplier = 0.8 + rng() * 0.45;

  if (service.status === 'outage') {
    if (roll < 0.45) {
      status = 'degraded';
      multiplier = 1.9 + rng() * 0.7;
    } else {
      multiplier = 3.2 + rng() * 1.1;
    }
  } else if (service.status === 'degraded') {
    if (roll < 0.28) {
      status = 'operational';
      multiplier = 0.85 + rng() * 0.35;
    } else if (roll > 0.94) {
      status = 'outage';
      multiplier = 3.1 + rng() * 0.9;
    } else {
      multiplier = 1.65 + rng() * 0.85;
    }
  } else {
    if (roll > 0.965) {
      status = 'outage';
      multiplier = 3.4 + rng() * 1.1;
    } else if (roll > 0.90) {
      status = 'degraded';
      multiplier = 1.85 + rng() * 0.7;
    }
  }

  const latencyMs = Math.max(6, Math.round(baseline * multiplier));
  const statusCode = status === 'outage' ? 503 : status === 'degraded' && roll > 0.6 ? 429 : 200;

  return {
    status,
    latencyMs,
    statusCode,
    checkedAt,
    error: status === 'outage' ? 'Upstream health check timeout' : undefined,
  };
}
