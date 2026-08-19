/**
 * LOCAL TEST HARNESS ONLY — the Supabase-shaped front door for the local stack.
 *
 * A hosted Supabase project exposes one origin that routes `/auth/v1/*` to
 * GoTrue and `/rest/v1/*` to PostgREST. The two services run on their own ports
 * locally, so this maps the same paths onto them. That lets the integration
 * suite point a real `@supabase/supabase-js` client at a real URL and have every
 * call travel real HTTP to the real servers, with no client-side interception.
 *
 * It is a path-rewriting proxy and nothing else: it does not read, alter or
 * synthesise any response body, and it forwards the Authorization header
 * untouched so JWT verification and RLS happen exactly where they normally do.
 *
 * Not a deployment artefact. Never runs against the hosted project.
 */
import http from 'node:http';

const PORT = Number(process.env.GATEWAY_PORT ?? 54321);
const AUTH = process.env.GOTRUE_URL ?? 'http://127.0.0.1:59999';
const REST = process.env.POSTGREST_URL ?? 'http://127.0.0.1:53000';

function target(url) {
  if (url.startsWith('/auth/v1/')) return { base: AUTH, path: url.slice('/auth/v1'.length) };
  if (url.startsWith('/rest/v1/')) return { base: REST, path: url.slice('/rest/v1'.length) };
  return null;
}

const server = http.createServer((req, res) => {
  const route = target(req.url ?? '/');
  if (!route) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ message: 'no route' }));
    return;
  }

  const upstream = new URL(route.path, route.base);
  const headers = { ...req.headers };
  delete headers.host;
  // PostgREST has no concept of `apikey`; the hosted gateway consumes it. The
  // Authorization header is what actually carries the caller's identity, and it
  // is forwarded as-is.
  delete headers.apikey;

  const proxied = http.request(
    { hostname: upstream.hostname, port: upstream.port, path: upstream.pathname + upstream.search,
      method: req.method, headers },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );

  proxied.on('error', (err) => {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ message: `gateway: ${err.message}` }));
  });

  req.pipe(proxied);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`gateway on http://127.0.0.1:${PORT} -> auth ${AUTH}, rest ${REST}`);
});
