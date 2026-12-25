import type {
  CreateIncidentInput,
  CreateServiceInput,
  Incident,
  OpsSnapshot,
  ProbeResult,
  Service,
  UpdateIncidentInput,
} from '@shared/types';

export const API_BASE = (import.meta.env.VITE_API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  return data;
}

export function fetchSnapshot(signal?: AbortSignal): Promise<OpsSnapshot> {
  return requestJson<OpsSnapshot>('/api/snapshot', { signal });
}

export function createService(input: CreateServiceInput): Promise<Service> {
  return requestJson<Service>('/api/services', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function probeService(id: string): Promise<{ service: Service; probe: ProbeResult }> {
  return requestJson<{ service: Service; probe: ProbeResult }>(`/api/services/${encodeURIComponent(id)}/check`, {
    method: 'POST',
  });
}

export function deleteService(id: string): Promise<{ deleted: boolean; id: string }> {
  return requestJson<{ deleted: boolean; id: string }>(`/api/services/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function createIncident(input: CreateIncidentInput): Promise<Incident> {
  return requestJson<Incident>('/api/incidents', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateIncident(id: string, patch: UpdateIncidentInput): Promise<Incident> {
  return requestJson<Incident>(`/api/incidents/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function openOpsStream(handlers: {
  onSnapshot: (snapshot: OpsSnapshot) => void;
  onUpdate: (snapshot: OpsSnapshot, reason: string) => void;
  onOpen?: () => void;
  onError?: () => void;
}): EventSource {
  const source = new EventSource(`${API_BASE}/api/stream`);

  source.addEventListener('open', () => {
    handlers.onOpen?.();
  });

  source.addEventListener('snapshot', (event) => {
    const msg = event as MessageEvent<string>;
    try {
      const snapshot = JSON.parse(msg.data) as OpsSnapshot;
      handlers.onSnapshot(snapshot);
    } catch {
      // ignore malformed event frames
    }
  });

  source.addEventListener('update', (event) => {
    const msg = event as MessageEvent<string>;
    try {
      const payload = JSON.parse(msg.data) as { reason: string; snapshot: OpsSnapshot };
      handlers.onUpdate(payload.snapshot, payload.reason);
    } catch {
      // ignore malformed event frames
    }
  });

  source.addEventListener('error', () => {
    handlers.onError?.();
  });

  return source;
}
