# Optional authentication (Okta, Auth0, Keycloak)

This sample can authenticate users with your **identity provider** before loading the Superblocks embed. The browser performs an **OIDC authorization code** login; a **Lambda** validates the IdP access token and returns a **Superblocks embed JWT**.

## Architecture

```mermaid
sequenceDiagram
    participant User
    participant Shell as Static shell
    participant IdP as Okta / Auth0 / Keycloak
    participant Lambda as Token Lambda
    participant SB as Superblocks

    User->>Shell: https://capex.apps.example.com/
    Shell->>IdP: OIDC redirect (if not signed in)
    IdP->>Shell: callback with code
    Shell->>IdP: token (access + id)
    Shell->>Lambda: POST /oauth2/token Bearer access_token, body slug + id_token
    Lambda->>Lambda: Verify JWT via issuer JWKS
    Lambda->>SB: POST /api/v1/public/token
    SB-->>Lambda: access_token
    Lambda-->>Shell: { token }
    Shell->>SB: createSuperblocksEmbed({ token })
```

## Enable in `public/config.json`

1. Deploy the Lambda — **[deploy-lambda.md](deploy-lambda.md)**.
2. Copy fields from **`public/config.json.example`**.
3. Set **`tokenEndpoint`** to the SAM **`AuthEndpoint`** URL (or `http://localhost:3001/oauth2/token` locally).
4. Set **`auth.enabled`** to **`true`** and fill **`auth.clientId`**, **`auth.issuer`**, and usually **`auth.audience`**.

| Field              | Description                                                                                                                                                                                                                                                                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.enabled`     | `true` runs OIDC login before embed; `false` skips IdP (see below).                                                                                                                                                                                                                                                                                       |
| `auth.provider`    | `okta`, `auth0`, or `keycloak` (documentation label; Lambda uses `OIDC_ISSUER`).                                                                                                                                                                                                                                                                          |
| `auth.clientId`    | SPA / public OIDC client id.                                                                                                                                                                                                                                                                                                                              |
| `auth.issuer`      | Issuer URL (must match Lambda **`OidcIssuer`**).                                                                                                                                                                                                                                                                                                          |
| `auth.audience`    | Access token audience sent to the authorize endpoint (`extraQueryParams.audience`).                                                                                                                                                                                                                                                                       |
| `auth.scopes`      | Default `openid profile email`.                                                                                                                                                                                                                                                                                                                           |
| `auth.redirectUri` | Optional. **Leave empty** to use the **current page URL** (correct per slug subdomain, e.g. `http://tasks.localhost:8080/`). Or a template with **`{slug}`** / **`{parentDomain}`** (e.g. `https://{slug}.apps.example.com/`). **Do not** put IdP wildcard patterns here (e.g. `http://*.localhost:8080/*`) — register those in Keycloak/Okta/Auth0 only. |
| `auth.autoLogin`   | `true` (default) redirects to IdP when there is no session; `false` shows an error instead.                                                                                                                                                                                                                                                               |

### Without authentication

Leave **`auth.enabled`** as **`false`** to load the embed without OIDC or a token exchange call (the shell does not call **`tokenEndpoint`** when auth is off, even if the URL is set). You can still pass a dev JWT with **`?token=`** on the URL.

## Redirect URIs (all providers)

Register **every host** users open, including each slug subdomain:

| Environment | Example redirect URI              |
| ----------- | --------------------------------- |
| Local       | `http://capex.localhost:8080/`    |
| Production  | `https://capex.apps.example.com/` |

Use a **wildcard** where your IdP allows it (**Auth0** / **Okta** often support `https://*.apps.example.com`). **Keycloak does not match subdomain host wildcards** — register **exact** URIs per slug (e.g. `https://capex.apps.example.com/*` and `https://capex.apps.example.com/`).

**Sign-out / CORS:** Add the same origins to allowed logout URLs and CORS / trusted origins in the IdP console.

---

## Okta

1. **Applications** → **Create App Integration** → **OIDC** → **Single-Page Application**.
2. **Grant types:** Authorization Code, Refresh Token.
3. **Sign-in redirect URIs:** your shell URLs (see table above).
4. **Trusted Origins:** same base URLs for CORS.
5. Copy **Client ID**.
6. **Issuer:** `https://{yourOktaDomain}/oauth2/default` (or your custom authorization server).
7. **Audience:** usually `api://default` (must match an access token audience Okta issues for the SPA).

**`public/config.json`:**

```json
"tokenEndpoint": "https://YOUR_API.execute-api.REGION.amazonaws.com/oauth2/token",
"auth": {
  "enabled": true,
  "provider": "okta",
  "clientId": "0oa...",
  "issuer": "https://dev-12345.okta.com/oauth2/default",
  "audience": "api://default",
  "scopes": ["openid", "profile", "email"]
}
```

**Lambda `sam deploy`:** `IdpProvider=okta`, `OidcIssuer` = same issuer, `OidcAudience=api://default`.

