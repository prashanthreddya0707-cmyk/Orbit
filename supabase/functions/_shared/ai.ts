import type { SupabaseClient } from './deps.ts';
import { PublicError } from './http.ts';

/**
 * Vendor-neutral AI access.
 *
 * §11 asks which model provider generates reviews and Buddy replies; the
 * handoff names none. Rather than pick one and bake in its SDK, this module
 * talks plain HTTP to an OpenAI-compatible /chat/completions endpoint. Every
 * major provider (and every gateway in front of one) speaks that shape, so
 * switching vendors is a base-URL and model-name change in configuration, not
 * a rewrite. No vendor SDK is imported anywhere in this codebase.
 */

export type AiKey = {
  id: string;
  name: string;
  plaintext: string;
  status: 'connected' | 'standby' | 'revoked';
};

/**
 * Loads usable provider keys, most-preferred first: the 'connected' key, then
 * any 'standby' key as the documented fallback (§7.1, §10.4).
 *
 * Decryption happens here, inside the function, using a key held only as an
 * Edge Function secret. The plaintext never leaves this process and is never
 * written back to the database or into a response.
 */
export async function loadProviderKeys(admin: SupabaseClient): Promise<AiKey[]> {
  const encryptionKey = Deno.env.get('ORBIT_ENCRYPTION_KEY');

  const { data: rows, error } = await admin
    .from('admin_api_keys')
    .select('id, name, encrypted_key, status')
    .in('status', ['connected', 'standby'])
    // 'connected' sorts before 'standby' alphabetically, which is the order we
    // want; being explicit here rather than relying on that coincidence.
    .order('status', { ascending: true })
    .order('created_at', { ascending: false });

  if (error) throw new Error(`could not load provider keys: ${error.message}`);

  const keys: AiKey[] = [];
  if (encryptionKey) {
    for (const row of rows ?? []) {
      const { data: plaintext, error: decryptError } = await admin.rpc('decrypt_api_key', {
        p_ciphertext: row.encrypted_key,
        p_encryption_key: encryptionKey,
      });
      if (decryptError || !plaintext) {
        // A key that will not decrypt is a configuration problem, not a reason
        // to abandon the request — try the next one.
        console.error(`key ${row.id} failed to decrypt; skipping`);
        continue;
      }
      keys.push({ id: row.id, name: row.name, plaintext, status: row.status });
    }
  }

  // Bootstrap path: before any key has been added through the admin UI, fall
  // back to the environment so the feature is usable on a fresh project.
  const envKey = Deno.env.get('AI_PROVIDER_API_KEY');
  if (keys.length === 0 && envKey) {
    keys.push({ id: '', name: 'env bootstrap key', plaintext: envKey, status: 'connected' });
  }

  return keys;
}

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

/**
 * Calls the provider with each usable key in turn.
 *
 * A key that fails is recorded against admin_api_keys (failure_count, and a
 * demotion to 'revoked' once it has failed repeatedly) and the next key is
 * tried, so one dead key degrades to the standby rather than taking the whole
 * review down.
 */
export async function generateCompletion(
  admin: SupabaseClient,
  messages: ChatMessage[],
  opts: { maxTokens?: number } = {},
): Promise<{ content: string; keyId: string; elapsedMs: number }> {
  const baseUrl = Deno.env.get('AI_PROVIDER_BASE_URL') ?? 'https://api.openai.com/v1';
  const model = Deno.env.get('AI_PROVIDER_MODEL') ?? 'gpt-4o-mini';
  const keys = await loadProviderKeys(admin);

  if (keys.length === 0) {
    throw new PublicError(503, 'ai_unavailable', 'No AI provider key is configured.');
  }

  let lastFailure = '';

  for (const key of keys) {
    const startedAt = Date.now();
    try {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key.plaintext}`,
        },
        body: JSON.stringify({ model, messages, max_tokens: opts.maxTokens ?? 700 }),
      });

      const elapsedMs = Date.now() - startedAt;

      if (!res.ok) {
        // The provider's body may quote the request, so it is logged but not
        // carried into lastFailure or any response.
        console.error(`provider returned ${res.status} for key ${key.id || '(env)'}`);
        lastFailure = `provider responded ${res.status}`;
        await recordKeyFailure(admin, key.id);
        continue;
      }

      const payload = await res.json();
      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.trim() === '') {
        lastFailure = 'provider returned an empty completion';
        await recordKeyFailure(admin, key.id);
        continue;
      }

      await recordKeySuccess(admin, key.id, elapsedMs);
      return { content: content.trim(), keyId: key.id, elapsedMs };
    } catch (err) {
      console.error(`provider call threw for key ${key.id || '(env)'}:`, err);
      lastFailure = 'provider request failed';
      await recordKeyFailure(admin, key.id);
    }
  }

  throw new PublicError(502, 'ai_provider_failed', `Could not reach the AI provider (${lastFailure}).`);
}

async function recordKeySuccess(admin: SupabaseClient, keyId: string, elapsedMs: number): Promise<void> {
  if (!keyId) return;
  await admin
    .from('admin_api_keys')
    .update({ last_called_at: new Date().toISOString(), last_call_ms: elapsedMs, failure_count: 0 })
    .eq('id', keyId);
}

/**
 * Three consecutive failures retires a key. The threshold is a judgement call:
 * high enough that one bad minute at the provider does not cost an operator
 * their key, low enough that a genuinely revoked key stops being tried first
 * on every request.
 */
const FAILURE_LIMIT = 3;

async function recordKeyFailure(admin: SupabaseClient, keyId: string): Promise<void> {
  if (!keyId) return;

  const { data: row } = await admin
    .from('admin_api_keys')
    .select('failure_count')
    .eq('id', keyId)
    .maybeSingle();

  const failures = (row?.failure_count ?? 0) + 1;

  await admin
    .from('admin_api_keys')
    .update({
      failure_count: failures,
      last_called_at: new Date().toISOString(),
      ...(failures >= FAILURE_LIMIT ? { status: 'revoked' as const } : {}),
    })
    .eq('id', keyId);
}
