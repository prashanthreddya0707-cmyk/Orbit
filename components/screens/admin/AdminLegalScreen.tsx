'use client';

import React from 'react';
import { Card } from '@/components/core/Card';
import { Button } from '@/components/core/Button';
import { Field } from '@/components/core/Field';
import { ConfirmDialog } from '@/components/core/Modal';
import { TabPanel, Tabs } from '@/components/core/Tabs';
import { MarkdownLite } from '@/components/app/MarkdownLite';
import { SectionHeader } from '@/components/app/SectionHeader';
import { ScreenStates } from '@/components/states';
import { useOrbitQuery } from '@/lib/state/use-orbit-query';
import { qk } from '@/lib/state/queries';
import { useAction } from '@/lib/state/use-action';
import { useToast } from '@/lib/state/toast';
import * as legalApi from '@/lib/data/legal';
import * as adminApi from '@/lib/data/admin';
import { fieldErrors, legalDocumentSchema } from '@/lib/schemas';
import type { LegalDocType } from '@/lib/types/database';

/**
 * Terms & Privacy editor.
 *
 * Publishing inserts a new version and archives the current one in the same
 * transaction — it never overwrites a row, so every previously live document
 * stays readable. The confirmation says exactly what will happen and to how
 * many people.
 */
export function AdminLegalScreen({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { showToast } = useToast();
  const [tab, setTab] = React.useState<LegalDocType>('terms');
  const doc = useOrbitQuery(qk.legalDoc(tab), () => legalApi.getPublishedDocument(tab));
  const versions = useOrbitQuery(qk.legalVersions(tab), () => legalApi.listVersions(tab));
  const kpis = useOrbitQuery(qk.adminKpis(), () => adminApi.getPlatformKpis());
  const act = useAction();

  const [body, setBody] = React.useState('');
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [confirmPublish, setConfirmPublish] = React.useState(false);
  const [publishing, setPublishing] = React.useState(false);

  React.useEffect(() => {
    setBody(doc.data?.body ?? '');
    setErrors({});
  }, [doc.data?.id, doc.data?.body]);

  const publish = async () => {
    const parsed = legalDocumentSchema.safeParse({ doc_type: tab, body });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      setConfirmPublish(false);
      return;
    }
    setPublishing(true);
    try {
      const published = await legalApi.publishDocument(tab, body);
      showToast(`Version ${published.version} is live. Version ${published.version - 1} is archived.`);
      doc.reload();
      versions.reload();
    } finally {
      setPublishing(false);
      setConfirmPublish(false);
    }
  };

  const currentVersion = doc.data?.version ?? 0;

  return (
    <>
    <ScreenStates
      screen="adminLegal"
      loading={doc.loading}
      error={doc.error}
      isEmpty={!doc.data}
      onRetry={doc.reload}
      onEmptyAction={() => setBody('1. ')}
      onSuccessAction={() => onNavigate('/admin/legal')}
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
          <Card>
            <SectionHeader
              title={tab === 'terms' ? 'Terms of Service' : 'Privacy Policy'}
              subtitle={`Currently live: version ${currentVersion}`}
              action={
                <Button variant="primary" onClick={() => setConfirmPublish(true)}>
                  Publish
                </Button>
              }
            />

            <Field
              label="Document body"
              hint="# and ## start a heading; _text_ and **text** for emphasis. This is everything the reader supports."
              error={errors.body}
              required
            >
              {(p) => (
                <textarea
                  {...p}
                  className="textarea"
                  style={{ minHeight: 380, fontFamily: 'var(--font-body)' }}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              )}
            </Field>
          </Card>
        </TabPanel>

        <Card>
          <SectionHeader title="Preview" subtitle="Exactly what students will see once this is published." as="h3" />
          <div style={{ maxWidth: '72ch' }}>
            {body.trim() ? <MarkdownLite text={body} /> : <p className="body muted">Nothing to preview yet.</p>}
          </div>
        </Card>

        <Card>
          <SectionHeader title="Version history" subtitle="Publishing archives the previous version rather than replacing it." as="h3" />
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {(versions.data ?? []).map((version) => (
              <li
                key={version.id}
                className="row row--between"
                style={{ padding: 'var(--space-3) 0', borderBottom: '1px solid var(--border-hairline)' }}
              >
                <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}>
                  Version {version.version}
                </span>
                <span className="caption">
                  {version.is_published ? 'Live' : 'Archived'}
                  {version.published_at ? ` · ${version.published_at.slice(0, 10)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

    </ScreenStates>

    {/*
      * Outside ScreenStates on purpose. ScreenStates renders the empty/error/
      * loading state *instead of* its children, so a modal placed inside it does
      * not exist in those states — and an empty state whose call to action opens
      * a modal would then do nothing at all when clicked.
      */}
    <ConfirmDialog
      open={confirmPublish}
      onClose={() => setConfirmPublish(false)}
      onConfirm={publish}
      loading={publishing}
      title="Publish this document?"
      description={`This replaces the live document for all ${(kpis.data?.registered_users ?? 0).toLocaleString()} users immediately and archives version ${currentVersion}.`}
      confirmLabel="Publish now"
    />
    </>
  );
}