More detail: [Okta SPA setup](https://developer.okta.com/docs/guides/sign-into-spa-redirect/react/main/) and the **superblocks-okta-embedded-app** sample in this repository (React + the same Lambda pattern).

---

## Auth0

1. **Applications** → **Create Application** → **Single Page Application**.
2. **Allowed Callback URLs:** `http://*.localhost:8080`, `https://*.apps.example.com` (adjust to your domain).
3. **Allowed Logout URLs** and **Allowed Web Origins:** same patterns.
4. If you use an **API** for access tokens, create it under **Applications → APIs** and note the **Identifier** (this is the **audience**).
5. **Issuer:** `https://YOUR_TENANT.us.auth0.com/` (include trailing slash in Auth0 docs; this sample trims trailing slashes).

**`public/config.json`:**

```json
"auth": {
  "enabled": true,
  "provider": "auth0",
  "clientId": "YOUR_CLIENT_ID",
  "issuer": "https://YOUR_TENANT.us.auth0.com",
  "audience": "https://your-api-identifier",
  "scopes": ["openid", "profile", "email"]
}
```

**Lambda:** `IdpProvider=auth0`, `OidcIssuer` = tenant issuer, `OidcAudience` = API identifier.

---

## Keycloak

[Keycloak](https://www.keycloak.org/) is a self-hosted OIDC provider that fits this sample (public SPA + authorization code + PKCE).

For **local Docker Keycloak** while developing, see **[keycloak-local.md](keycloak-local.md)** (optional; not required for production).

1. Create or select a **realm** (for example `embed`).
2. **Clients** → **Create client**:
   - **Client type:** OpenID Connect
   - **Client ID:** e.g. `embed-shell`
   - **Client authentication:** **Off** (public SPA)
   - **Standard flow:** enabled (authorization code)
   - **PKCE:** S256 (enabled for public clients in recent Keycloak versions)
3. **Valid redirect URIs:** **one pair per slug** in `apps.json`, for example `http://tasks.localhost:8080/*` **and** `http://tasks.localhost:8080/` (local) or `https://capex.apps.example.com/*` **and** `https://capex.apps.example.com/` (production). Do **not** use `http://*.localhost:8080/*` — Keycloak rejects the shell’s real `redirect_uri`.
4. **Valid post logout redirect URIs** and **Web origins:** same exact hosts per slug, or **`+`** for web origins.
5. **Issuer:** `https://KEYCLOAK_HOST/realms/REALM_NAME`  
   Confirm with `https://KEYCLOAK_HOST/realms/REALM_NAME/.well-known/openid-configuration`.
6. **Audience:** after one login, decode the access token at [jwt.io](https://jwt.io). Set **`auth.audience`** and Lambda **`OidcAudience`** to the `aud` claim (often the **client id**). If there is no `aud`, clear **`audience`** in config and set Lambda **`OidcAudience`** to empty.

**`public/config.json`:**

```json
"tokenEndpoint": "http://localhost:3001/oauth2/token",
"auth": {
  "enabled": true,
  "provider": "keycloak",
  "clientId": "embed-shell",
  "issuer": "https://keycloak.example.com/realms/embed",
  "audience": "embed-shell",
  "scopes": ["openid", "profile", "email"],
  "redirectUri": "",
  "autoLogin": true
}
```

**`lambda/env.local.json`** (and **`sam deploy`**) — same issuer/audience:

```json
"IDP_PROVIDER": "keycloak",
"OIDC_ISSUER": "https://keycloak.example.com/realms/embed",
"OIDC_AUDIENCE": "embed-shell"
```

**Lambda:** `IdpProvider=keycloak`, `OidcIssuer` = realm issuer URL (must match **`auth.issuer`** exactly).

More detail: [Keycloak securing apps — OIDC](https://www.keycloak.org/docs/latest/securing_apps/index.html#_oidc).

---

## Align frontend and Lambda

| Must match       | `public/config.json` | Lambda (`sam deploy`) |
| ---------------- | -------------------- | --------------------- |
| Issuer           | `auth.issuer`        | `OidcIssuer`          |
| Audience         | `auth.audience`      | `OidcAudience`        |
| Superblocks host | `superblocksBaseUrl` | `SuperblocksUrl`      |

After changing **`config.json`**, re-sync to S3 and invalidate CloudFront ([deploy-s3-cloudfront.md](deploy-s3-cloudfront.md) Part 2).

## Troubleshooting

| Symptom                                 | Check                                                                                                                                                                                                            |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Redirect loop or `invalid_redirect_uri` | **Keycloak:** add exact `http://<slug>.localhost:8080/*` + `/` per slug (see console log on sign-in). **Auth0/Okta:** wildcard or per-slug URLs. Open **`http://<slug>.localhost:8080/`**, not bare `localhost`. |
| `tokenEndpoint` 401 / 403               | Access token expired; audience/issuer mismatch between IdP, `config.json`, and Lambda.                                                                                                                           |
| CORS error on `tokenEndpoint`           | API Gateway CORS allows `authorization` header (included in SAM template).                                                                                                                                       |
| Embed blank after login                 | Superblocks **allowed embedding origins** include your shell origin; embed access token secret is valid.                                                                                                         |
| `audience` / JWT verify failed          | Decode access token; set Lambda `OidcAudience` to the `aud` value (Keycloak often uses the client id).                                                                                                           |
