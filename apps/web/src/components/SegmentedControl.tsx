import { useCallback, useLayoutEffect, useRef, useState } from 'react';

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  count: number;
}

interface SegmentedControlProps<T extends string> {
  options: Array<SegmentOption<T>>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: SegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [indicator, setIndicator] = useState<{ x: number; scaleX: number; ready: boolean }>({
    x: 0,
    scaleX: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const container = containerRef.current;
    const activeBtn = btnRefs.current.get(value);
    if (!container || !activeBtn) return;
    const cRect = container.getBoundingClientRect();
    const bRect = activeBtn.getBoundingClientRect();
    if (cRect.width <= 0) return;
    setIndicator({
      x: bRect.left - cRect.left,
      scaleX: bRect.width / cRect.width,
      ready: true,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, options]);

  return (
    <div ref={containerRef} className="filter-group" role="tablist" aria-label={ariaLabel}>
      {options.map((item) => {
        const isActive = value === item.id;
        return (
          <button
            key={item.id}
            ref={(el) => {
              if (el) btnRefs.current.set(item.id, el);
              else btnRefs.current.delete(item.id);
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={`filter-pill ${isActive ? 'is-active' : ''}`}
            onClick={() => onChange(item.id)}
          >
            <span>{item.label}</span>
            <span className="filter-count">{item.count}</span>
          </button>
        );
      })}
      <span
        className={`filter-indicator ${indicator.ready ? 'is-ready' : ''}`}
        aria-hidden="true"
        style={{
          transform: `translate3d(${indicator.x.toFixed(1)}px, 0, 0) scaleX(${indicator.scaleX.toFixed(4)})`,
        }}
      />
    </div>
  );
}
