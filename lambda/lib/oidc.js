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

async function discoverOidc(issuer) {
  const base = toSamLocalReachableUrl(normalizeIssuer(issuer));
  const { data } = await axios.get(`${base}/.well-known/openid-configuration`, { timeout: 10000 });
  if (!data.jwks_uri) {
    throw new Error('OIDC discovery document missing jwks_uri');
  }
  return { ...data, jwks_uri: toSamLocalReachableUrl(data.jwks_uri) };
}

async function getJwksClient(issuer) {
  if (cachedJwksClient && cachedDiscovery && cachedDiscovery.issuer === issuer) {
    return cachedJwksClient;
  }
  const discovery = await discoverOidc(issuer);
  cachedDiscovery = { issuer, jwks_uri: discovery.jwks_uri };
  cachedJwksClient = jwksRsa({
    jwksUri: discovery.jwks_uri,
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
  const normalizedIssuer = normalizeIssuer(issuer);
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

module.exports = {
  verifyAccessToken,
  decodeIdToken,
  buildSuperblocksUser,
};
