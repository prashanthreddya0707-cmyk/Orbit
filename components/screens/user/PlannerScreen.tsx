'use client';

import React from 'react';
import { Pause, Play, Plus, Square } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { Field } from '@/components/core/Field';
import { ConfirmDialog, Modal } from '@/components/core/Modal';
import { RescheduleModal } from '@/components/app/RescheduleModal';
import { SectionHeader } from '@/components/app/SectionHeader';
import { TaskItem } from '@/components/app/TaskItem';
import { ProgressBar } from '@/components/data/ProgressBar';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useInvalidate } from '@/lib/state/use-orbit-query';
import { useAction } from '@/lib/state/use-action';
import { useToast } from '@/lib/state/toast';
import * as tasksApi from '@/lib/data/tasks';
import { fieldErrors, taskSchema } from '@/lib/schemas';
import { TaskPriorityValues, TaskTagValues, type TasksRow, type TaskTag } from '@/lib/types/database';
import { formatDateLong, formatTime, today } from '@/lib/utils/date';

/** Groups tasks by tag, in a fixed order, keeping each group's own time order. */
const TAG_GROUPS: { tag: TaskTag | null; label: string }[] = [
  ...TaskTagValues.map((tag) => ({ tag, label: tag })),
  { tag: null, label: 'Uncategorised' },
];

function groupByTag(rows: TasksRow[]): { label: string; tasks: TasksRow[] }[] {
  return TAG_GROUPS
    .map(({ tag, label }) => ({ label, tasks: rows.filter((t) => t.tag === tag) }))
    .filter((group) => group.tasks.length > 0);
}

/**
 * Smart Daily Planner.
 *
 * Everything here writes through the data layer, so completing a task really
 * does move it into the strikethrough group and really does advance the
 * progress bar — no separate display state to fall out of sync.
 */
