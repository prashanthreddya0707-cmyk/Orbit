import { z } from './deps.ts';

/**
 * Error responses are deliberately dull.
 *
 * A stack trace, a Postgres error string or a provider's rejection message can
 * carry table names, constraint names, internal hostnames or fragments of the
 * key that failed. None of that helps a legitimate caller and all of it helps
 * an attacker map the system, so the client gets a stable code and a short
 * human sentence while the detail goes to the function log.
 */
export class PublicError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PublicError';
  }
}

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  // No caching layer should ever hold on to a per-user response.
  'Cache-Control': 'no-store',
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

export function errorResponse(err: unknown, requestId: string): Response {
  if (err instanceof PublicError) {
    console.error(`[${requestId}] ${err.code}: ${err.message}`);
    return jsonResponse({ error: { code: err.code, message: err.message }, request_id: requestId }, err.status);
  }

  // Anything unplanned is logged in full and reported as a bare 500. The
  // request id is the only thing tying the two together, which is exactly the
  // amount of information the caller needs.
  console.error(`[${requestId}] unhandled:`, err instanceof Error ? err.stack ?? err.message : err);
  return jsonResponse(
    { error: { code: 'internal_error', message: 'Something went wrong handling this request.' }, request_id: requestId },
    500,
  );
}

/** Parses and validates a JSON body, turning Zod's report into a safe message. */
export async function parseBody<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new PublicError(400, 'invalid_json', 'Request body must be valid JSON.');
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    // Field paths are safe to echo (the caller supplied them); Zod's raw
    // message text is not necessarily, so it is summarised.
    const fields = parsed.error.issues.map((i) => i.path.join('.') || '(root)');
    throw new PublicError(400, 'invalid_input', `Invalid or missing fields: ${[...new Set(fields)].join(', ')}.`);
  }
  return parsed.data;
}

export function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) {
    // Surfaced as a 500 with no detail; the name only ever reaches the log.
    throw new Error(`missing required environment variable ${name}`);
  }
  return value;
}

export function newRequestId(): string {
  return crypto.randomUUID();
}

/**
 * Compares two secrets without leaking their relationship through timing.
 * Used for the Telegram and cron shared secrets, where the caller controls one
 * side and can measure how long the comparison takes.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}
