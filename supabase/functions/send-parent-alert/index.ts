// ---------------------------------------------------------------------------
// send-parent-alert (§7.4)
// ---------------------------------------------------------------------------
// Sends the actual outbound Parent Accountability message.
//
// Provider choice (§11 asks for this to be stated, not assumed): the handoff
// names no SMS/WhatsApp vendor, so Twilio's Messages API is used as the
// default — it is the most widely available option, reachable over plain HTTP
// with basic auth, and covers both SMS and WhatsApp from one endpoint. The
// integration is deliberately one small function: swapping vendor means
// rewriting sendSms() below, nothing else.
//
// If no provider credentials are configured the alert is marked 'failed' with a
// clear reason rather than being marked 'sent'. An alert that was never
// delivered must never look delivered.
// ---------------------------------------------------------------------------
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { z, type SupabaseClient } from '../_shared/deps.ts';
import { PublicError, errorResponse, jsonResponse, newRequestId, parseBody } from '../_shared/http.ts';
import { requireCronSecret, requireUser, serviceClient } from '../_shared/supabase.ts';

const BodySchema = z.object({ alert_id: z.string().uuid() });

Deno.serve(async (req: Request) => {
  const requestId = newRequestId();
  try {
    if (req.method !== 'POST') {
      throw new PublicError(405, 'method_not_allowed', 'Use POST.');
    }

    const admin = serviceClient();
    const body = await parseBody(req, BodySchema);

    // Two legitimate callers: the escalation sweep (shared secret) and an
    // admin operating the platform. A student may never trigger a message to
    // their own parent, in either direction.
    let calledByCron = true;
    try {
      requireCronSecret(req);
    } catch {
      calledByCron = false;
      const caller = await requireUser(req, admin);
      if (!caller.isAdmin) {
        throw new PublicError(403, 'forbidden', 'This endpoint is not available to this account.');
      }
    }

    const { data: alert } = await admin
      .from('parent_alerts')
      .select('id, user_id, task_id, status, grace_expires_at')
      .eq('id', body.alert_id)
      .maybeSingle();

    if (!alert) {
      throw new PublicError(404, 'alert_not_found', 'That alert could not be found.');
    }
    if (alert.status !== 'pending') {
      // Already resolved or already sent. Idempotent by design: the sweep runs
      // every 15 minutes and may hand the same id over twice.
      return jsonResponse({ skipped: true, status: alert.status, request_id: requestId });
    }

    const [{ data: settings }, { data: task }, { data: profile }] = await Promise.all([
      admin.from('parent_accountability_settings')
        .select('parent_name, parent_phone, enabled').eq('user_id', alert.user_id).maybeSingle(),
      admin.from('tasks').select('title, task_date, scheduled_time, status').eq('id', alert.task_id).maybeSingle(),
      admin.from('profiles').select('full_name').eq('id', alert.user_id).maybeSingle(),
    ]);

    if (!settings?.enabled || !settings.parent_phone) {
      await admin.rpc('mark_parent_alert_failed', {
        p_alert_id: alert.id,
        p_reason: 'parent accountability is not enabled for this account',
      });
      return jsonResponse({ sent: false, reason: 'not_enabled', request_id: requestId });
    }

    // Last-moment re-check: the student may have completed the task between the
    // sweep selecting this alert and this function running.
    if (task && (task.status === 'done' || task.status === 'rescheduled')) {
      await admin.from('parent_alerts')
        .update({ status: 'resolved', resolved_at: new Date().toISOString() })
        .eq('id', alert.id);
      return jsonResponse({ sent: false, reason: 'resolved_before_send', request_id: requestId });
    }

    const studentName = profile?.full_name ?? 'Your student';
    const text =
      `Orbit update: ${studentName} has not completed "${task?.title ?? 'a task'}" ` +
      `scheduled for ${task?.task_date ?? 'today'}${task?.scheduled_time ? ` at ${String(task.scheduled_time).slice(0, 5)}` : ''}. ` +
      `This is an automated accountability message they set up themselves.`;

    const sent = await sendSms(settings.parent_phone, text);

    if (!sent.ok) {
      await admin.rpc('mark_parent_alert_failed', { p_alert_id: alert.id, p_reason: sent.reason });
      // 502, not 500: the failure is downstream, and the sweep should retry.
      throw new PublicError(502, 'provider_failed', 'The alert could not be delivered.');
    }

    // mark_parent_alert_sent() re-checks the daily cap under a row lock, so two
    // concurrent invocations cannot both slip past a cap of 1.
    const { error: markError } = await admin.rpc('mark_parent_alert_sent', { p_alert_id: alert.id });
    if (markError) {
      console.error(`[${requestId}] mark_parent_alert_sent failed: ${markError.message}`);
      throw new PublicError(500, 'alert_not_recorded', 'The alert was sent but could not be recorded.');
    }

    return jsonResponse({ sent: true, via: calledByCron ? 'schedule' : 'admin', request_id: requestId });
  } catch (err) {
    return errorResponse(err, requestId);
  }
});

/**
 * Twilio Messages API. The only vendor-specific code in the project — swap this
 * one function to change provider.
 */
async function sendSms(to: string, body: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  const sid = Deno.env.get('SMS_PROVIDER_ACCOUNT_SID');
  const token = Deno.env.get('SMS_PROVIDER_AUTH_TOKEN');
  const from = Deno.env.get('SMS_PROVIDER_FROM_NUMBER');

  if (!sid || !token || !from) {
    // Explicitly a failure, never a silent success.
    return { ok: false, reason: 'sms provider is not configured' };
  }

  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${sid}:${token}`)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
    });

    if (!res.ok) {
      // Status only: the provider's body echoes the request, including the
      // parent's phone number, and this reason is stored on a row the student
      // can read.
      console.error(`sms provider returned ${res.status}`);
      return { ok: false, reason: `sms provider responded ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    console.error('sms provider threw:', err);
    return { ok: false, reason: 'sms provider request failed' };
  }
}
