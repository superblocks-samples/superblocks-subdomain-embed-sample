const axios = require('axios');
const jwt = require('jsonwebtoken');
const jwksRsa = require('jwks-rsa');

let cachedDiscovery = null;
let cachedJwksClient = null;

function normalizeIssuer(issuer) {
  return String(issuer || '').replace(/\/$/, '');
}

/** SAM local runs in Docker; localhost in issuer/JWKS URLs must reach the host. */
function toSamLocalReachableUrl(url) {
  if (process.env.AWS_SAM_LOCAL !== 'true' || !url) {
    return url;
  }
  return url
    .replace('://localhost:', '://host.docker.internal:')
    .replace('://127.0.0.1:', '://host.docker.internal:');
}

/** ngrok and some proxies return 307 unless this header is set. */
function buildOidcRequestHeaders(url) {
  const headers = { Accept: 'application/json' };
  if (url && /ngrok-free\.app|ngrok\.io|ngrok\.app/i.test(String(url))) {
    headers['ngrok-skip-browser-warning'] = 'true';
  }
  return headers;
}

/** axios follows redirects; jwks-rsa's default HTTP client often does not (→ "Temporary Redirect"). */
async function fetchOidcJson(url) {
  const target = toSamLocalReachableUrl(url);
  const { data } = await axios.get(target, {
    timeout: 10000,
    maxRedirects: 10,
    headers: buildOidcRequestHeaders(target),
    validateStatus: (status) => status >= 200 && status < 300,
  });
  return data;
}

function createJwksFetcher(jwksUri) {
  return async (uri) => {
    const data = await fetchOidcJson(uri || jwksUri);
    if (!data || !Array.isArray(data.keys)) {
      throw new Error('JWKS response missing keys array');
    }
    return { keys: data.keys };
  };
}

async function discoverOidc(issuer) {
  const base = normalizeIssuer(issuer);
  const data = await fetchOidcJson(`${base}/.well-known/openid-configuration`);
  if (!data.jwks_uri) {
    throw new Error('OIDC discovery document missing jwks_uri');
  }
  return {
    ...data,
    jwks_uri: toSamLocalReachableUrl(data.jwks_uri),
    issuer: data.issuer || base,
  };
}

async function getJwksClient(issuer) {
  if (cachedJwksClient && cachedDiscovery && cachedDiscovery.issuer === issuer) {
    return cachedJwksClient;
  }
  const discovery = await discoverOidc(issuer);
  const jwksUri = discovery.jwks_uri;
  cachedDiscovery = { issuer, jwks_uri: jwksUri, token_issuer: discovery.issuer };
  cachedJwksClient = jwksRsa({
    jwksUri,
    fetcher: createJwksFetcher(jwksUri),
    cache: true,
    cacheMaxAge: 600000,
    rateLimit: true,
  });
  return cachedJwksClient;
}

/**
 * Verify an OIDC access token (works for Okta, Auth0, Keycloak, and other RS256 issuers).
 */
async function verifyAccessToken(accessToken, issuer, audience) {
  const client = await getJwksClient(issuer);
  const normalizedIssuer = normalizeIssuer(
    (cachedDiscovery && cachedDiscovery.token_issuer) || issuer,
  );
  const verifyOptions = {
    issuer: normalizedIssuer,
    algorithms: ['RS256'],
    clockTolerance: 60,
  };
  if (audience) {
    verifyOptions.audience = audience;
  }

  return new Promise((resolve, reject) => {
    jwt.verify(
      accessToken,
      (header, callback) => {
        client.getSigningKey(header.kid, (err, key) => {
          if (err) {
            callback(err);
            return;
          }
          callback(null, key.getPublicKey());
        });
      },
      verifyOptions,
      (err, decoded) => {
        if (err) reject(err);
        else resolve(decoded);
      },
    );
  });
}

function decodeIdToken(idToken) {
  if (!idToken) return null;
  const decoded = jwt.decode(idToken, { complete: true });
  return decoded && decoded.payload ? decoded.payload : null;
}

function buildSuperblocksUser(accessClaims, idClaims) {
  const email =
    accessClaims.email ||
    accessClaims.preferred_username ||
    (idClaims && (idClaims.email || idClaims.preferred_username)) ||
    accessClaims.sub;

  const name =
    (idClaims && (idClaims.name || idClaims.preferred_username)) ||
    accessClaims.name ||
    accessClaims.preferred_username ||
    email;

  return { email, name };
}

/**
 * Authorization code + PKCE exchange (server-side — avoids browser CORS to Keycloak token URL).
 */
async function exchangeAuthorizationCode({ issuer, clientId, code, redirectUri, codeVerifier }) {
  const base = toSamLocalReachableUrl(normalizeIssuer(issuer));
  const tokenUrl = `${base}/protocol/openid-connect/token`;
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });

  const { data } = await axios.post(tokenUrl, form.toString(), {
    timeout: 10000,
    maxRedirects: 10,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...buildOidcRequestHeaders(tokenUrl),
    },
    validateStatus: (status) => status >= 200 && status < 300,
  });

  if (!data || !data.access_token) {
    throw new Error('IdP token response missing access_token');
  }
  return data;
}

module.exports = {
  verifyAccessToken,
  decodeIdToken,
  buildSuperblocksUser,
  exchangeAuthorizationCode,
};
