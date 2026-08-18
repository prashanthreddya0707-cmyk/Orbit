'use client';

import React from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';

/**
 * Catches render-time errors so one broken card does not blank the whole app.
 * Class component because React still has no hook equivalent.
 */
interface State { error: Error | null }

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode; fallbackLabel?: string },
  State
> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    // In production this is where the report would go. The message is kept out
    // of the UI: it can carry internals that are no use to the person reading it.
    console.error('render error:', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Card>
        <div className="state" role="alert">
          <TriangleAlert size={48} color="var(--orbit-coral-500)" aria-hidden="true" />
          <h2 className="state__title">Something went wrong on this screen</h2>
          <p className="state__body">
            {this.props.fallbackLabel ??
              'The page hit an unexpected error. Nothing you saved has been lost — reloading usually clears it.'}
          </p>
          <Button variant="secondary" onClick={() => this.setState({ error: null })}>
            Try again
          </Button>
        </div>
      </Card>
    );
  }
}
