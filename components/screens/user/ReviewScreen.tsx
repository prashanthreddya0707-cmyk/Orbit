'use client';

import React from 'react';
import { Send } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { TabPanel, Tabs } from '@/components/core/Tabs';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useInvalidate } from '@/lib/state/use-orbit-query';
import * as reviewsApi from '@/lib/data/reviews';
import type { AiReviewKind } from '@/lib/types/database';

/**
 * AI Review — Daily, Weekly, and the Buddy Q&A thread.
 *
 * The chat is a scripted fixture, not a live call: Phase 3 replaces
 * sendChatMessage's body with an ai-buddy-chat invocation and this component
 * does not change. The message list is a live region so a reply is announced
 * rather than silently appended.
 */
export function ReviewScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [kind, setKind] = React.useState<AiReviewKind>('daily');
  const review = useOrbitQuery(qk.review(kind), () => reviewsApi.getReview(kind));
  const reviewId = review.data?.id;
  const chat = useOrbitQuery(
    qk.chat(reviewId ?? 'none'),
    () => reviewsApi.listChat(reviewId!),
    // Disabled until the review it belongs to has loaded, rather than resolving
    // to an empty array — an empty array would cache as a real answer and the
    // thread would stay blank after the review arrived.
    { enabled: Boolean(reviewId) },
  );

  const invalidate = useInvalidate();
  const [draft, setDraft] = React.useState('');
  const [thinking, setThinking] = React.useState(false);

  const send = async (text: string) => {
    if (!review.data || !text.trim()) return;
    setDraft('');
    setThinking(true);
    try {
      await reviewsApi.sendChatMessage(review.data.id, text.trim());
      // Both rows were written server-side by the Edge Function, so the thread
      // is re-read rather than appended to locally.
      await invalidate(qk.chat(review.data.id));
    } finally {
      setThinking(false);
    }
  };

  return (
    <ScreenStates
      screen="review"
      loading={review.loading}
      error={review.error}
      isEmpty={!review.data}
      onRetry={review.reload}
      onEmptyAction={() => onNavigate('/planner')}
      onSuccessAction={() => onNavigate('/review')}
      loadingLabel="Generating your review"
    >
      <div className="stack">
        <Tabs
          label="Review period"
          active={kind}
          onChange={setKind}
          tabs={[
            { id: 'daily' as const, label: 'Daily review' },
            { id: 'weekly' as const, label: 'Weekly review' },
          ]}
        />

        <TabPanel id={kind}>
          <Card>
            <SectionHeader
              title={kind === 'daily' ? "Today's review" : "This week's review"}
              subtitle={
                review.data
                  ? `${review.data.period_start}${review.data.period_end !== review.data.period_start ? ` to ${review.data.period_end}` : ''}`
                  : undefined
              }
            />
            <div className="body" style={{ whiteSpace: 'pre-line' }}>{review.data?.content}</div>
          </Card>
        </TabPanel>

        <Card>
          <SectionHeader
            title="Ask Buddy"
            subtitle="Buddy answers from your own plan, routines and wellness entries — nothing else."
          />

          <div
            className="stack"
            style={{ gap: 'var(--space-3)', maxHeight: 420, overflowY: 'auto', paddingRight: 'var(--space-2)' }}
            role="log"
            aria-live="polite"
            aria-label="Conversation with Buddy"
          >
            {(chat.data ?? []).map((message) => (
              <div
                key={message.id}
                className="row"
                style={{ gap: 'var(--space-3)', alignItems: 'flex-start', flexDirection: message.role === 'user' ? 'row-reverse' : 'row' }}
              >
                {message.role === 'assistant' && (
                  <img src="/assets/mascot-buddy.png" alt="" width={40} height={40} style={{ flexShrink: 0 }} />
                )}
                <div
                  style={{
                    maxWidth: '72%',
                    background: message.role === 'user' ? 'var(--orbit-navy-900)' : 'var(--surface-sunken)',
                    color: message.role === 'user' ? 'var(--text-on-shell)' : 'var(--text-body)',
                    borderRadius: 'var(--radius-lg)',
                    padding: 'var(--space-3) var(--space-4)',
                    whiteSpace: 'pre-line',
                    fontSize: 'var(--text-base)',
                    lineHeight: 'var(--lh-base)',
                  }}
                >
                  <span className="sr-only">{message.role === 'user' ? 'You said: ' : 'Buddy replied: '}</span>
                  {message.content}
                </div>
              </div>
            ))}
            {thinking && <p className="caption" role="status">Buddy is reading your data…</p>}
          </div>

          <div className="row row--wrap" style={{ gap: 'var(--space-2)', margin: 'var(--space-4) 0' }}>
            {reviewsApi.BUDDY_SUGGESTIONS.map((s) => (
              <Button key={s} size="sm" variant="secondary" onClick={() => send(s)}>{s}</Button>
            ))}
          </div>

          <form
            className="row"
            style={{ gap: 'var(--space-2)' }}
            onSubmit={(e) => { e.preventDefault(); send(draft); }}
          >
            <label htmlFor="buddy-input" className="sr-only">Ask Buddy a question</label>
            <input
              id="buddy-input"
              className="input"
              placeholder="Ask why a number looks the way it does…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Button type="submit" variant="primary" iconLeft={<Send size={16} />} disabled={!draft.trim()}>
              Send
            </Button>
          </form>
        </Card>
      </div>
    </ScreenStates>
  );
}
