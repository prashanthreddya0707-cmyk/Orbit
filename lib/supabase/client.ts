import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { getBrowserClient } from './browser';

/**
 * The single accessor every `lib/data/*` module uses.
 *
 * In the app this is the browser client — Phase 2 built all 22 screens as client
 * components, so that is where the data layer runs. The override exists for the
 * integration suite, which drives the same data-layer functions against a real
 * Supabase-compatible stack from Node, where `createBrowserClient`'s cookie
 * storage has no document to write to. The override changes *which* client the
 * calls travel through, never what they do: the queries, the RLS enforcement and
 * the responses are real either way.
 *
 * This is deliberately not a mock seam. Nothing here can fabricate a response;
 * an override that isn't a working Supabase client fails immediately.
 */
let override: SupabaseClient | undefined;

export function supabase(): SupabaseClient {
  return override ?? getBrowserClient();
}

export function setDataClient(client: SupabaseClient | undefined): void {
  override = client;
}

/**
 * PostgREST reports an RLS denial on a write as "zero rows matched", which
 * `.single()` surfaces as PGRST116 — the same code it uses for a genuinely
 * missing row. The two are indistinguishable from the client by design: telling
 * them apart would leak whether a row exists that you aren't allowed to read.
 * So the frontend treats both as "not found or not yours", which is the honest
 * statement and also the one the UI can act on.
 */
export const NO_ROWS = 'PGRST116';

export class DataError extends Error {
  readonly code: string | null;
  readonly details: string | null;

  constructor(message: string, code: string | null = null, details: string | null = null) {
    super(message);
    this.name = 'DataError';
    this.code = code;
    this.details = details;
  }
}

/** Raised when a row is absent or RLS filtered it away. Callers render "not found". */
export class NotFoundError extends DataError {
  constructor(what = 'That item') {
    super(`${what} could not be found, or you don't have access to it.`, NO_ROWS);
    this.name = 'NotFoundError';
  }
}

/** Raised when the database refused the write outright (grant/policy/constraint). */
export class PermissionDeniedError extends DataError {
  constructor(message = "You don't have permission to do that.") {
    super(message, '42501');
    this.name = 'PermissionDeniedError';
  }
}

/**
 * Postgres error codes that mean "authorization refused" rather than "bad data".
 * 42501 is a missing grant; PGRST301 is PostgREST's own JWT rejection.
 */
const DENIED_CODES = new Set(['42501', 'PGRST301']);

/** Unwraps a PostgREST response, converting its error shape into ours. */
export function unwrap<T>(
  result: { data: T | null; error: PostgrestError | null },
  what?: string,
): T {
  if (result.error) throw toDataError(result.error, what);
  if (result.data === null) throw new NotFoundError(what);
  return result.data;
}

/** Same, but a null payload is a legitimate answer rather than an error. */
export function unwrapMaybe<T>(
  result: { data: T | null; error: PostgrestError | null },
  what?: string,
): T | null {
  if (result.error) {
    // `.maybeSingle()` never raises PGRST116, but `.single()` on an optional
    // lookup does, and callers of those want null rather than a throw.
    if (result.error.code === NO_ROWS) return null;
    throw toDataError(result.error, what);
  }
  return result.data;
}

export function toDataError(error: PostgrestError, what?: string): DataError {
  if (error.code === NO_ROWS) return new NotFoundError(what);
  if (DENIED_CODES.has(error.code)) return new PermissionDeniedError();
  if (error.code === '23505') {
    return new DataError('That already exists.', error.code, error.details ?? null);
  }
  // A CHECK-constraint violation is a real product rule the client failed to
  // mirror; surface the constraint name so it is debuggable rather than a
  // generic "something went wrong".
  if (error.code === '23514') {
    return new DataError(
      "That value isn't allowed.", error.code, error.message ?? null,
    );
  }
  return new DataError(error.message, error.code ?? null, error.details ?? null);
}

/**
 * An update or delete that matched no rows. RLS makes this the *normal* result
 * of touching somebody else's row: the statement succeeds and affects nothing.
 * Every mutating data-layer function routes through this, so a cross-user write
 * surfaces to the UI as a failure instead of a silent success — which is exactly
 * the case §6.1 asks to be covered.
 */
export function requireAffected<T>(rows: T[] | null, what?: string): T {
  if (!rows || rows.length === 0) throw new NotFoundError(what);
  return rows[0]!;
}
