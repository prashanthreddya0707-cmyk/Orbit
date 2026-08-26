import React from 'react';
import { Check, Flame, Minus, X } from 'lucide-react';
import type { RoutineInstanceStatus } from '@/lib/types/database';

/**
 * The streak design: a flame count next to a week-long row of day pips —
 * the pattern habit trackers use everywhere. This replaced a 30-cell
 * contribution-style grid, which read as a spreadsheet rather than a streak.
 * Status is still conveyed by colour *and* by each pip's accessible label,
 * for the same reason the grid needed both: colour alone leaves the row
 * meaningless to anyone who cannot distinguish the tints.
 */
export interface StreakDay {
  date: string;
  status: RoutineInstanceStatus | 'none';
}

const WEEKDAY_INITIAL = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const META: Record<
  RoutineInstanceStatus | 'none',
  { tone: 'done' | 'missed' | 'skipped' | 'none'; label: string; icon: React.ReactNode }
> = {
  done: { tone: 'done', label: 'completed', icon: <Check size={14} strokeWidth={3} aria-hidden="true" /> },
  missed: { tone: 'missed', label: 'missed', icon: <X size={14} strokeWidth={3} aria-hidden="true" /> },
  skipped: { tone: 'skipped', label: 'skipped', icon: <Minus size={14} strokeWidth={3} aria-hidden="true" /> },
  rescheduled: { tone: 'skipped', label: 'rescheduled', icon: <Minus size={14} strokeWidth={3} aria-hidden="true" /> },
  do_later: { tone: 'skipped', label: 'postponed', icon: <Minus size={14} strokeWidth={3} aria-hidden="true" /> },
  pending: { tone: 'none', label: 'not yet due', icon: null },
  none: { tone: 'none', label: 'not scheduled', icon: null },
};

export function StreakTrack({
  days, label, streak, bestStreak,
}: {
  days: StreakDay[];
  label: string;
  streak: number;
  bestStreak?: number;
}) {
  return (
    <div className="streaktrack">
      <div className="streaktrack__flame">
        <Flame size={22} color="var(--orbit-coral-500)" aria-hidden="true" />
        <span className="streaktrack__count">{streak}</span>
        <span className="caption">
          day streak{bestStreak !== undefined ? ` (best ${bestStreak})` : ''}
        </span>
      </div>
      <div className="streaktrack__days" role="group" aria-label={label}>
        {days.map((day) => {
          const meta = META[day.status] ?? META.none;
          const weekday = WEEKDAY_INITIAL[new Date(`${day.date}T00:00:00Z`).getUTCDay()];
          return (
            <div key={day.date} className="streaktrack__day" title={`${day.date}: ${meta.label}`}>
              <span className={`streaktrack__pip streaktrack__pip--${meta.tone}`}>
                {meta.icon}
                <span className="sr-only">{`${day.date}: ${meta.label}`}</span>
              </span>
              <span className="caption" aria-hidden="true">{weekday}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
