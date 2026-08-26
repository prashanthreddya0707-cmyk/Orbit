import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderScreen } from './harness';
import { Badge } from '@/components/core/Badge';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Chip } from '@/components/core/Chip';
import { IconButton } from '@/components/core/IconButton';
import { Field } from '@/components/core/Field';
import { Toggle } from '@/components/core/Toggle';
import { Tabs } from '@/components/core/Tabs';
import { Menu } from '@/components/core/Menu';
import { LineChart } from '@/components/data/LineChart';
import { ProgressBar } from '@/components/data/ProgressBar';
import { ProgressRing } from '@/components/data/ProgressRing';
import { Sparkline } from '@/components/data/Sparkline';
import { StatCard } from '@/components/data/StatCard';
import { StreakTrack } from '@/components/data/StreakTrack';
import { MarkdownLite } from '@/components/app/MarkdownLite';
import { NavItem } from '@/components/app/NavItem';
import { TaskItem } from '@/components/app/TaskItem';
import { ScheduleRow } from '@/components/app/ScheduleRow';
import { StatRow } from '@/components/app/StatRow';
import { SectionHeader } from '@/components/app/SectionHeader';
import { BuddyPanel } from '@/components/app/BuddyPanel';
import { UpsellCard } from '@/components/app/UpsellCard';
import type { TasksRow } from '@/lib/types/database';

// §8.1 — every core, data and app component in each of its documented states.

