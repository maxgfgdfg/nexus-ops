import type { CSSProperties } from 'react';
import type { Incident, OpsMetrics, Service } from '@shared/types';
import { copy } from '../i18n';
import type { Lang } from '../i18n';
import { AnimatedNumber } from './AnimatedNumber';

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
  const okScale = metrics.healthyServices / total;
  const degScale = metrics.degradedServices / total;
  const outScale = metrics.outageServices / total;

  const uptimeAccent = metrics.overallUptimePct >= 99.5 ? 'var(--ok)' : metrics.overallUptimePct >= 97 ? 'var(--warn)' : 'var(--crit)';
  const incAccent = openCount > 0 ? 'var(--crit)' : ackCount > 0 ? 'var(--warn)' : 'var(--ok)';
  const latAccent = metrics.avgLatencyMs > 220 ? 'var(--warn)' : 'var(--accent)';
  const fleetAccent = metrics.outageServices > 0 ? 'var(--crit)' : metrics.degradedServices > 0 ? 'var(--warn)' : 'var(--ok)';

  return (
    <section className="kpi-rail" aria-label="Operational summary">
      <div className="kpi-cell" style={{ '--kpi-accent': uptimeAccent } as CSSProperties}>
        <span className="kpi-label">{t.kpiUptime}</span>
        <span className="kpi-value tabular">
          <AnimatedNumber value={metrics.overallUptimePct} decimals={2} />
          <span className="kpi-unit">%</span>
        </span>
        <span className="kpi-foot">{t.kpiUptimeSub}</span>
      </div>

      <div className="kpi-cell" style={{ '--kpi-accent': incAccent } as CSSProperties}>
        <span className="kpi-label">{t.kpiIncidents}</span>
        <span className="kpi-value tabular" style={{ color: openCount > 0 ? 'var(--crit)' : undefined }}>
          <AnimatedNumber value={metrics.activeIncidents} decimals={0} durationMs={220} />
        </span>
        <span className="kpi-foot">
          {metrics.activeIncidents === 0
            ? t.kpiIncidentsClear
            : `${openCount} ${t.kpiIncidentsOpen} · ${ackCount} ${t.kpiIncidentsAck}`}
        </span>
      </div>

      <div className="kpi-cell" style={{ '--kpi-accent': latAccent } as CSSProperties}>
        <span className="kpi-label">{t.kpiLatency}</span>
        <span className="kpi-value tabular">
          <AnimatedNumber value={metrics.avgLatencyMs} decimals={0} />
          <span className="kpi-unit">ms</span>
        </span>
        <span className="kpi-foot mono">
          {t.kpiLatencySub} · p95 <AnimatedNumber value={fleetP95} decimals={0} />ms
        </span>
      </div>

      <div className="kpi-cell" style={{ '--kpi-accent': fleetAccent } as CSSProperties}>
        <span className="kpi-label">
          <span>{t.kpiFleet}</span>
          {(metrics.degradedServices > 0 || metrics.outageServices > 0) && (
            <span
              className="mono kpi-flag"
              style={{ color: metrics.outageServices > 0 ? 'var(--crit)' : 'var(--warn)' }}
            >
              {metrics.degradedServices > 0 ? `${metrics.degradedServices} ${t.kpiDegraded}` : ''}
              {metrics.degradedServices > 0 && metrics.outageServices > 0 ? ' · ' : ''}
              {metrics.outageServices > 0 ? `${metrics.outageServices} ${t.kpiOutage}` : ''}
            </span>
          )}
        </span>
        <span className="kpi-value tabular">
          <AnimatedNumber value={metrics.healthyServices} decimals={0} durationMs={220} />
          <span className="kpi-denom"> / {metrics.totalServices}</span>
        </span>
        <div className="fleet-bar" aria-hidden="true">
          <span
            className="fleet-seg is-ok"
            style={{ transform: `scaleX(${okScale.toFixed(4)})` }}
          />
          <span
            className="fleet-seg is-warn"
            style={{
              transform: `translate3d(${(okScale * 100).toFixed(2)}%, 0, 0) scaleX(${degScale.toFixed(4)})`,
            }}
          />
          <span
            className="fleet-seg is-crit"
            style={{
              transform: `translate3d(${((okScale + degScale) * 100).toFixed(2)}%, 0, 0) scaleX(${outScale.toFixed(4)})`,
            }}
          />
        </div>
      </div>
    </section>
  );
}
