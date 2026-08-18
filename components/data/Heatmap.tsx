import React from 'react';
import type { RoutineInstanceStatus } from '@/lib/types/database';

/**
 * The 30-day routine consistency heatmap.
 *
 * Status is conveyed by colour *and* by the cell's accessible title, because
 * colour alone would leave the whole panel meaningless to anyone who cannot
 * distinguish the four tints.
 */
export interface HeatmapDay {
  date: string;
  status: RoutineInstanceStatus | 'none';
}

const CLASS: Record<string, string> = {
  done: 'heatmap__cell heatmap__cell--done',
  missed: 'heatmap__cell heatmap__cell--missed',
  skipped: 'heatmap__cell heatmap__cell--skipped',
  rescheduled: 'heatmap__cell heatmap__cell--skipped',
  do_later: 'heatmap__cell heatmap__cell--skipped',
  pending: 'heatmap__cell heatmap__cell--none',
  none: 'heatmap__cell heatmap__cell--none',
};

const LABEL: Record<string, string> = {
  done: 'completed',
  missed: 'missed',
  skipped: 'skipped',
  rescheduled: 'rescheduled',
  do_later: 'postponed',
  pending: 'not yet due',
  none: 'not scheduled',
};

export function Heatmap({ days, label }: { days: HeatmapDay[]; label: string }) {
  return (
    <div className="heatmap" role="group" aria-label={label}>
      {days.map((day) => (
        <div
          key={day.date}
          className={CLASS[day.status] ?? CLASS.none}
          title={`${day.date}: ${LABEL[day.status] ?? 'not scheduled'}`}
        >
          <span className="sr-only">{`${day.date}: ${LABEL[day.status] ?? 'not scheduled'}`}</span>
        </div>
      ))}
    </div>
  );
}
