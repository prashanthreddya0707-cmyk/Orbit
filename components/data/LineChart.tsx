'use client';

import React from 'react';

/**
 * The usage/engagement chart.
 *
 * Values are percentages on a fixed 0-100 axis, matching the design source.
 * The chart animates in once at 700ms and then holds still — no hover
 * transitions on the line itself, per the motion rules.
 *
 * A visually-hidden table carries the same numbers, so the series are readable
 * without seeing the plot.
 */
export interface ChartSeries {
  name: string;
  data: number[];
  color: string;
  legend?: 'line' | 'dot';
}

export interface LineChartProps {
  series: ChartSeries[];
  labels: string[];
  height?: number;
  yTicks?: number[];
  showLegend?: boolean;
  caption?: string;
}

export function LineChart({
  series, labels, height = 230, yTicks = [0, 25, 50, 75, 100], showLegend = true, caption,
}: LineChartProps) {
  const plotH = height - 26;
  const n = Math.max(1, labels.length - 1);
  const VB = 1000;
  const pad = 8;
  const x = (i: number) => pad + (i / n) * (VB - pad * 2);
  const y = (v: number) => 10 + (1 - v / 100) * (plotH - 20);

  return (
    <div>
      {showLegend && (
        <div className="row row--wrap" style={{ gap: 22, marginBottom: 14 }}>
          {series.map((s) => (
            <div key={s.name} className="row" style={{ gap: 8, fontSize: 13, color: 'var(--text-body)' }}>
              <span
                aria-hidden="true"
                style={{
                  width: s.legend === 'line' ? 16 : 9,
                  height: s.legend === 'line' ? 3 : 9,
                  borderRadius: 99, background: s.color, flexShrink: 0,
                }}
              />
              {s.name}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ width: 34, position: 'relative', height: plotH, flexShrink: 0 }} aria-hidden="true">
          {yTicks.map((t) => (
            <div
              key={t}
              className="caption"
              style={{ position: 'absolute', right: 0, top: y(t) - 9, lineHeight: '18px' }}
            >
              {t}%
            </div>
          ))}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <svg
            viewBox={`0 0 ${VB} ${plotH}`}
            width="100%"
            height={plotH}
            preserveAspectRatio="none"
            style={{ display: 'block', overflow: 'visible' }}
            aria-hidden="true"
          >
            {yTicks.map((t) => (
              <line
                key={t} x1="0" x2={VB} y1={y(t)} y2={y(t)}
                stroke="var(--border-hairline)" strokeWidth="1.4"
                strokeDasharray="5 6" vectorEffect="non-scaling-stroke"
              />
            ))}
            {series.map((s) => (
              <path
                key={s.name}
                d={s.data.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join(' ')}
                fill="none" stroke={s.color} strokeWidth="2.4"
                strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>

          <div className="row row--between" style={{ marginTop: 8 }} aria-hidden="true">
            {labels.map((l) => <span key={l} className="caption">{l}</span>)}
          </div>
        </div>
      </div>

      <table className="sr-only">
        <caption>{caption ?? 'Chart data'}</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            {series.map((s) => <th key={s.name} scope="col">{s.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {labels.map((label, i) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {series.map((s) => <td key={s.name}>{s.data[i] ?? 0}%</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
