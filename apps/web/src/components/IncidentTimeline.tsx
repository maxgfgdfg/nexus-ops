import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  CreateIncidentInput,
  Incident,
  IncidentSeverity,
  IncidentStatus,
  Service,
  UpdateIncidentInput,
} from '@shared/types';
import { copy, formatClock, formatRelativeTime } from '../i18n';
import type { Lang } from '../i18n';
import { SegmentedControl } from './SegmentedControl';

interface IncidentTimelineProps {
  incidents: Incident[];
  services: Service[];
  lang: Lang;
  highlightedId: string | null;
  onCreate: (input: CreateIncidentInput) => Promise<void>;
  onUpdate: (incident: Incident, patch: UpdateIncidentInput) => Promise<void>;
}

type IncFilter = 'all' | IncidentStatus;

export function IncidentTimeline({
  incidents,
  services,
  lang,
  highlightedId,
  onCreate,
  onUpdate,
}: IncidentTimelineProps) {
  const t = copy[lang];
  const [filter, setFilter] = useState<IncFilter>('all');
  const [modalMounted, setModalMounted] = useState(false);
  const [modalClosing, setModalClosing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [serviceId, setServiceId] = useState(services[0]?.id ?? '');
  const [severity, setSeverity] = useState<IncidentSeverity>('sev2');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [owner, setOwner] = useState('oncall');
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
    if (highlightedId && filter !== 'all') {
      const target = incidents.find((i) => i.id === highlightedId);
      if (target && target.status !== filter) {
        setFilter('all');
      }
    }
  }, [highlightedId, filter, incidents]);

  useEffect(() => {
    if (!services.some((s) => s.id === serviceId)) {
      setServiceId(services[0]?.id ?? '');
    }
  }, [services, serviceId]);

  useEffect(() => {
    if (!modalMounted) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalMounted, closeModal]);

  const counts = {
    all: incidents.length,
    open: incidents.filter((i) => i.status === 'open').length,
    acknowledged: incidents.filter((i) => i.status === 'acknowledged').length,
    resolved: incidents.filter((i) => i.status === 'resolved').length,
  };

  const visible = incidents.filter((inc) => filter === 'all' || inc.status === filter);

  const statusText = (status: IncidentStatus) =>
    status === 'open' ? t.incOpen : status === 'acknowledged' ? t.incAcknowledged : t.incResolved;

  const handleAction = async (inc: Incident, patch: UpdateIncidentInput) => {
    setBusyId(inc.id);
    try {
      await onUpdate(inc, patch);
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!serviceId || title.trim().length < 3) {
      setFormError(t.errGeneric);
      return;
    }
    setSubmitting(true);
    try {
      await onCreate({
        serviceId,
        severity,
        title: title.trim(),
        summary: summary.trim() || undefined,
        owner: owner.trim() || 'oncall',
      });
      setTitle('');
      setSummary('');
      setOwner('oncall');
      setSeverity('sev2');
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.errGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  const filters: Array<{ id: IncFilter; label: string; count: number }> = [
    { id: 'all', label: t.filterAll, count: counts.all },
    { id: 'open', label: t.incOpen, count: counts.open },
    { id: 'acknowledged', label: t.incAcknowledged, count: counts.acknowledged },
    { id: 'resolved', label: t.incResolved, count: counts.resolved },
  ];

  return (
    <section className="section" aria-labelledby="incidents-heading">
      <div className="section-header">
        <div>
          <h2 id="incidents-heading" className="section-title">
            {t.incidentsTitle}
          </h2>
          <p className="section-sub">{t.incidentsSub}</p>
        </div>

        <div className="toolbar">
          <SegmentedControl
            options={filters}
            value={filter}
            onChange={setFilter}
            ariaLabel="Incident status filter"
          />
          <button
            type="button"
            className="btn-primary"
            disabled={services.length === 0}
            onClick={openModal}
          >
            <span aria-hidden="true">+</span>
            <span>{t.reportIncident}</span>
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="empty-state">
          <p>{t.noIncidentsMatch}</p>
          {filter !== 'all' && (
            <button type="button" className="btn-ghost" onClick={() => setFilter('all')}>
              {t.clearFilters}
            </button>
          )}
        </div>
      ) : (
        <div className="timeline">
          {visible.map((inc, idx) => {
            const isBusy = busyId === inc.id;
            const isHighlighted = highlightedId === inc.id;
            return (
              <article
                id={`incident-${inc.id}`}
                key={inc.id}
                className={`incident-item ${isHighlighted ? 'is-highlighted' : ''}`}
                style={{ animationDelay: `${Math.min(idx, 6) * 32}ms` }}
              >
                <span
                  className={`incident-node ${inc.status === 'resolved' ? 'is-resolved' : `is-${inc.severity}`}`}
                  aria-hidden="true"
                />
                <div className="incident-head">
                  <div className="incident-badges">
                    <span className="region-chip">{inc.id}</span>
                    <span className={`sev-badge is-${inc.severity}`}>{inc.severity.toUpperCase()}</span>
                    <span className="region-chip">{inc.serviceName}</span>
                    <span className={`inc-status is-${inc.status}`}>{statusText(inc.status)}</span>
                  </div>
                  <span className="mono incident-owner">
                    {t.owner}: {inc.owner}
                  </span>
                </div>

                <h3 className="incident-title">{inc.title}</h3>
                <p className="incident-summary">{inc.summary}</p>

                <div className="incident-foot">
                  <div className="incident-timestamps mono">
                    <span>
                      {t.created}: {formatRelativeTime(inc.createdAt, lang)} ({formatClock(inc.createdAt, lang)})
                    </span>
                    {inc.acknowledgedAt && (
                      <span>
                        {t.ackedAt}: {formatClock(inc.acknowledgedAt, lang)}
                      </span>
                    )}
                    {inc.resolvedAt && (
                      <span>
                        {t.resolvedAt}: {formatClock(inc.resolvedAt, lang)}
                      </span>
                    )}
                  </div>

                  <div className="incident-actions">
                    {inc.status === 'open' && (
                      <button
                        type="button"
                        className="btn-ghost is-warn"
                        disabled={isBusy}
                        onClick={() => void handleAction(inc, { status: 'acknowledged' })}
                      >
                        {t.acknowledge}
                      </button>
                    )}
                    {inc.status !== 'resolved' ? (
                      <button
                        type="button"
                        className="btn-ghost is-ok"
                        disabled={isBusy}
                        onClick={() => void handleAction(inc, { status: 'resolved' })}
                      >
                        {t.resolve}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={isBusy}
                        onClick={() => void handleAction(inc, { status: 'open' })}
                      >
                        {t.reopen}
                      </button>
                    )}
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
          aria-labelledby="create-inc-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div className={`modal-panel ${modalClosing ? 'is-closing' : ''}`}>
            <div className="modal-head">
              <h3 id="create-inc-title" className="modal-title">
                {t.reportIncident}
              </h3>
              <button type="button" className="btn-ghost" onClick={closeModal}>
                {t.modalClose}
              </button>
            </div>
            <form className="form-stack" onSubmit={(e) => void handleSubmit(e)}>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="inc-service">{t.incidentService}</label>
                  <select
                    id="inc-service"
                    className="select"
                    value={serviceId}
                    onChange={(e) => setServiceId(e.target.value)}
                  >
                    {services.map((svc) => (
                      <option key={svc.id} value={svc.id}>
                        {svc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="inc-severity">{t.incidentSeverity}</label>
                  <select
                    id="inc-severity"
                    className="select mono"
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}
                  >
                    <option value="sev1">SEV-1</option>
                    <option value="sev2">SEV-2</option>
                    <option value="sev3">SEV-3</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label htmlFor="inc-title">{t.incidentTitle}</label>
                <input
                  id="inc-title"
                  className="input"
                  required
                  autoFocus
                  minLength={3}
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Elevated 5xx error rate in eu-central-1"
                />
              </div>
              <div className="field">
                <label htmlFor="inc-summary">{t.incidentSummary}</label>
                <textarea
                  id="inc-summary"
                  className="textarea"
                  maxLength={500}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Observed after config push. Rolling back canary pods."
                />
              </div>
              <div className="field">
                <label htmlFor="inc-owner">{t.incidentOwner}</label>
                <input
                  id="inc-owner"
                  className="input mono"
                  maxLength={48}
                  value={owner}
                  onChange={(e) => setOwner(e.target.value)}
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
