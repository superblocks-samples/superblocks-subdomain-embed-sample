const axios = require('axios');
const {
  verifyAccessToken,
  decodeIdToken,
  buildSuperblocksUser,
  exchangeAuthorizationCode,
} = require('./lib/oidc');

const SUPERBLOCKS_URL = process.env.SUPERBLOCKS_URL || 'https://app.superblocks.com';
const OIDC_ISSUER = process.env.OIDC_ISSUER;
const OIDC_AUDIENCE = process.env.OIDC_AUDIENCE || '';
const IDP_PROVIDER = (process.env.IDP_PROVIDER || 'okta').toLowerCase();
const DEBUG = process.env.DEBUG === 'true' || process.env.NODE_ENV === 'development';

let cachedEmbedToken = null;

function readEmbedAccessTokenFromEnv() {
  const raw = process.env.SUPERBLOCKS_EMBED_ACCESS_TOKEN;
  if (raw === undefined || raw === null) return null;
  const token = String(raw).trim();
  return token || null;
}

function assertSuperblocksEmbedCredentialConfigured() {
  const hasEnvToken = Boolean(readEmbedAccessTokenFromEnv());
  const secretArn = (process.env.SUPERBLOCKS_TOKEN_SECRET_ARN || '').trim();
  if (process.env.TOKEN_EXCHANGE_LOCAL === 'true') {
    if (!hasEnvToken) {
      throw new Error(
        'SUPERBLOCKS_EMBED_ACCESS_TOKEN is required in lambda/env.local.json (Superblocks embed access token).',
      );
    }
    return;
  }
  if (!hasEnvToken && !secretArn) {
    throw new Error(
      'Configure SUPERBLOCKS_EMBED_ACCESS_TOKEN or SUPERBLOCKS_TOKEN_SECRET_ARN on the Lambda function.',
    );
  }
}

async function getEmbedAccessToken() {
  assertSuperblocksEmbedCredentialConfigured();

  const fromEnv = readEmbedAccessTokenFromEnv();
  if (fromEnv) {
    if (process.env.TOKEN_EXCHANGE_LOCAL === 'true') {
      return fromEnv;
    }
    if (!cachedEmbedToken) {
      cachedEmbedToken = fromEnv;
    }
    return cachedEmbedToken;
  }

  if (cachedEmbedToken) return cachedEmbedToken;

  const secretArn = process.env.SUPERBLOCKS_TOKEN_SECRET_ARN.trim();
  const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
  const client = new SecretsManagerClient();
  const resp = await client.send(new GetSecretValueCommand({ SecretId: secretArn }));
  const token = (resp.SecretString || '').trim();
  if (!token) {
    throw new Error('Secrets Manager secret for SUPERBLOCKS_TOKEN_SECRET_ARN is empty');
  }
  cachedEmbedToken = token;
  return cachedEmbedToken;
}

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function parseBearerToken(authHeader) {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null;
  return parts[1];
}

function redactToken(token) {
  if (!token || typeof token !== 'string') return '(none)';
  if (token.length <= 12) return '***';
  return `${token.slice(0, 8)}…${token.slice(-4)} (${token.length} chars)`;
}

function debugLog(requestId, timestamp, message, detail) {
  if (!DEBUG) return;
  if (detail !== undefined) {
    console.log(`[${timestamp}] [${requestId}] DEBUG: ${message}`, detail);
  } else {
    console.log(`[${timestamp}] [${requestId}] DEBUG: ${message}`);
  }
}

