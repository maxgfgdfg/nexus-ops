import type { Incident, Service } from '@shared/types';
import { copy } from '../i18n';
import type { Lang } from '../i18n';

interface ExceptionStripProps {
  services: Service[];
  incidents: Incident[];
  lang: Lang;
  probingId: string | null;
  onProbe: (service: Service) => Promise<void>;
  onJumpIncident: (incidentId: string) => void;
  onAckIncident: (incidentId: string) => Promise<void>;
}

export function ExceptionStrip({
  services,
  incidents,
  lang,
  probingId,
  onProbe,
  onJumpIncident,
  onAckIncident,
}: ExceptionStripProps) {
  const t = copy[lang];
  const openSevOrder = { sev1: 0, sev2: 1, sev3: 2 };
  const primaryIncident = [...incidents]
    .filter((i) => i.status === 'open')
    .sort((a, b) => openSevOrder[a.severity] - openSevOrder[b.severity])[0];

  const criticalService =
    services.find((s) => s.status === 'outage') ??
    services.find((s) => s.status === 'degraded');

  if (!primaryIncident && !criticalService) {
    return (
      <div className="calm-strip" role="status">
        <span className="status-glyph is-operational" aria-hidden="true" />
        <span>{t.fleetNominal}</span>
      </div>
    );
  }

  const isCritical = criticalService?.status === 'outage' || primaryIncident?.severity === 'sev1';
  const linkedService = primaryIncident
    ? services.find((s) => s.id === primaryIncident.serviceId) ?? criticalService
    : criticalService;

  return (
    <section
      className={`exception-strip ${isCritical ? 'is-crit' : 'is-warn'}`}
      aria-label={t.attentionLabel}
      role="status"
    >
      <div className="exception-main">
        <span
          className={`status-glyph ${isCritical ? 'is-outage' : 'is-degraded'} is-pulse`}
          aria-hidden="true"
        />
        <div className="exception-copy">
          <div className="exception-title-row">
            <span className={`sev-badge is-${isCritical ? 'sev1' : primaryIncident?.severity ?? 'sev2'}`}>
              {primaryIncident ? primaryIncident.severity.toUpperCase() : criticalService?.status === 'outage' ? t.statusOutage.toUpperCase() : t.statusDegraded.toUpperCase()}
            </span>
            <strong className="exception-headline">
              {primaryIncident
                ? primaryIncident.title
                : `${criticalService?.name} (${criticalService?.latencyMs}ms)`}
            </strong>
          </div>
          <p className="exception-meta mono">
            {primaryIncident ? (
              <>
                {primaryIncident.id} · {primaryIncident.serviceName}
                {linkedService ? ` · ${linkedService.latencyMs}ms (p95 ${linkedService.p95Ms}ms)` : ''}
              </>
            ) : (
              <>
                {criticalService?.region} · {criticalService?.endpoint}
              </>
            )}
          </p>
        </div>
      </div>

      <div className="exception-actions">
        {linkedService && (
          <button
            type="button"
            className="btn-ghost"
            disabled={probingId === linkedService.id}
            onClick={() => void onProbe(linkedService)}
          >
            {probingId === linkedService.id ? t.probing : t.probeNow}
          </button>
        )}
        {primaryIncident && (
          <>
            <button
              type="button"
              className="btn-ghost is-warn"
              onClick={() => void onAckIncident(primaryIncident.id)}
            >
              {t.acknowledge}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => onJumpIncident(primaryIncident.id)}
            >
              {t.inspect}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
