import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { CreateServiceInput, Incident, Service, ServiceStatus } from '@shared/types';
import { copy, formatRelativeTime } from '../i18n';
import type { Lang } from '../i18n';
import { SegmentedControl } from './SegmentedControl';
import { Sparkline } from './Sparkline';

interface ServiceGridProps {
  services: Service[];
  incidents: Incident[];
  lang: Lang;
  probingId: string | null;
  onProbe: (service: Service) => Promise<void>;
  onAdd: (input: CreateServiceInput) => Promise<void>;
  onDelete: (service: Service) => Promise<void>;
  onJumpIncident: (incidentId: string) => void;
}

type FilterValue = 'all' | ServiceStatus;

export function ServiceGrid({
  services,
  incidents,
  lang,
  probingId,
  onProbe,
  onAdd,
  onDelete,
  onJumpIncident,
}: ServiceGridProps) {
  const t = copy[lang];
  const [filter, setFilter] = useState<FilterValue>('all');
  const [query, setQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [modalMounted, setModalMounted] = useState(false);
  const [modalClosing, setModalClosing] = useState(false);

  const [name, setName] = useState('');
  const [region, setRegion] = useState('eu-central-1');
  const [endpoint, setEndpoint] = useState('');
  const [probeUrl, setProbeUrl] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const openModal = () => {
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    setModalClosing(false);
    setModalMounted(true);
  };

  const closeModal = useCallback(() => {
    setModalClosing(true);
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      setModalMounted(false);
      setModalClosing(false);
      setFormError(null);
    }, 170);
  }, []);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!modalMounted) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalMounted, closeModal]);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteId]);

  const counts = {
    all: services.length,
    operational: services.filter((s) => s.status === 'operational').length,
    degraded: services.filter((s) => s.status === 'degraded').length,
    outage: services.filter((s) => s.status === 'outage').length,
  };

  const normalizedQuery = query.trim().toLowerCase();
  const visible = services.filter((svc) => {
    if (filter !== 'all' && svc.status !== filter) return false;
    if (!normalizedQuery) return true;
    return (
      svc.name.toLowerCase().includes(normalizedQuery) ||
      svc.region.toLowerCase().includes(normalizedQuery) ||
      svc.endpoint.toLowerCase().includes(normalizedQuery)
    );
  });

  const activeIncidentByService = new Map<string, Incident>();
  for (const inc of incidents) {
    if (inc.status === 'resolved') continue;
    const existing = activeIncidentByService.get(inc.serviceId);
    if (!existing || (existing.status !== 'open' && inc.status === 'open')) {
      activeIncidentByService.set(inc.serviceId, inc);
    }
  }

  const statusLabel = (status: ServiceStatus) =>
    status === 'operational' ? t.statusOperational : status === 'degraded' ? t.statusDegraded : t.statusOutage;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (name.trim().length < 2 || endpoint.trim().length < 3) {
      setFormError(t.errGeneric);
      return;
    }
    setSubmitting(true);
    try {
      await onAdd({
        name: name.trim(),
        region: region.trim() || 'eu-central-1',
        endpoint: endpoint.trim(),
        probeUrl: probeUrl.trim() || undefined,
        description: description.trim() || undefined,
      });
      setName('');
      setRegion('eu-central-1');
      setEndpoint('');
      setProbeUrl('');
      setDescription('');
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.errGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  const filters: Array<{ id: FilterValue; label: string; count: number }> = [
    { id: 'all', label: t.filterAll, count: counts.all },
    { id: 'operational', label: t.statusOperational, count: counts.operational },
    { id: 'degraded', label: t.statusDegraded, count: counts.degraded },
    { id: 'outage', label: t.statusOutage, count: counts.outage },
  ];

  const hasFilters = filter !== 'all' || normalizedQuery.length > 0;

  return (
    <section className="section" aria-labelledby="services-heading">
      <div className="section-header">
        <div>
          <h2 id="services-heading" className="section-title">
            {t.servicesTitle}
          </h2>
          <p className="section-sub">{t.servicesSub}</p>
        </div>

        <div className="toolbar">
          <SegmentedControl
            options={filters}
            value={filter}
            onChange={setFilter}
            ariaLabel="Service status filter"
          />
          <input
            type="search"
            className="search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            aria-label={t.searchPlaceholder}
          />
          <button type="button" className="btn-primary" onClick={openModal}>
            <span aria-hidden="true">+</span>
            <span>{t.addService}</span>
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="empty-state">
          <p>{t.noServicesMatch}</p>
          {hasFilters && (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setFilter('all');
                setQuery('');
              }}
            >
              {t.clearFilters}
            </button>
          )}
        </div>
      ) : (
        <div className="service-grid">
          {visible.map((svc, idx) => {
            const isProbing = probingId === svc.id;
            const isConfirming = confirmDeleteId === svc.id;
            const linkedInc = activeIncidentByService.get(svc.id);
            return (
              <article
                key={svc.id}
                className={`service-card is-${svc.status}`}
                style={{ animationDelay: `${Math.min(idx, 7) * 32}ms` }}
              >
                <div className="service-top">
                  <div style={{ minWidth: 0 }}>
                    <h3 className="service-name">{svc.name}</h3>
                    <div className="service-meta">
                      <span className="region-chip">{svc.region}</span>
                      {linkedInc && (
                        <button
                          type="button"
                          className={`linked-inc-chip is-${linkedInc.status}`}
                          onClick={() => onJumpIncident(linkedInc.id)}
                          title={linkedInc.title}
                        >
                          {linkedInc.id}
                        </button>
                      )}
                    </div>
                  </div>
                  <span className={`status-badge is-${svc.status}`}>
                    <span
                      className={`status-glyph is-${svc.status} ${svc.status !== 'operational' ? 'is-pulse' : ''}`}
                      aria-hidden="true"
                    />
                    {statusLabel(svc.status)}
                  </span>
                </div>

                <div className="service-endpoint" title={svc.endpoint}>
                  {svc.endpoint}
                </div>

                <div className="service-stats">
                  <div className="stat-item">
                    <span className="stat-label">{t.latency}</span>
                    <span className="stat-val tabular">{svc.latencyMs}ms</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-label">{t.p95}</span>
                    <span className="stat-val tabular">{svc.p95Ms}ms</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-label">{t.uptime}</span>
                    <span className="stat-val tabular">{svc.uptimePct.toFixed(2)}%</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-label">{t.errRate}</span>
                    <span className="stat-val tabular" style={{ color: svc.errorRatePct > 1 ? 'var(--warn)' : undefined }}>
                      {svc.errorRatePct.toFixed(1)}%
                    </span>
                  </div>
                </div>

                <Sparkline serviceName={svc.name} samples={svc.samples} status={svc.status} lang={lang} />

                <div className="service-footer">
                  <span className="service-checked mono">
                    {t.checkedAgo} {formatRelativeTime(svc.lastCheckedAt, lang)}
                  </span>
                  <div className="service-actions">
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={isProbing}
                      onClick={() => void onProbe(svc)}
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 16 16"
                        fill="none"
                        className={isProbing ? 'spin' : undefined}
                        aria-hidden="true"
                      >
                        <path
                          d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span>{isProbing ? t.probing : t.probe}</span>
                    </button>
                    <button
                      type="button"
                      className={`btn-ghost ${isConfirming ? 'is-confirm-danger' : 'is-danger'}`}
                      aria-label={`${t.remove} ${svc.name}`}
                      onClick={() => {
                        if (isConfirming) {
                          setConfirmDeleteId(null);
                          void onDelete(svc);
                        } else {
                          setConfirmDeleteId(svc.id);
                        }
                      }}
                    >
                      {isConfirming ? t.confirmRemove : '×'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {modalMounted && (
        <div
          className={`modal-backdrop ${modalClosing ? 'is-closing' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-service-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div className={`modal-panel ${modalClosing ? 'is-closing' : ''}`}>
            <div className="modal-head">
              <h3 id="add-service-title" className="modal-title">
                {t.addService}
              </h3>
              <button type="button" className="btn-ghost" onClick={closeModal}>
                {t.modalClose}
              </button>
            </div>
            <form className="form-stack" onSubmit={(e) => void handleSubmit(e)}>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="svc-name">{t.serviceName}</label>
                  <input
                    id="svc-name"
                    className="input"
                    required
                    autoFocus
                    minLength={2}
                    maxLength={64}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Notifications API"
                  />
                </div>
                <div className="field">
                  <label htmlFor="svc-region">{t.serviceRegion}</label>
                  <input
                    id="svc-region"
                    className="input mono"
                    maxLength={40}
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="svc-endpoint">{t.serviceEndpoint}</label>
                <input
                  id="svc-endpoint"
                  className="input mono"
                  required
                  minLength={3}
                  maxLength={200}
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  placeholder="https://notify.internal.nexus/health"
                />
              </div>
              <div className="field">
                <label htmlFor="svc-probe">{t.serviceProbeUrl}</label>
                <input
                  id="svc-probe"
                  className="input mono"
                  value={probeUrl}
                  onChange={(e) => setProbeUrl(e.target.value)}
                  placeholder="https://example.com/health"
                />
              </div>
              <div className="field">
                <label htmlFor="svc-desc">{t.serviceDesc}</label>
                <textarea
                  id="svc-desc"
                  className="textarea"
                  maxLength={240}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              {formError && <div className="form-error">{formError}</div>}
              <div className="modal-actions">
                <button type="button" className="btn-ghost" onClick={closeModal}>
                  {t.cancel}
                </button>
                <button type="submit" className="btn-primary" disabled={submitting}>
                  {t.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
