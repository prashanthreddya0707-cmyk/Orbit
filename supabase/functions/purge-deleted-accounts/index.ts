// ---------------------------------------------------------------------------
// purge-deleted-accounts (§7.6)
// ---------------------------------------------------------------------------
// Scheduled daily. Hard-deletes any account whose deletion request is more than
// 30 days old, honouring the product's "within 30 days" promise.
//
// Deleting the auth.users row is what actually removes the data: every table in
// §3 hangs off profiles, profiles cascades from auth.users, so one delete takes
// the plans, routines, wellness history and AI threads with it. That is also
// why this has to be an Edge Function rather than a pg_cron job — removing an
// auth user requires the Auth admin API, which is not reachable from SQL.
// ---------------------------------------------------------------------------
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { PublicError, errorResponse, jsonResponse, newRequestId } from '../_shared/http.ts';
import { logActivity, requireCronSecret, serviceClient } from '../_shared/supabase.ts';

/** The retention window promised to users in the deletion flow. */
const RETENTION_DAYS = 30;

Deno.serve(async (req: Request) => {
  const requestId = newRequestId();
  try {
    if (req.method !== 'POST') {
      throw new PublicError(405, 'method_not_allowed', 'Use POST.');
    }
    requireCronSecret(req);

    const admin = serviceClient();
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString();

    const { data: due, error } = await admin
      .from('profiles')
      .select('id, college_email, deletion_requested_at')
      .not('deletion_requested_at', 'is', null)
      .lte('deletion_requested_at', cutoff);

    if (error) {
      console.error(`[${requestId}] could not list due accounts: ${error.message}`);
      throw new PublicError(500, 'purge_failed', 'The purge could not run.');
    }

    let purged = 0;
    const failures: string[] = [];

    for (const profile of due ?? []) {
      // Deleting the auth user cascades through profiles into every owned
      // table, so there is no per-table cleanup to keep in step with §3.
      const { error: deleteError } = await admin.auth.admin.deleteUser(profile.id);
      if (deleteError) {
        console.error(`[${requestId}] failed to delete ${profile.id}: ${deleteError.message}`);
        failures.push(profile.id);
        continue;
      }
      purged++;
    }

    if (purged > 0 || failures.length > 0) {
      await logActivity(admin, {
        event_type: 'accounts_purged',
        user_id: null,
        summary: `Purged ${purged} account(s) past the ${RETENTION_DAYS}-day deletion window`,
        detail: failures.length > 0 ? `${failures.length} failed` : null,
      });
    }

    return jsonResponse({ purged, failed: failures.length, cutoff, request_id: requestId });
  } catch (err) {
    return errorResponse(err, requestId);
  }
});