export function PlannerScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { showToast } = useToast();
  const tasks = useOrbitQuery(qk.tasksOn(today()), () => tasksApi.listTasks(today()));
  const invalidate = useInvalidate();
  const act = useAction();
  const [addOpen, setAddOpen] = React.useState(false);
  const [focusTask, setFocusTask] = React.useState<TasksRow | null>(null);
  const [editTask, setEditTask] = React.useState<TasksRow | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = React.useState<TasksRow | null>(null);
  const [confirmComplete, setConfirmComplete] = React.useState<TasksRow | null>(null);

  const list = tasks.data ?? [];
  const open = list.filter((t) => t.status !== 'done');
  const done = list.filter((t) => t.status === 'done');
  const percent = list.length ? (done.length / list.length) * 100 : 0;
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();

  const finishComplete = (task: TasksRow) => act(async () => {
    await tasksApi.completeTask(task.id);
    showToast(`${task.title} completed.`);
    // Tasks and wellness both: completing a task can resolve a pending parent
    // alert and, when the task came from a routine with a linked metric, credit
    // that metric — so the score the ring shows is no longer current. Neither
    // number is recomputed here; the server owns both and is asked again.
    await invalidate(qk.tasks(), qk.wellness(), qk.notifications());
  });

  // Marking something done is a state change worth a deliberate answer;
  // un-marking it is the undo of that same action, so it applies at once.
  const toggle = (id: string) => {
    const task = list.find((t) => t.id === id);
    if (!task) return;
    if (task.status === 'done') {
      act(async () => {
        await tasksApi.uncompleteTask(id);
        await invalidate(qk.tasks(), qk.wellness(), qk.notifications());
      });
    } else {
      setConfirmComplete(task);
    }
  };

  return (
    <>
    <ScreenStates
      screen="planner"
      loading={tasks.loading}
      error={tasks.error}
      isEmpty={list.length === 0}
      onRetry={tasks.reload}
      onEmptyAction={() => setAddOpen(true)}
      onSuccessAction={() => onNavigate('/planner')}
      loadingLabel="Loading today's plan"
    >
      <div className="stack">
        <Card>
          <SectionHeader
            title="Today's progress"
            subtitle={`${formatDateLong(today())} · ${done.length} of ${list.length} complete`}
            action={
              <Button variant="primary" iconLeft={<Plus size={16} />} onClick={() => setAddOpen(true)}>
                Add task
              </Button>
            }
          />
          <ProgressBar value={percent} height={10} label={`${done.length} of ${list.length} tasks complete`} />
        </Card>

        <div className="grid grid--sidebar-right">
          <Card>
            <SectionHeader title="Open" subtitle={`${open.length} left today`} as="h3" />
            {open.length === 0 ? (
              <p className="body muted" style={{ margin: 0 }}>Everything on today's plan is done.</p>
            ) : (
              groupByTag(open).map((group) => (
                <div key={group.label} style={{ marginBottom: 'var(--space-4)' }}>
                  <SectionHeader title={group.label} as="h3" />
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                    {group.tasks.map((task) => (
                      <TaskItem
                        key={task.id}
                        task={task}
                        nowMinutes={nowMinutes}
                        onToggle={toggle}
                        onEdit={(id) => setEditTask(list.find((t) => t.id === id) ?? null)}
                        onStartFocus={(id) => setFocusTask(list.find((t) => t.id === id) ?? null)}
                        onReschedule={(id) => setRescheduleTarget(list.find((t) => t.id === id) ?? null)}
                        onMoveToTomorrow={(id) => act(async () => {
                          await tasksApi.moveTaskToTomorrow(id);
                          await invalidate(qk.tasks());
                          showToast('Moved to tomorrow.');
                        })}
                        onDelete={(id) => act(async () => {
                          await tasksApi.deleteTask(id);
                          await invalidate(qk.tasks());
                          showToast('Task deleted.');
                        })}
                      />
                    ))}
                  </ul>
                </div>
              ))
            )}
          </Card>

          <Card>
            <SectionHeader title="Completed" subtitle={`${done.length} done`} as="h3" />
            {done.length === 0 ? (
              <p className="body muted" style={{ margin: 0 }}>Nothing completed yet today.</p>
            ) : (
              groupByTag(done).map((group) => (
                <div key={group.label} style={{ marginBottom: 'var(--space-4)' }}>
                  <SectionHeader title={group.label} as="h3" />
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                    {group.tasks.map((task) => (
                      <TaskItem
                        key={task.id}
                        task={task}
                        onToggle={toggle}
                        onEdit={(id) => setEditTask(list.find((t) => t.id === id) ?? null)}
                      />
                    ))}
                  </ul>
                </div>
              ))
            )}
          </Card>
        </div>
      </div>

    </ScreenStates>

    {/*
      * Outside ScreenStates on purpose. ScreenStates renders the empty/error/
      * loading state *instead of* its children, so a modal placed inside it does
      * not exist in those states — and the empty state's whole job is to offer
      * "Add a task". Leaving it inside meant a brand-new user with nothing
      * planned could click the primary call to action and have nothing happen.
      */}
    <TaskFormModal
      open={addOpen}
      task={null}
      onClose={() => setAddOpen(false)}
      onSaved={(saved) => act(async () => {
        setAddOpen(false);
        await invalidate(qk.tasks());
        showToast(`${saved.title} added to today's plan.`);
      })}
    />

    <TaskFormModal
      open={editTask !== null}
      task={editTask}
      onClose={() => setEditTask(null)}
      onSaved={(saved) => act(async () => {
        setEditTask(null);
        await invalidate(qk.tasks());
        showToast(`${saved.title} updated.`);
      })}
    />

    <RescheduleModal
      target={rescheduleTarget ? { id: rescheduleTarget.id, label: rescheduleTarget.title, time: rescheduleTarget.scheduled_time } : null}
      onClose={() => setRescheduleTarget(null)}
      onRescheduled={(time) => act(async () => {
        const task = rescheduleTarget!;
        setRescheduleTarget(null);
        await tasksApi.rescheduleTask(task.id, `${time}:00`);
        await invalidate(qk.tasks());
        showToast(`${task.title} rescheduled to ${formatTime(`${time}:00`)}.`);
      })}
    />

    <ConfirmDialog
      open={confirmComplete !== null}
      onClose={() => setConfirmComplete(null)}
      onConfirm={() => {
        const task = confirmComplete!;
        setConfirmComplete(null);
        finishComplete(task);
      }}
      title="Mark this task as complete?"
      description={confirmComplete ? `"${confirmComplete.title}" will move to your completed list for today.` : ''}
      confirmLabel="Mark complete"
    />

    <FocusTimerModal task={focusTask} onClose={() => setFocusTask(null)} />
    </>
  );
}

function toFormValues(task: TasksRow | null) {
  return {
    title: task?.title ?? '',
    task_date: task?.task_date ?? today(),
    scheduled_time: task?.scheduled_time ? task.scheduled_time.slice(0, 5) : '',
    tag: (task?.tag ?? 'Career') as string,
    priority: (task?.priority ?? 'Normal') as string,
    duration_minutes: task?.duration_minutes != null ? String(task.duration_minutes) : '',
  };
}

