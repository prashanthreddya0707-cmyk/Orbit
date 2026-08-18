'use client';

import React from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/core/Button';
import { Card } from '@/components/core/Card';

/** Route-level error boundary. The underlying message is logged, not shown. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="authpage">
      <div className="authcard" style={{ maxWidth: 520 }}>
        <Card>
          <div className="state" role="alert">
            <TriangleAlert size={48} color="var(--orbit-coral-500)" aria-hidden="true" />
            <h1 className="state__title">Something went wrong</h1>
            <p className="state__body">
              The page didn't load. Nothing you saved has been lost — try again.
            </p>
            <Button variant="primary" onClick={reset}>Try again</Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
