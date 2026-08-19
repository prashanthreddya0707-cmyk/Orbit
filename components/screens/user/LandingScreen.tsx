'use client';

import React from 'react';
import { ArrowRight, CalendarCheck, HeartPulse, Repeat, Sparkles } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';
import { ErrorState, LoadingState } from '@/components/states';
import { useScreenState } from '@/lib/state/screen-state';

/**
 * Landing — the marketing entry point.
 *
 * Navy hero on the dark shell colour, one coral CTA and nothing else in coral,
 * matching the accent rule. The tagline is the product's own: Plan. Focus. Grow.
 */
export function LandingScreen({
  onSignUp, onLogin,
}: {
  onSignUp: () => void;
  onLogin: () => void;
}) {
  const { state } = useScreenState();

  if (state === 'loading') {
    return <div className="shell__content"><LoadingState label="Loading Orbit" /></div>;
  }
  if (state === 'error') {
    return <div className="shell__content"><ErrorState screen="landing" onRetry={() => window.location.reload()} /></div>;
  }

  const features = [
    { icon: <CalendarCheck size={22} />, title: 'Plan your own day', body: 'Tag tasks Career, Health or Wellness, set a priority, and work from one clear list. Orbit never writes the plan for you.' },
    { icon: <Repeat size={22} />, title: 'Hold your routines', body: 'Recurring templates generate a fresh instance each scheduled day, with streaks and a 30-day history you can actually read.' },
    { icon: <HeartPulse size={22} />, title: 'Track what fuels it', body: 'Sleep, water, exercise and steps roll into one 0–100 score, so you can see which one is dragging the rest down.' },
    { icon: <Sparkles size={22} />, title: 'Ask Buddy why', body: 'Daily and weekly reviews explain the patterns in your own data — then you decide what to change.' },
  ];

  return (
    <div className="hero">
      <div className="hero__inner">
        <header className="row row--between" style={{ marginBottom: 'var(--space-12)' }}>
          <img src="/assets/orbit-logo-full.png" alt="Orbit" style={{ height: 32, objectFit: 'contain' }} />
          <div className="row" style={{ gap: 'var(--space-3)' }}>
            <Button variant="ghost" onClick={onLogin} style={{ color: 'var(--text-on-shell-muted)' }}>
              Log in
            </Button>
            <Button variant="primary" onClick={onSignUp} iconRight={<ArrowRight size={16} />}>
              Get started
            </Button>
          </div>
        </header>

        <div style={{ maxWidth: '58ch', marginBottom: 'var(--space-12)' }}>
          <p className="eyebrow" style={{ color: 'var(--orbit-coral-400)' }}>Plan. Focus. Grow.</p>
          <h1
            style={{
              color: 'var(--text-on-shell)',
              fontSize: 'clamp(32px, 5vw, 52px)',
              lineHeight: 1.1,
              margin: 'var(--space-4) 0',
            }}
          >
            The planner that holds you to your own plan.
          </h1>
          <p style={{ color: 'var(--text-on-shell-muted)', fontSize: 'var(--text-lg)', lineHeight: 'var(--lh-lg)' }}>
            Orbit is built for college students who already know what they should be doing. It keeps
            your routines honest, shows you what your sleep is costing your afternoons, and tells you
            the one thing worth changing next.
          </p>
          {/* row--wrap: the two buttons are wider than a 390px viewport side by
              side, and pushing the page sideways is worse than stacking them. */}
          <div className="row row--wrap" style={{ gap: 'var(--space-3)', marginTop: 'var(--space-8)' }}>
            <Button variant="primary" size="lg" onClick={onSignUp} iconRight={<ArrowRight size={18} />}>
              Create your account
            </Button>
            <Button variant="dark" size="lg" onClick={onLogin}>I already have one</Button>
          </div>
        </div>

        <div className="grid grid--4">
          {features.map((f) => (
            <Card key={f.title} tone="shell">
              <span aria-hidden="true" style={{ color: 'var(--orbit-coral-400)', display: 'flex', marginBottom: 'var(--space-3)' }}>
                {f.icon}
              </span>
              <h2 style={{ color: 'var(--text-on-shell)', fontSize: 'var(--text-h3)', marginBottom: 'var(--space-2)' }}>
                {f.title}
              </h2>
              <p style={{ color: 'var(--text-on-shell-muted)', fontSize: 'var(--text-sm)', margin: 0 }}>
                {f.body}
              </p>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