exports.handler = async (event) => {
  const requestId = event.requestContext?.requestId || 'local-dev';
  const timestamp = new Date().toISOString();

  console.log(`[${timestamp}] [${requestId}] Token exchange started (IdP: ${IDP_PROVIDER})`);

  try {
    assertSuperblocksEmbedCredentialConfigured();
  } catch (configErr) {
    console.error(`[${timestamp}] [${requestId}] CONFIG:`, configErr.message);
    return jsonResponse(500, {
      error: 'Configuration error',
      message: configErr.message,
    });
  }

  if (!OIDC_ISSUER) {
    return jsonResponse(500, {
      error: 'Configuration error',
      message: 'OIDC_ISSUER is not configured on the Lambda function',
    });
  }

  const authHeader = event.headers?.authorization || event.headers?.Authorization;

  let body;
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body || {};
  } catch (e) {
    return jsonResponse(400, { error: 'Bad Request', message: 'Invalid JSON body' });
  }

  const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  if (!slug) {
    return jsonResponse(400, {
      error: 'Bad Request',
      message: 'slug is required in the request body (subdomain label from the embed host)',
    });
  }

  let accessToken = parseBearerToken(authHeader);
  let idToken = typeof body.id_token === 'string' ? body.id_token : '';

  const authCode =
    typeof body.authorization_code === 'string' ? body.authorization_code.trim() : '';
  if (authCode) {
    const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri.trim() : '';
    const codeVerifier = typeof body.code_verifier === 'string' ? body.code_verifier.trim() : '';
    const clientId =
      (typeof body.client_id === 'string' ? body.client_id.trim() : '') ||
      process.env.OIDC_CLIENT_ID ||
      'embed-shell';
    if (!redirectUri || !codeVerifier) {
      return jsonResponse(400, {
        error: 'Bad Request',
        message: 'redirect_uri and code_verifier are required with authorization_code',
      });
    }
    try {
      console.log(
        `[${timestamp}] [${requestId}] Exchanging Keycloak authorization code at IdP (server-side)`,
      );
      const tokens = await exchangeAuthorizationCode({
        issuer: OIDC_ISSUER,
        clientId,
        code: authCode,
        redirectUri,
        codeVerifier,
      });
      accessToken = tokens.access_token;
      if (tokens.id_token) {
        idToken = tokens.id_token;
      }
    } catch (exchangeErr) {
      console.error(`[${timestamp}] [${requestId}] IdP code exchange failed:`, exchangeErr.message);
      return jsonResponse(403, {
        error: 'Access denied',
        message: exchangeErr.message || 'Authorization code exchange failed',
      });
    }
  } else if (!accessToken) {
    return jsonResponse(401, {
      error: 'Unauthenticated',
      message:
        'Authorization: Bearer <access_token> is required, or send authorization_code with redirect_uri and code_verifier (Keycloak PKCE)',
    });
  }

  try {
    if (DEBUG) {
      console.log(
        `[${timestamp}] [${requestId}] Validating access token (issuer: ${OIDC_ISSUER}, audience: ${OIDC_AUDIENCE || '(none)'})`,
      );
    }

    const accessClaims = await verifyAccessToken(
      accessToken,
      OIDC_ISSUER,
      OIDC_AUDIENCE || undefined,
    );

    const idClaims = decodeIdToken(idToken);
    const user = buildSuperblocksUser(accessClaims, idClaims);

    if (DEBUG) {
      console.log(`[${timestamp}] [${requestId}] slug=${slug} user.email=${user.email}`);
    }

    const embedAccessToken = await getEmbedAccessToken();
    const superblocksTokenUrl = `${SUPERBLOCKS_URL.replace(/\/$/, '')}/api/v1/public/token`;

    console.log(`[${timestamp}] [${requestId}] POST ${superblocksTokenUrl} (public token exchange)`);
    debugLog(requestId, timestamp, 'Superblocks request body', JSON.stringify(user, null, 2));
    debugLog(
      requestId,
      timestamp,
      `Superblocks Authorization: Bearer ${redactToken(embedAccessToken)}`,
    );

    const response = await axios.post(superblocksTokenUrl, user, {
      headers: {
        Authorization: `Bearer ${embedAccessToken}`,
        'Content-Type': 'application/json',
      },
    });

    debugLog(
      requestId,
      timestamp,
      `Superblocks response HTTP ${response.status}`,
      JSON.stringify(
        {
          keys: response.data ? Object.keys(response.data) : [],
          has_access_token: Boolean(response.data?.access_token),
          has_token: Boolean(response.data?.token),
        },
        null,
        2,
      ),
    );

    const sbToken = response.data?.access_token || response.data?.token;
    if (!sbToken) {
      if (DEBUG) {
        console.error(
          `[${timestamp}] [${requestId}] DEBUG: Superblocks response body:`,
          JSON.stringify(response.data, null, 2),
        );
      }
      throw new Error('Superblocks token response missing access_token');
    }

    debugLog(
      requestId,
      timestamp,
      `Superblocks embed JWT issued: ${redactToken(sbToken)}`,
    );
    console.log(`[${timestamp}] [${requestId}] SUCCESS: Superblocks token issued for slug=${slug}`);

    // Same shape as Superblocks /api/v1/public/token, plus slug for this sample.
    return jsonResponse(200, {
      ...(response.data && typeof response.data === 'object' && !Array.isArray(response.data)
        ? response.data
        : {}),
      access_token: sbToken,
      slug,
    });
  } catch (error) {
    console.error(`[${timestamp}] [${requestId}] ERROR:`, error.message || error);

    if (error.response) {
      console.error(
        `[${timestamp}] [${requestId}] Superblocks HTTP ${error.response.status} ${error.response.statusText || ''}`.trim(),
      );
      if (DEBUG) {
        console.error(
          `[${timestamp}] [${requestId}] DEBUG: Superblocks error response:`,
          JSON.stringify(error.response.data, null, 2),
        );
        if (error.config?.url) {
          console.error(`[${timestamp}] [${requestId}] DEBUG: Request URL: ${error.config.url}`);
        }
        if (error.config?.data) {
          console.error(
            `[${timestamp}] [${requestId}] DEBUG: Request body sent:`,
            typeof error.config.data === 'string' ? error.config.data : JSON.stringify(error.config.data),
          );
        }
      }
      return jsonResponse(403, {
        error: 'Access denied',
        message: error.response.data?.message || error.response.statusText || 'Superblocks token exchange failed',
      });
    }

    const msg = error.message || 'Token validation failed';
    const hint =
      error.name === 'TokenExpiredError'
        ? ' IdP access token expired — sign in again. If this happens immediately after login, check OIDC_AUDIENCE matches the token aud claim (Keycloak often uses "account", not the client id).'
        : error.name === 'JsonWebTokenError' && /audience/i.test(msg)
          ? ' Set OIDC_AUDIENCE to the access token aud claim, or leave it empty for Keycloak.'
          : '';

    return jsonResponse(403, {
      error: 'Access denied',
      message: msg + hint,
    });
  }
};
