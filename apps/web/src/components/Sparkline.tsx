import { useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { LatencySample, ServiceStatus } from '@shared/types';
import { copy, formatClock } from '../i18n';
import type { Lang } from '../i18n';

interface SparklineProps {
  serviceName: string;
  samples: LatencySample[];
  status: ServiceStatus;
  lang: Lang;
}

const COLOR_BY_STATUS: Record<ServiceStatus, string> = {
  operational: 'var(--ok)',
  degraded: 'var(--warn)',
  outage: 'var(--crit)',
};

export function Sparkline({ serviceName, samples, status, lang }: SparklineProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId().replace(/:/g, '');
  const stroke = COLOR_BY_STATUS[status];
  const width = 280;
  const height = 48;
  const padTop = 7;
  const padBottom = 6;

  const points = samples.length > 0 ? samples : [{ timestamp: new Date().toISOString(), latencyMs: 0, status }];
  const values = points.map((p) => p.latencyMs);
  const maxVal = Math.max(...values, 10);
  const minVal = Math.min(...values, 0);
  const span = Math.max(maxVal - minVal, 10);
  const avgVal = values.reduce((acc, v) => acc + v, 0) / values.length;

  const coords = points.map((sample, idx) => {
    const x = points.length === 1 ? width / 2 : (idx / (points.length - 1)) * width;
    const norm = (sample.latencyMs - minVal) / span;
    const y = height - padBottom - norm * (height - padTop - padBottom);
    return { x, y, sample };
  });

  const linePath = coords.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
  const areaPath =
    coords.length > 1
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${height} L${coords[0].x.toFixed(1)},${height} Z`
      : '';

  const avgY = height - padBottom - ((avgVal - minVal) / span) * (height - padTop - padBottom);
  const activePoint = hoverIdx !== null ? coords[hoverIdx] : coords[coords.length - 1];
  const activeColor = activePoint ? COLOR_BY_STATUS[activePoint.sample.status] : stroke;

  const handleKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (coords.length <= 1) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setHoverIdx((prev) => (prev === null ? coords.length - 1 : Math.max(0, prev - 1)));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setHoverIdx((prev) => (prev === null ? coords.length - 1 : Math.min(coords.length - 1, prev + 1)));
    } else if (e.key === 'Escape') {
      setHoverIdx(null);
    }
  };

  return (
    <div
      className="sparkline-wrap"
      onMouseLeave={() => setHoverIdx(null)}
    >
      <div className="sparkline-axis mono" aria-hidden="true">
        <span>{maxVal}ms</span>
        <span>{minVal}ms</span>
      </div>
      <svg
        className="sparkline-svg"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        tabIndex={0}
        aria-label={`${copy[lang].sparkAria} ${serviceName}. Latest ${activePoint?.sample.latencyMs ?? 0}ms`}
        onKeyDown={handleKeyDown}
        onBlur={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0 || coords.length <= 1) return;
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          setHoverIdx(Math.round(ratio * (coords.length - 1)));
        }}
      >
        <defs>
          <linearGradient id={`sg-${gradId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.26" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line
          x1="0"
          x2={width}
          y1={avgY.toFixed(1)}
          y2={avgY.toFixed(1)}
          stroke="var(--border-strong)"
          strokeDasharray="3 3"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        {hoverIdx !== null && activePoint && (
          <line
            x1={activePoint.x.toFixed(1)}
            x2={activePoint.x.toFixed(1)}
            y1="0"
            y2={height}
            stroke="var(--border-focus)"
            strokeOpacity="0.55"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {areaPath && <path className="sparkline-area" d={areaPath} fill={`url(#sg-${gradId})`} />}
        <path
          className="sparkline-line"
          d={linePath}
          fill="none"
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        {coords.map((pt, idx) =>
          pt.sample.status !== 'operational' ? (
            <circle
              key={`${pt.sample.timestamp}-${idx}`}
              cx={pt.x}
              cy={pt.y}
              r="2"
              fill={COLOR_BY_STATUS[pt.sample.status]}
              vectorEffect="non-scaling-stroke"
              opacity={hoverIdx === idx ? 1 : 0.72}
            />
          ) : null,
        )}
        {activePoint && (
          <circle
            cx={activePoint.x}
            cy={activePoint.y}
            r="3.2"
            fill={activeColor}
            stroke="var(--bg-canvas)"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <span className={`sparkline-tooltip mono ${hoverIdx !== null ? 'is-visible' : ''}`}>
        {activePoint ? (
          <>
            <strong>{activePoint.sample.latencyMs}ms</strong>
            {activePoint.sample.statusCode ? ` · ${activePoint.sample.statusCode}` : ''}
            {` · ${formatClock(activePoint.sample.timestamp, lang)}`}
          </>
        ) : null}
      </span>
    </div>
  );
}
