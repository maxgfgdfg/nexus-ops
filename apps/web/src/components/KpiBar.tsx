import type { CSSProperties } from 'react';
import type { Incident, OpsMetrics, Service } from '@shared/types';
import { copy } from '../i18n';
import type { Lang } from '../i18n';

interface KpiBarProps {
  metrics: OpsMetrics;
  services: Service[];
  incidents: Incident[];
  lang: Lang;
}

export function KpiBar({ metrics, services, incidents, lang }: KpiBarProps) {
  const t = copy[lang];
  const openCount = incidents.filter((i) => i.status === 'open').length;
  const ackCount = incidents.filter((i) => i.status === 'acknowledged').length;
  const fleetP95 =
    services.length === 0 ? 0 : Math.round(services.reduce((sum, s) => sum + s.p95Ms, 0) / services.length);

  const total = Math.max(metrics.totalServices, 1);
  const okPct = (metrics.healthyServices / total) * 100;
  const degPct = (metrics.degradedServices / total) * 100;
  const outPct = (metrics.outageServices / total) * 100;

  const uptimeAccent = metrics.overallUptimePct >= 99.5 ? '#3fb950' : metrics.overallUptimePct >= 97 ? '#d29922' : '#f85149';
  const incAccent = openCount > 0 ? '#f85149' : ackCount > 0 ? '#d29922' : '#3fb950';
  const latAccent = metrics.avgLatencyMs > 220 ? '#d29922' : '#58a6ff';
  const fleetAccent = metrics.outageServices > 0 ? '#f85149' : metrics.degradedServices > 0 ? '#d29922' : '#3fb950';

  return (
    <section className="kpi-grid" aria-label="Operational summary">
      <div className="kpi-card" style={{ '--kpi-accent': uptimeAccent } as CSSProperties}>
        <span className="kpi-label">{t.kpiUptime}</span>
        <span className="kpi-value tabular">{metrics.overallUptimePct.toFixed(2)}%</span>
        <span className="kpi-foot">{t.kpiUptimeSub}</span>
      </div>

      <div className="kpi-card" style={{ '--kpi-accent': incAccent } as CSSProperties}>
        <span className="kpi-label">{t.kpiIncidents}</span>
        <span className="kpi-value tabular">{metrics.activeIncidents}</span>
        <span className="kpi-foot">
          {metrics.activeIncidents === 0
            ? t.kpiIncidentsClear
            : `${openCount} ${t.kpiIncidentsOpen} · ${ackCount} ${t.kpiIncidentsAck}`}
        </span>
      </div>

      <div className="kpi-card" style={{ '--kpi-accent': latAccent } as CSSProperties}>
        <span className="kpi-label">{t.kpiLatency}</span>
        <span className="kpi-value tabular">
          {metrics.avgLatencyMs}
          <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-secondary)', marginLeft: 4 }}>ms</span>
        </span>
        <span className="kpi-foot mono">
          {t.kpiLatencySub} · p95 {fleetP95}ms
        </span>
      </div>

      <div className="kpi-card" style={{ '--kpi-accent': fleetAccent } as CSSProperties}>
        <span className="kpi-label">
          <span>{t.kpiFleet}</span>
          {(metrics.degradedServices > 0 || metrics.outageServices > 0) && (
            <span className="mono" style={{ fontSize: 11, color: metrics.outageServices > 0 ? 'var(--crit)' : 'var(--warn)' }}>
              {metrics.degradedServices > 0 ? `${metrics.degradedServices} ${t.kpiDegraded}` : ''}
              {metrics.degradedServices > 0 && metrics.outageServices > 0 ? ' · ' : ''}
              {metrics.outageServices > 0 ? `${metrics.outageServices} ${t.kpiOutage}` : ''}
            </span>
          )}
        </span>
        <span className="kpi-value tabular">
          {metrics.healthyServices}
          <span style={{ fontSize: 18, fontWeight: 500, color: 'var(--text-muted)' }}> / {metrics.totalServices}</span>
        </span>
        <div className="fleet-bar" aria-hidden="true">
          {okPct > 0 && <span style={{ width: `${okPct}%`, background: 'var(--ok)' }} />}
          {degPct > 0 && <span style={{ width: `${degPct}%`, background: 'var(--warn)' }} />}
          {outPct > 0 && <span style={{ width: `${outPct}%`, background: 'var(--crit)' }} />}
        </div>
      </div>
    </section>
  );
}