function TaskFormModal({
  open, task, onClose, onSaved,
}: {
  open: boolean;
  task: TasksRow | null;
  onClose: () => void;
  onSaved: (task: TasksRow) => void | Promise<void>;
}) {
  const isEdit = task !== null;
  const [values, setValues] = React.useState(() => toFormValues(task));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setValues(toFormValues(task));
      setErrors({});
    }
    // Re-seeds whenever a different task is opened for editing, not just on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id]);

  const submit = async () => {
    const parsed = taskSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const payload = {
        title: parsed.data.title,
        task_date: parsed.data.task_date,
        scheduled_time: parsed.data.scheduled_time ? `${parsed.data.scheduled_time}:00` : null,
        tag: parsed.data.tag,
        priority: parsed.data.priority,
        duration_minutes: parsed.data.duration_minutes,
      };
      const saved = isEdit
        ? await tasksApi.updateTask(task!.id, payload)
        : await tasksApi.createTask(payload);
      await onSaved(saved);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEdit ? 'Edit task' : 'Add a task'}
      description="Tag it, set a priority and estimate how long it will take so Orbit can tell you what to do first."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={saving}>{isEdit ? 'Save changes' : 'Add task'}</Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 'var(--space-4)' }}>
        <Field label="Task" error={errors.title} required>
          {(p) => (
            <input {...p} className="input" value={values.title}
              onChange={(e) => setValues((v) => ({ ...v, title: e.target.value }))} />
          )}
        </Field>
        <Field label="Time (optional)" error={errors.scheduled_time}>
          {(p) => (
            <input {...p} className="input" type="time" value={values.scheduled_time}
              onChange={(e) => setValues((v) => ({ ...v, scheduled_time: e.target.value }))} />
          )}
        </Field>
        <Field label="Estimated duration in minutes (optional)" error={errors.duration_minutes}>
          {(p) => (
            <input {...p} className="input" type="number" min={1} max={1440} value={values.duration_minutes}
              onChange={(e) => setValues((v) => ({ ...v, duration_minutes: e.target.value }))} />
          )}
        </Field>
        <Field label="Tag" error={errors.tag}>
          {(p) => (
            <select {...p} className="select" value={values.tag}
              onChange={(e) => setValues((v) => ({ ...v, tag: e.target.value }))}>
              {TaskTagValues.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          )}
        </Field>
        <Field label="Priority" error={errors.priority}>
          {(p) => (
            <select {...p} className="select" value={values.priority}
              onChange={(e) => setValues((v) => ({ ...v, priority: e.target.value }))}>
              {TaskPriorityValues.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          )}
        </Field>
      </div>
    </Modal>
  );
}

/**
 * The focus timer.
 *
 * A real countdown driven by an interval, with pause/resume/end — not a static
 * mock. Pausing stops the clock rather than hiding it, so resuming continues
 * from where it stopped.
 */
export function FocusTimerModal({
  task, onClose, initialMinutes = 25,
}: {
  task: TasksRow | null;
  onClose: () => void;
  initialMinutes?: number;
}) {
  const totalSeconds = initialMinutes * 60;
  const [remaining, setRemaining] = React.useState(totalSeconds);
  const [running, setRunning] = React.useState(false);

  React.useEffect(() => {
    if (task) {
      setRemaining(totalSeconds);
      setRunning(true);
    }
  }, [task, totalSeconds]);

  React.useEffect(() => {
    if (!running || !task) return;
    const id = setInterval(() => {
      setRemaining((r) => {
        if (r <= 1) {
          clearInterval(id);
          setRunning(false);
          return 0;
        }
        return r - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [running, task]);

  if (!task) return null;

  const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
  const ss = String(remaining % 60).padStart(2, '0');
  const elapsedPercent = ((totalSeconds - remaining) / totalSeconds) * 100;

  return (
    <Modal
      open
      onClose={onClose}
      title="Focus session"
      description={task.title}
      dismissOnBackdrop={false}
    >
      <div className="state" style={{ padding: 'var(--space-6) 0' }}>
        <p
          className="metric metric--xl"
          role="timer"
          aria-live="off"
          aria-label={`${mm} minutes ${ss} seconds remaining`}
          style={{ fontSize: 56, lineHeight: '60px' }}
        >
          {mm}:{ss}
        </p>
        <ProgressBar value={elapsedPercent} height={8} label="Session progress" />
        <div className="row" style={{ gap: 'var(--space-3)', marginTop: 'var(--space-5)' }}>
          {running ? (
            <Button variant="secondary" iconLeft={<Pause size={16} />} onClick={() => setRunning(false)}>
              Pause
            </Button>
          ) : (
            <Button
              variant="primary"
              iconLeft={<Play size={16} />}
              onClick={() => setRunning(true)}
              disabled={remaining === 0}
            >
              Resume
            </Button>
          )}
          <Button variant="secondary" iconLeft={<Square size={16} />} onClick={onClose}>
            End session
          </Button>
        </div>
        {remaining === 0 && (
          <p className="body" role="status" style={{ marginTop: 'var(--space-4)' }}>
            Session complete. That is {initialMinutes} minutes on {task.title}.
          </p>
        )}
      </div>
    </Modal>
  );
}