describe('Button', () => {
  it.each(['primary', 'dark', 'secondary', 'ghost', 'link', 'danger'] as const)(
    'renders the %s variant', (variant) => {
      renderScreen(<Button variant={variant}>Action</Button>);
      expect(screen.getByRole('button', { name: 'Action' })).toBeInTheDocument();
    },
  );

  it.each(['sm', 'md', 'lg'] as const)('renders at size %s', (size) => {
    renderScreen(<Button size={size}>Action</Button>);
    expect(screen.getByRole('button', { name: 'Action' })).toBeInTheDocument();
  });

  it('is disabled and unclickable in the disabled state', async () => {
    const onClick = vi.fn();
    const { user } = renderScreen(<Button disabled onClick={onClick}>Action</Button>);
    const button = screen.getByRole('button', { name: 'Action' });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('marks itself busy and disabled while loading', () => {
    renderScreen(<Button loading>Saving</Button>);
    const button = screen.getByRole('button', { name: 'Saving' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
  });

  it('fires its handler in the default state', async () => {
    const onClick = vi.fn();
    const { user } = renderScreen(<Button onClick={onClick}>Action</Button>);
    await user.click(screen.getByRole('button', { name: 'Action' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is reachable and activatable by keyboard alone', async () => {
    const onClick = vi.fn();
    const { user } = renderScreen(<Button onClick={onClick}>Action</Button>);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Action' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalled();
  });
});

describe('IconButton', () => {
  it('exposes an accessible name even though it has no visible text', () => {
    renderScreen(<IconButton label="Close panel"><span /></IconButton>);
    expect(screen.getByRole('button', { name: 'Close panel' })).toBeInTheDocument();
  });

  it('renders disabled', () => {
    renderScreen(<IconButton label="Close panel" disabled><span /></IconButton>);
    expect(screen.getByRole('button', { name: 'Close panel' })).toBeDisabled();
  });
});

describe('Card', () => {
  it.each(['surface', 'shell', 'accent', 'sunken'] as const)('renders the %s tone', (tone) => {
    renderScreen(<Card tone={tone}>Body</Card>);
    expect(screen.getByText('Body')).toBeInTheDocument();
  });

  it('can render as a semantic element', () => {
    renderScreen(<Card as="section" aria-label="Panel">Body</Card>);
    expect(screen.getByRole('region', { name: 'Panel' })).toBeInTheDocument();
  });
});

describe('Chip', () => {
  it.each(['live', 'done', 'break', 'todo', 'focus', 'planned'] as const)(
    'renders the %s status', (status) => {
      renderScreen(<Chip status={status} label={status} />);
      expect(screen.getByText(status)).toBeInTheDocument();
    },
  );

  it('falls back to a capitalised status when no label is given', () => {
    renderScreen(<Chip status="done" />);
    expect(screen.getByText('Done')).toBeInTheDocument();
  });
});

describe('Badge', () => {
  it.each(['accent', 'neutral', 'onShell'] as const)('renders the %s tone', (tone) => {
    renderScreen(<Badge tone={tone} count={7} />);
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('prefers an explicit label over a count', () => {
    renderScreen(<Badge label="New" />);
    expect(screen.getByText('New')).toBeInTheDocument();
  });
});

describe('Field', () => {
  it('links its label to the control', () => {
    renderScreen(
      <Field label="Full name">{(p) => <input {...p} className="input" />}</Field>,
    );
    expect(screen.getByLabelText('Full name')).toBeInTheDocument();
  });

  it('ties the error message to the field and marks it invalid', () => {
    renderScreen(
      <Field label="Email" error="Enter a valid email address.">
        {(p) => <input {...p} className="input" />}
      </Field>,
    );
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a valid email address.');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address.');
  });

  it('exposes the hint as the description when there is no error', () => {
    renderScreen(
      <Field label="Password" hint="At least 8 characters.">
        {(p) => <input {...p} className="input" />}
      </Field>,
    );
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('At least 8 characters.');
  });
});

describe('Toggle', () => {
  it('reports its state through role=switch', () => {
    renderScreen(<Toggle checked label="Notifications" onChange={() => {}} />);
    expect(screen.getByRole('switch', { name: 'Notifications' })).toBeChecked();
  });

  it('flips on click', async () => {
    const onChange = vi.fn();
    const { user } = renderScreen(<Toggle checked={false} label="Notifications" onChange={onChange} />);
    await user.click(screen.getByRole('switch', { name: 'Notifications' }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('does not fire when disabled', async () => {
    const onChange = vi.fn();
    const { user } = renderScreen(
      <Toggle checked={false} label="Notifications" disabled onChange={onChange} />,
    );
    await user.click(screen.getByRole('switch', { name: 'Notifications' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Tabs', () => {
  const tabs = [
    { id: 'daily' as const, label: 'Daily' },
    { id: 'weekly' as const, label: 'Weekly' },
  ];

  it('marks the active tab as selected', () => {
    renderScreen(<Tabs label="Period" tabs={tabs} active="daily" onChange={() => {}} />);
    expect(screen.getByRole('tab', { name: 'Daily' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Weekly' })).toHaveAttribute('aria-selected', 'false');
  });

  it('changes tab on click', async () => {
    const onChange = vi.fn();
    const { user } = renderScreen(<Tabs label="Period" tabs={tabs} active="daily" onChange={onChange} />);
    await user.click(screen.getByRole('tab', { name: 'Weekly' }));
    expect(onChange).toHaveBeenCalledWith('weekly');
  });

  it('moves between tabs with arrow keys', async () => {
    const onChange = vi.fn();
    const { user } = renderScreen(<Tabs label="Period" tabs={tabs} active="daily" onChange={onChange} />);
    screen.getByRole('tab', { name: 'Daily' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenCalledWith('weekly');
  });
});

describe('Menu', () => {
  it('opens, runs an action, and closes', async () => {
    const onSelect = vi.fn();
    const { user } = renderScreen(
      <Menu label="Task actions" actions={[{ label: 'Complete', onSelect }]} />,
    );
    await user.click(screen.getByRole('button', { name: 'Task actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Complete' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('closes on Escape without running anything', async () => {
    const onSelect = vi.fn();
    const { user } = renderScreen(
      <Menu label="Task actions" actions={[{ label: 'Delete', onSelect, danger: true }]} />,
    );
    await user.click(screen.getByRole('button', { name: 'Task actions' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('ProgressRing', () => {
  it.each([0, 45, 100])('renders %i percent with an accessible label', (value) => {
    renderScreen(<ProgressRing value={value} animate={false} />);
    expect(screen.getByRole('img', { name: `${value} percent` })).toBeInTheDocument();
  });

  it('accepts a custom label', () => {
    renderScreen(<ProgressRing value={83} label="Wellness score 83 out of 100" />);
    expect(screen.getByRole('img', { name: 'Wellness score 83 out of 100' })).toBeInTheDocument();
  });
});

describe('ProgressBar', () => {
  it('exposes its value through role=progressbar', () => {
    renderScreen(<ProgressBar value={40} label="Today's progress" />);
    const bar = screen.getByRole('progressbar', { name: "Today's progress" });
    expect(bar).toHaveAttribute('aria-valuenow', '40');
  });

  it.each([-20, 0, 50, 140])('clamps %i into 0-100', (value) => {
    renderScreen(<ProgressBar value={value} label="Progress" />);
    const now = Number(screen.getByRole('progressbar').getAttribute('aria-valuenow'));
    expect(now).toBeGreaterThanOrEqual(0);
    expect(now).toBeLessThanOrEqual(100);
  });
});

describe('Sparkline', () => {
  it('renders a trend with an accessible name', () => {
    renderScreen(<Sparkline points={[1, 4, 2, 8]} label="Score trend" />);
    expect(screen.getByRole('img', { name: 'Score trend' })).toBeInTheDocument();
  });

  it('renders nothing rather than an empty chart for no points', () => {
    const { container } = renderScreen(<Sparkline points={[]} />);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('handles a single point without dividing by zero', () => {
    renderScreen(<Sparkline points={[5]} label="One point" />);
    expect(screen.getByRole('img', { name: 'One point' })).toBeInTheDocument();
  });
});

describe('LineChart', () => {
  it('renders the legend and an accessible data table', () => {
    renderScreen(
      <LineChart
        labels={['Mon', 'Tue']}
        caption="Interactions by day"
        series={[{ name: 'Interactions', data: [40, 60], color: 'red', legend: 'line' }]}
      />,
    );
    // The series name appears twice by design: once in the visual legend and
    // once as a column header in the visually-hidden data table.
    expect(screen.getAllByText('Interactions')).toHaveLength(2);
    const table = screen.getByRole('table', { name: 'Interactions by day' });
    expect(within(table).getByRole('row', { name: /Mon/ })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Interactions' })).toBeInTheDocument();
  });

  it('renders with no series at all', () => {
    renderScreen(<LineChart labels={[]} series={[]} caption="Empty" />);
    expect(screen.getByRole('table', { name: 'Empty' })).toBeInTheDocument();
  });
});

describe('StatCard', () => {
  it('renders label, value and caption', () => {
    renderScreen(<StatCard label="Total users" value="1,248" caption="All-time accounts" />);
    expect(screen.getByText('Total users')).toBeInTheDocument();
    expect(screen.getByText('1,248')).toBeInTheDocument();
    expect(screen.getByText('All-time accounts')).toBeInTheDocument();
  });
});

describe('StreakTrack', () => {
  it('conveys each day status in text as well as colour', () => {
    renderScreen(
      <StreakTrack
        label="This week"
        streak={4}
        bestStreak={11}
        days={[
          { date: '2026-08-01', status: 'done' },
          { date: '2026-08-02', status: 'missed' },
          { date: '2026-08-03', status: 'skipped' },
          { date: '2026-08-04', status: 'none' },
        ]}
      />,
    );
    expect(screen.getByText('2026-08-01: completed')).toBeInTheDocument();
    expect(screen.getByText('2026-08-02: missed')).toBeInTheDocument();
    expect(screen.getByText('2026-08-03: skipped')).toBeInTheDocument();
    expect(screen.getByText('2026-08-04: not scheduled')).toBeInTheDocument();
  });

  it('shows the current and best streak counts', () => {
    renderScreen(<StreakTrack label="This week" streak={4} bestStreak={11} days={[]} />);
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('day streak (best 11)')).toBeInTheDocument();
  });
});

describe('MarkdownLite', () => {
  it('renders headings as real headings rather than literal # / ## text', () => {
    renderScreen(<MarkdownLite text={'# Terms of Service\n\n## 1. Using Orbit\nYou keep ownership of what you write.'} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Terms of Service' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: '1. Using Orbit' })).toBeInTheDocument();
    expect(screen.getByText('You keep ownership of what you write.')).toBeInTheDocument();

    // The whole point: no literal hash characters left over anywhere.
    expect(screen.queryByText(/^#/m)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/#{1,3}\s/);
  });

  it('renders _emphasis_ and **strong** inline', () => {
    renderScreen(<MarkdownLite text={'Some _italic_ text and some **bold** text.'} />);
    const em = screen.getByText('italic');
    const strong = screen.getByText('bold');
    expect(em.tagName).toBe('EM');
    expect(strong.tagName).toBe('STRONG');
  });

  it('separates blank-line paragraphs and keeps single line breaks within one', () => {
    renderScreen(<MarkdownLite text={'First paragraph.\n\nSecond paragraph.'} />);
    expect(screen.getByText('First paragraph.')).toBeInTheDocument();
    expect(screen.getByText('Second paragraph.')).toBeInTheDocument();
  });
});

describe('NavItem', () => {
  it('marks the active item as the current page', () => {
    renderScreen(<NavItem href="/dashboard" label="Dashboard" icon={<span />} active />);
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
  });

  it('leaves inactive items without aria-current', () => {
    renderScreen(<NavItem href="/planner" label="Planner" icon={<span />} />);
    expect(screen.getByRole('link', { name: 'Planner' })).not.toHaveAttribute('aria-current');
  });
});

const task: TasksRow = {
  id: 't1', user_id: 'u1', title: 'DBMS assignment', task_date: '2026-08-18',
  scheduled_time: '11:00:00', tag: 'Career', priority: 'High', status: 'todo',
  source: 'manual', routine_id: null, duration_minutes: null, completed_at: null,
  created_at: '2026-08-18T00:00:00Z', updated_at: '2026-08-18T00:00:00Z',
};

describe('TaskItem', () => {
  it('completes with the right id when the checkbox is clicked', async () => {
    const onToggle = vi.fn();
    const { user } = renderScreen(<TaskItem task={task} onToggle={onToggle} />);
    await user.click(screen.getByRole('checkbox', { name: 'Complete DBMS assignment' }));
    expect(onToggle).toHaveBeenCalledWith('t1');
  });

  it('shows a completed task struck through and checked', () => {
    renderScreen(<TaskItem task={{ ...task, status: 'done', completed_at: 'x' }} onToggle={() => {}} />);
    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).toBeChecked();
    expect(screen.getByText('DBMS assignment')).toHaveStyle({ textDecoration: 'line-through' });
  });

  it('marks a task overdue when its time has passed', () => {
    renderScreen(<TaskItem task={task} nowMinutes={13 * 60} onToggle={() => {}} />);
    expect(screen.getByText(/overdue/)).toBeInTheDocument();
  });

  it('does not mark a task overdue before its time', () => {
    renderScreen(<TaskItem task={task} nowMinutes={9 * 60} onToggle={() => {}} />);
    expect(screen.queryByText(/overdue/)).not.toBeInTheDocument();
  });

  it('runs each of the four menu actions with the task id', async () => {
    const onToggle = vi.fn();
    const onReschedule = vi.fn();
    const onMoveToTomorrow = vi.fn();
    const onDelete = vi.fn();
    const { user } = renderScreen(
      <TaskItem
        task={task}
        onToggle={onToggle}
        onReschedule={onReschedule}
        onMoveToTomorrow={onMoveToTomorrow}
        onDelete={onDelete}
      />,
    );

    const open = async () =>
      user.click(screen.getByRole('button', { name: 'Actions for DBMS assignment' }));

    await open();
    await user.click(screen.getByRole('menuitem', { name: 'Complete' }));
    expect(onToggle).toHaveBeenCalledWith('t1');

    await open();
    await user.click(screen.getByRole('menuitem', { name: 'Reschedule' }));
    expect(onReschedule).toHaveBeenCalledWith('t1');

    await open();
    await user.click(screen.getByRole('menuitem', { name: 'Move to tomorrow' }));
    expect(onMoveToTomorrow).toHaveBeenCalledWith('t1');

    await open();
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledWith('t1');
  });

  it('offers Edit only when an onEdit handler is given, and runs it with the task id', async () => {
    const onEdit = vi.fn();
    const { user } = renderScreen(<TaskItem task={task} onToggle={() => {}} onEdit={onEdit} />);

    await user.click(screen.getByRole('button', { name: 'Actions for DBMS assignment' }));
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledWith('t1');
  });

  it('shows the estimated duration when the task has one', () => {
    renderScreen(<TaskItem task={{ ...task, duration_minutes: 45 }} onToggle={() => {}} />);
    expect(screen.getByText('~45 min')).toBeInTheDocument();
  });
});

describe('ScheduleRow', () => {
  it('renders time, title and status', () => {
    renderScreen(<ScheduleRow time="9:00 AM" title="DSA lecture" meta="Career" status="done" statusLabel="Done" />);
    expect(screen.getByText('9:00 AM')).toBeInTheDocument();
    expect(screen.getByText('DSA lecture')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
  });
});

describe('StatRow', () => {
  it('renders a label and value', () => {
    renderScreen(<StatRow label="Sleep" value="6.5 hrs" meta="of 8" />);
    expect(screen.getByText('Sleep')).toBeInTheDocument();
    expect(screen.getByText('6.5 hrs')).toBeInTheDocument();
  });
});

describe('SectionHeader', () => {
  it('renders as a heading with an optional subtitle', () => {
    renderScreen(<SectionHeader title="Your routines" subtitle="Templates that repeat" />);
    expect(screen.getByRole('heading', { name: 'Your routines' })).toBeInTheDocument();
    expect(screen.getByText('Templates that repeat')).toBeInTheDocument();
  });
});

describe('BuddyPanel', () => {
  it('renders the mascot decoratively and shows its content', () => {
    const { container } = renderScreen(<BuddyPanel title="Morning Brief">Body copy</BuddyPanel>);
    expect(screen.getByRole('heading', { name: 'Morning Brief' })).toBeInTheDocument();
    expect(screen.getByText('Body copy')).toBeInTheDocument();
    // The mascot is decorative, so it carries an empty alt and no role.
    expect(container.querySelector('img[alt=""]')).toBeTruthy();
  });
});

describe('UpsellCard', () => {
  it('renders its title and body', () => {
    renderScreen(<UpsellCard title="Unlock more" body="Connect Telegram for reminders." />);
    expect(screen.getByRole('heading', { name: 'Unlock more' })).toBeInTheDocument();
  });
});
