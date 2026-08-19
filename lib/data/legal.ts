import type { LegalDocType, LegalDocumentsRow } from '@/lib/types/database';
import { DataError, NotFoundError, supabase, unwrap, unwrapMaybe } from '@/lib/supabase/client';

/**
 * Terms and Privacy.
 *
 * The published row is readable by anon — the RLS policy is split precisely so a
 * logged-out visitor can read the current Terms, which is the one thing on the
 * platform that legally has to be readable before you sign up.
 */

export async function getPublishedDocument(docType: LegalDocType): Promise<LegalDocumentsRow | null> {
  return unwrapMaybe<LegalDocumentsRow>(
    await supabase()
      .from('legal_documents')
      .select('*')
      .eq('doc_type', docType)
      .eq('is_published', true)
      .maybeSingle(),
    'That document',
  );
}

/** Version history — admin only, enforced by the policy rather than by this call. */
export async function listVersions(docType: LegalDocType): Promise<LegalDocumentsRow[]> {
  return unwrap<LegalDocumentsRow[]>(
    await supabase()
      .from('legal_documents')
      .select('*')
      .eq('doc_type', docType)
      .order('version', { ascending: false }),
    'Those document versions',
  );
}

export async function publishDocument(
  docType: LegalDocType,
  body: string,
): Promise<LegalDocumentsRow> {
  // The RPC archives the current version and publishes the new one in a single
  // transaction. Doing it as two client-side writes would leave a window with
  // either no published Terms or two.
  const { data, error } = await supabase().rpc('publish_legal_document', {
    p_doc_type: docType, p_body: body,
  });
  if (error) throw new DataError(error.message, error.code ?? null);
  if (!data) throw new NotFoundError('That document');
  return data as LegalDocumentsRow;
}
