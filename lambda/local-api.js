/**
 * Local token exchange API without SAM/Docker (avoids AWS SSO creds and host.docker.internal).
 * Loads lambda/env.local.json, then serves POST /oauth2/token on port 3001.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');

function redactToken(token) {
  if (!token || typeof token !== 'string') return '(none)';
  if (token.length <= 12) return '***';
  return `${token.slice(0, 8)}…${token.slice(-4)} (${token.length} chars)`;
}

/** Apply lambda/env.local.json — always overrides shell env for local dev. */
function loadLocalEnv() {
  const envFile = path.join(__dirname, 'env.local.json');
  if (!fs.existsSync(envFile)) {
    throw new Error(
      'lambda/env.local.json is required — copy env.local.json.example, add SUPERBLOCKS_EMBED_ACCESS_TOKEN, and retry.',
    );
  }
  const parsed = JSON.parse(fs.readFileSync(envFile, 'utf8'));
  const vars = parsed.TokenExchangeFunction || parsed;
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined || value === null) continue;
    const str = String(value);
    process.env[key] = key === 'SUPERBLOCKS_EMBED_ACCESS_TOKEN' ? str.trim() : str;
  }
  process.env.TOKEN_EXCHANGE_LOCAL = 'true';

  const embedToken = process.env.SUPERBLOCKS_EMBED_ACCESS_TOKEN;
  if (!embedToken) {
    throw new Error(
      'SUPERBLOCKS_EMBED_ACCESS_TOKEN is required in lambda/env.local.json (your Superblocks embed access token).',
    );
  }
  console.log(
    `[token-exchange] SUPERBLOCKS_EMBED_ACCESS_TOKEN loaded: ${redactToken(embedToken)}`,
  );
}

try {
  loadLocalEnv();
} catch (err) {
  console.error(`[token-exchange] ${err.message}`);
  process.exit(1);
}

const { handler } = require('./handler');

const PORT = Number(process.env.PORT || 3001);

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function toLambdaEvent(req, body) {
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value[0] : value;
    }
  }
  return {
    headers,
    body: body || null,
    requestContext: { requestId: 'local-dev' },
  };
}

function sendCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
}

const server = http.createServer(async (req, res) => {
  sendCors(res);

  if (req.method === 'OPTIONS' && req.url && req.url.startsWith('/oauth2/token')) {
    res.writeHead(200);
    res.end();
    return;
  }

  if (req.method !== 'POST' || !req.url || !req.url.startsWith('/oauth2/token')) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
    return;
  }

  try {
    const body = await readBody(req);
    const result = await handler(toLambdaEvent(req, body));
    const status = result.statusCode || 200;
    const responseHeaders = { 'content-type': 'application/json', ...(result.headers || {}) };
    if (process.env.DEBUG === 'true' && result.body) {
      try {
        const parsed = JSON.parse(result.body);
        console.log(
          `[token-exchange] POST /oauth2/token → HTTP ${status}, keys: ${Object.keys(parsed).join(', ')}, has access_token: ${Boolean(parsed.access_token)}`,
        );
      } catch (_) {
        /* ignore */
      }
    }
    res.writeHead(status, responseHeaders);
    res.end(result.body || '');
  } catch (err) {
    console.error('[token-exchange] Unhandled error:', err);
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Internal error', message: err.message || String(err) }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(
    `[token-exchange] Listening on http://127.0.0.1:${PORT}/oauth2/token (Node local-api — not SAM)`,
  );
  console.log(`[token-exchange] IdP: ${process.env.IDP_PROVIDER || 'okta'}, issuer: ${process.env.OIDC_ISSUER || '(unset)'}`);
});
