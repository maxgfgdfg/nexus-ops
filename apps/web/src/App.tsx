import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CreateIncidentInput,
  CreateServiceInput,
  OpsSnapshot,
  Service,
  UpdateIncidentInput,
} from '@shared/types';
import {
  API_BASE,
  createIncident,
  createService,
  deleteService,
  fetchSnapshot,
  openOpsStream,
  probeService,
  updateIncident,
} from './api';
import { IncidentTimeline } from './components/IncidentTimeline';
import { KpiBar } from './components/KpiBar';
import { ServiceGrid } from './components/ServiceGrid';
import {
  createDemoSnapshot,
  demoAddService,
  demoCreateIncident,
  demoDeleteService,
  demoProbeService,
  demoUpdateIncident,
  tickDemoSnapshot,
} from './demo';
import { copy, formatClock } from './i18n';
import type { Lang } from './i18n';

type ConnectionMode = 'connecting' | 'live' | 'demo';

interface Toast {
  id: number;
  message: string;
  tone: 'ok' | 'warn' | 'error';
}

const LANG_STORAGE_KEY = 'nexus-ops-lang';

function loadInitialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    return saved === 'ru' ? 'ru' : 'en';
  } catch {
    return 'en';
  }
}

export default function App() {
  const [lang, setLang] = useState<Lang>(loadInitialLang);
  const [connection, setConnection] = useState<ConnectionMode>('connecting');
  const [snapshot, setSnapshot] = useState<OpsSnapshot>(() => createDemoSnapshot());
  const [paused, setPaused] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [, setClockTick] = useState(0);

  const streamRef = useRef<EventSource | null>(null);
  const toastSeqRef = useRef(1);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const t = copy[lang];

  const pushToast = useCallback((message: string, tone: Toast['tone'] = 'ok') => {
    const id = toastSeqRef.current++;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3200);
  }, []);

  const changeLang = (next: Lang) => {
    setLang(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // ignore storage errors in private browsing
    }
  };

  const connectLive = useCallback(
    async (announce: boolean) => {
      streamRef.current?.close();
      streamRef.current = null;
      setConnection('connecting');

      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 2200);

      try {
        const initial = await fetchSnapshot(controller.signal);
        window.clearTimeout(timeout);
        setSnapshot(initial);
        setConnection('live');

        const source = openOpsStream({
          onSnapshot: (next) => {
            if (!pausedRef.current) setSnapshot(next);
          },
          onUpdate: (next) => {
            if (!pausedRef.current) setSnapshot(next);
          },
          onOpen: () => {
            setConnection('live');
          },
          onError: () => {
            source.close();
            if (streamRef.current === source) {
              streamRef.current = null;
            }
            setConnection('demo');
            setSnapshot((prev) => ({ ...prev, mode: 'demo' }));
          },
        });
        streamRef.current = source;

        if (announce) {
          pushToast(copy[lang].toastConnected, 'ok');
        }
      } catch {
        window.clearTimeout(timeout);
        setConnection('demo');
        setSnapshot((prev) => ({ ...prev, mode: 'demo' }));
        if (announce) {
          pushToast(copy[lang].toastDemoFallback, 'warn');
        }
      }
    },
    [lang, pushToast],
  );

  useEffect(() => {
    void connectLive(false);
    return () => {
      streamRef.current?.close();
      streamRef.current = null;
    };
    // Initial connection only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (connection !== 'demo' || paused) return;
    const timer = window.setInterval(() => {
      setSnapshot((prev) => tickDemoSnapshot(prev));
    }, 3500);
    return () => window.clearInterval(timer);
  }, [connection, paused]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((v) => v + 1), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const handleProbe = async (service: Service) => {
    setProbingId(service.id);
    try {
      if (connection === 'live') {
        const res = await probeService(service.id);
        pushToast(`${t.toastProbed} ${service.name}: ${res.probe.latencyMs}ms`, res.probe.status === 'operational' ? 'ok' : 'warn');
      } else {
        await new Promise((r) => setTimeout(r, 220));
        setSnapshot((prev) => {
          const { snapshot: next, probe } = demoProbeService(prev, service.id);
          pushToast(`${t.toastProbed} ${service.name}: ${probe.latencyMs}ms`, probe.status === 'operational' ? 'ok' : 'warn');
          return next;
        });
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t.errGeneric, 'error');
    } finally {
      setProbingId(null);
    }
  };

  const handleAddService = async (input: CreateServiceInput) => {
    if (connection === 'live') {
      const created = await createService(input);
      pushToast(`${t.toastServiceAdded}: ${created.name}`, 'ok');
    } else {
      setSnapshot((prev) => demoAddService(prev, input));
      pushToast(`${t.toastServiceAdded}: ${input.name}`, 'ok');
    }
  };

  const handleDeleteService = async (service: Service) => {
    try {
      if (connection === 'live') {
        await deleteService(service.id);
      } else {
        setSnapshot((prev) => demoDeleteService(prev, service.id));
      }
      pushToast(`${t.toastServiceRemoved}: ${service.name}`, 'warn');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t.errGeneric, 'error');
    }
  };

  const handleCreateIncident = async (input: CreateIncidentInput) => {
    if (connection === 'live') {
      const inc = await createIncident(input);
      pushToast(`${t.toastIncidentCreated}: ${inc.id}`, 'warn');
    } else {
      setSnapshot((prev) => demoCreateIncident(prev, input));
      pushToast(`${t.toastIncidentCreated}: ${input.title}`, 'warn');
    }
  };

  const handleUpdateIncident = async (id: string, patch: UpdateIncidentInput) => {
    try {
      if (connection === 'live') {
        await updateIncident(id, patch);
      } else {
        setSnapshot((prev) => demoUpdateIncident(prev, id, patch));
      }
      pushToast(`${t.toastIncidentUpdated}: ${id}`, 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t.errGeneric, 'error');
    }
  };

  const badgeClass =
    connection === 'live' ? 'is-live' : connection === 'demo' ? 'is-demo' : 'is-connecting';
  const badgeText =
    connection === 'live' ? t.liveBadge : connection === 'demo' ? t.demoBadge : t.connectingBadge;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M3 13h4l2.5-6.5L13 17l2.5-4H21"
                stroke="#58a6ff"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="19.5" cy="6.5" r="2" fill="#3fb950" />
            </svg>
          </div>
          <div>
            <h1 className="brand-title">Nexus Ops</h1>
            <p className="brand-sub">{t.brandSub}</p>
          </div>
        </div>

        <div className="topbar-controls">
          <button
            type="button"
            className={`mode-pill mono ${badgeClass}`}
            onClick={() => void connectLive(true)}
            title={t.retryConnection}
          >
            <span className={`status-dot ${connection !== 'connecting' && !paused ? 'is-pulse' : ''}`} />
            <span>{badgeText}</span>
          </button>

          <button
            type="button"
            className="ctrl-btn"
            onClick={() => setPaused((p) => !p)}
          >
            <span>{paused ? t.resumeStream : t.pauseStream}</span>
          </button>

          <div className="lang-toggle" role="group" aria-label="Language switcher">
            <button
              type="button"
              className={lang === 'en' ? 'is-active' : ''}
              onClick={() => changeLang('en')}
            >
              EN
            </button>
            <button
              type="button"
              className={lang === 'ru' ? 'is-active' : ''}
              onClick={() => changeLang('ru')}
            >
              RU
            </button>
          </div>
        </div>
      </header>

      {connection === 'demo' && (
        <div className="demo-banner" role="status">
          <div className="demo-banner-text">
            <span>
              {t.demoBannerPrefix} <code>{API_BASE}</code>. {t.demoBannerSuffix}
            </span>
          </div>
          <button type="button" className="btn-ghost" onClick={() => void connectLive(true)}>
            {t.retryConnection}
          </button>
        </div>
      )}

      <main>
        <KpiBar
          metrics={snapshot.metrics}
          services={snapshot.services}
          incidents={snapshot.incidents}
          lang={lang}
        />

        <ServiceGrid
          services={snapshot.services}
          lang={lang}
          probingId={probingId}
          onProbe={handleProbe}
          onAdd={handleAddService}
          onDelete={handleDeleteService}
        />

        <IncidentTimeline
          incidents={snapshot.incidents}
          services={snapshot.services}
          lang={lang}
          onCreate={handleCreateIncident}
          onUpdate={handleUpdateIncident}
        />
      </main>

      <footer className="footer">
        <span className="mono">
          {t.footerUpdated}: {formatClock(snapshot.generatedAt, lang)}
        </span>
        <a href="https://github.com/maxgfgdfg/nexus-ops" target="_blank" rel="noreferrer">
          {t.footerSource}
        </a>
      </footer>

      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast is-${toast.tone}`}>
            {toast.message}
          </div>
        ))}
      </div>
    </div>
  );
}
