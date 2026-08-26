'use client';

import React from 'react';
import { Card } from '@/components/core/Card';
import { TabPanel, Tabs } from '@/components/core/Tabs';
import { MarkdownLite } from '@/components/app/MarkdownLite';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import * as legalApi from '@/lib/data/legal';
import type { LegalDocType } from '@/lib/types/database';

/**
 * Terms & Privacy — read-only.
 *
 * The published row is world-readable by design (the RLS policy is split so
 * logged-out visitors can read it), which is why this screen has no auth guard.
 */
export function LegalScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [tab, setTab] = React.useState<LegalDocType>('terms');
  const doc = useOrbitQuery(qk.legalDoc(tab), () => legalApi.getPublishedDocument(tab));

  return (
    <ScreenStates
      screen="legal"
      loading={doc.loading}
      error={doc.error}
      isEmpty={!doc.data}
      onRetry={doc.reload}
      onEmptyAction={() => onNavigate('/dashboard')}
      onSuccessAction={() => onNavigate('/profile')}
      loadingLabel="Loading the document"
    >
      <div className="stack">
        <Tabs
          label="Legal document"
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'terms' as const, label: 'Terms of Service' },
            { id: 'privacy' as const, label: 'Privacy Policy' },
          ]}
        />

        <TabPanel id={tab}>
          <Card pad="lg">
            <SectionHeader
              title={tab === 'terms' ? 'Terms of Service' : 'Privacy Policy'}
              subtitle={doc.data ? `Version ${doc.data.version} — the currently published document` : undefined}
            />
            <div style={{ maxWidth: '72ch' }}>
              {doc.data && <MarkdownLite text={doc.data.body} />}
            </div>
          </Card>
        </TabPanel>
      </div>
    </ScreenStates>
  );
}
