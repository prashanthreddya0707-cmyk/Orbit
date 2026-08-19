/**
 * Starts a deployed Edge Function source locally, under Deno, for §6.5.
 *
 * See scripts/local-functions.sh for why this is local rather than against the
 * hosted project, and for the one difference that matters: jsr.io and deno.land
 * are blocked in this environment, so the import map resolves
 * `jsr:@supabase/supabase-js@2` and the pinned zod to the equivalent npm
 * packages. The function source is exactly what is deployed.
 *
 * `Deno.serve()` takes no port argument in these files, so it always binds 8000
 * and the functions are started one at a time.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { STACK_URL, serviceKey, anonKey } from './stack';

const STACK_BIN =
  process.env.ORBIT_STACK_BIN ??
  '/tmp/claude-0/-home-user-Orbit/9005155c-772f-5fba-bfc4-1ba94010021b/scratchpad/stack';

export const FUNCTION_URL = 'http://127.0.0.1:8000';

export interface RunningFunction {
  stop: () => Promise<void>;
  logs: () => string;
}

export async function startFunction(
  name: string, env: Record<string, string> = {},
): Promise<RunningFunction> {
  let output = '';

  const child: ChildProcess = spawn(
    `${STACK_BIN}/deno`,
    [
      'run', '--allow-net', '--allow-env', '--allow-read', '--no-check',
      `--import-map=${STACK_BIN}/import_map.json`,
      `supabase/functions/${name}/index.ts`,
    ],
    {
      env: {
        ...process.env,
        DENO_DIR: `${STACK_BIN}/deno-cache`,
        SUPABASE_URL: STACK_URL,
        SUPABASE_SERVICE_ROLE_KEY: await serviceKey(),
        SUPABASE_ANON_KEY: await anonKey(),
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  child.stdout?.on('data', (chunk) => { output += String(chunk); });
  child.stderr?.on('data', (chunk) => { output += String(chunk); });

  // Wait for the port to answer rather than sleeping a fixed amount.
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (Date.now() > deadline) {
      child.kill('SIGKILL');
      throw new Error(`${name} did not start within 30s:\n${output}`);
    }
    try {
      await fetch(FUNCTION_URL, { method: 'POST', signal: AbortSignal.timeout(1000) });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  return {
    logs: () => output,
    stop: () =>
      new Promise<void>((resolve) => {
        child.once('exit', () => resolve());
        child.kill('SIGKILL');
        setTimeout(resolve, 2000);
      }),
  };
}

/** POSTs to the running function and returns the status plus parsed body. */
export async function invoke(
  body: unknown, headers: Record<string, string> = {}, method = 'POST',
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(FUNCTION_URL, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* non-JSON body */ }
  return { status: response.status, body: parsed };
}
