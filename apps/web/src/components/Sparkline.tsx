import { useState } from 'react';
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
  operational: '#3fb950',
  degraded: '#d29922',
  outage: '#f85149',
};

export function Sparkline({ serviceName, samples, status, lang }: SparklineProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const stroke = COLOR_BY_STATUS[status];
  const width = 280;
  const height = 40;
  const padY = 4;

  const points = samples.length > 0 ? samples : [{ timestamp: new Date().toISOString(), latencyMs: 0, status }];
  const values = points.map((p) => p.latencyMs);
  const maxVal = Math.max(...values, 10);
  const minVal = Math.min(...values, 0);
  const span = Math.max(maxVal - minVal, 10);
  const avgVal = values.reduce((acc, v) => acc + v, 0) / values.length;

  const coords = points.map((sample, idx) => {
    const x = points.length === 1 ? width / 2 : (idx / (points.length - 1)) * width;
    const norm = (sample.latencyMs - minVal) / span;
    const y = height - padY - norm * (height - padY * 2);
    return { x, y, sample };
  });

  const linePath = coords.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
  const areaPath =
    coords.length > 1
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${height} L${coords[0].x.toFixed(1)},${height} Z`
      : '';

  const avgY = height - padY - ((avgVal - minVal) / span) * (height - padY * 2);
  const activePoint = hoverIdx !== null ? coords[hoverIdx] : coords[coords.length - 1];
  const gradId = `sp-${serviceName.toLowerCase().replace(/[^a-z0-9]/g, '')}-${status}`;

  return (
    <div
      className="sparkline-wrap"
      onMouseLeave={() => setHoverIdx(null)}
    >
      <svg
        className="sparkline-svg"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${copy[lang].sparkAria} ${serviceName}`}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0 || coords.length <= 1) return;
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          setHoverIdx(Math.round(ratio * (coords.length - 1)));
        }}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line
          x1="0"
          x2={width}
          y1={avgY.toFixed(1)}
          y2={avgY.toFixed(1)}
          stroke="#2b3b52"
          strokeDasharray="3 3"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
        <path
          d={linePath}
          fill="none"
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        {activePoint && (
          <circle
            cx={activePoint.x}
            cy={activePoint.y}
            r="3"
            fill={stroke}
            stroke="#090d13"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      {hoverIdx !== null && activePoint && (
        <span className="sparkline-tooltip">
          {activePoint.sample.latencyMs}ms · {formatClock(activePoint.sample.timestamp, lang)}
        </span>
      )}
    </div>
  );
}
