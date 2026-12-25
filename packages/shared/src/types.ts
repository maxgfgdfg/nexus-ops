export type ServiceStatus = 'operational' | 'degraded' | 'outage';

export type IncidentSeverity = 'sev1' | 'sev2' | 'sev3';

export type IncidentStatus = 'open' | 'acknowledged' | 'resolved';

export interface LatencySample {
  timestamp: string;
  latencyMs: number;
  status: ServiceStatus;
  statusCode?: number;
}

export interface Service {
  id: string;
  name: string;
  slug: string;
  region: string;
  endpoint: string;
  probeUrl?: string;
  description: string;
  status: ServiceStatus;
  uptimePct: number;
  latencyMs: number;
  p95Ms: number;
  errorRatePct: number;
  lastCheckedAt: string;
  samples: LatencySample[];
}

export interface CreateServiceInput {
  name: string;
  region?: string;
  endpoint: string;
  probeUrl?: string;
  description?: string;
}

export interface Incident {
  id: string;
  serviceId: string;
  serviceName: string;
  title: string;
  summary: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  owner: string;
  createdAt: string;
  acknowledgedAt?: string;
  resolvedAt?: string;
  updatedAt: string;
}

export interface CreateIncidentInput {
  serviceId: string;
  title: string;
  summary?: string;
  severity: IncidentSeverity;
  owner?: string;
}

export interface UpdateIncidentInput {
  status?: IncidentStatus;
  summary?: string;
  owner?: string;
}

export interface OpsMetrics {
  overallUptimePct: number;
  avgLatencyMs: number;
  activeIncidents: number;
  healthyServices: number;
  degradedServices: number;
  outageServices: number;
  totalServices: number;
}

export interface OpsSnapshot {
  generatedAt: string;
  mode: 'live' | 'demo';
  metrics: OpsMetrics;
  services: Service[];
  incidents: Incident[];
}

export interface ProbeResult {
  status: ServiceStatus;
  latencyMs: number;
  statusCode?: number;
  error?: string;
  checkedAt: string;
}

export type StreamEvent =
  | { type: 'snapshot'; payload: OpsSnapshot }
  | { type: 'update'; payload: { reason: string; snapshot: OpsSnapshot } }
  | { type: 'heartbeat'; payload: { timestamp: string } };
