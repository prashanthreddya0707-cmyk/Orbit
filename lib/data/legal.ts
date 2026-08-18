import type { LegalDocType, LegalDocumentsRow } from '@/lib/types/database';
import { db, notifyChanged, nowISO } from './store';
import { fixtureId, FIXTURE_ADMIN_ID } from './ids';
import { resolveFixture } from './latency';

/**
 * Terms and Privacy.
 *
 * PHASE 3 MAP
 *   getPublishedDocument -> supabase.from('legal_documents').select('*').eq('doc_type', t).eq('is_published', true).single()
 *                           (readable by anon — the RLS policy is split so logged-out
 *                            visitors can read the published row)
 *   listVersions         -> supabase.from('legal_documents').select('*').eq('doc_type', t)  [admin only]
 *   publishDocument      -> supabase.rpc('publish_legal_document', { p_doc_type, p_body })
 *                           which archives the current version in the same transaction
 */

export async function getPublishedDocument(docType: LegalDocType): Promise<LegalDocumentsRow | null> {
  const row = db().legal_documents.find((d) => d.doc_type === docType && d.is_published) ?? null;
  return resolveFixture(row, null);
}

export async function listVersions(docType: LegalDocType): Promise<LegalDocumentsRow[]> {
  const rows = db()
    .legal_documents.filter((d) => d.doc_type === docType)
    .sort((a, b) => b.version - a.version);
  return resolveFixture(rows, []);
}

export async function publishDocument(
  docType: LegalDocType,
  body: string,
): Promise<LegalDocumentsRow> {
  const store = db();
  const previous = store.legal_documents.filter((d) => d.doc_type === docType);
  previous.forEach((d) => { d.is_published = false; });

  const version = previous.reduce((max, d) => Math.max(max, d.version), 0) + 1;
  const row: LegalDocumentsRow = {
    id: fixtureId('legl'), doc_type: docType, version, body,
    is_published: true, published_at: nowISO(), published_by: FIXTURE_ADMIN_ID,
    created_at: nowISO(),
  };
  store.legal_documents.push(row);
  notifyChanged();
  return resolveFixture(row);
}
