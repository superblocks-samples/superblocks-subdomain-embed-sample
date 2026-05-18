# Local Keycloak for testing

Optional guide for running **Keycloak in Docker** on your machine while developing this sample. Most deployments use an existing Keycloak (or another IdP) in a shared environment — see **[authentication.md](authentication.md#keycloak)** for production-style setup.

**Prerequisites:** [Docker](https://docs.docker.com/get-docker/), this sample’s [Lambda local setup](deploy-lambda.md#5-local-development), and **`public/apps.json`** with at least one slug.

---

## 1. Start Keycloak (dev mode)

Use host port **8180** so Keycloak does not conflict with `npx serve public -l 8080`.

```bash
docker run --name keycloak-embed -p 8180:8080 \
  -e KC_BOOTSTRAP_ADMIN_USERNAME=admin \
  -e KC_BOOTSTRAP_ADMIN_PASSWORD=admin \
  quay.io/keycloak/keycloak:latest \
  start-dev
```

Wait until the log shows the server started. Admin console: **http://localhost:8180** (user `admin` / password `admin`).

---

## 2. Create realm `embed`

- Top-left realm menu → **Create realm**
- **Realm name:** `embed` → **Create**

---

## 3. Create test user

- **Users** → **Create new user** → username e.g. `demo` → **Create**
- **Credentials** tab → **Set password** (turn off **Temporary** for local dev) → **Save**

---

## 4. Create client `embed-shell`

- **Clients** → **Create client**
- **General:** Client type **OpenID Connect**, Client ID **`embed-shell`** → **Next**
- **Capability config:** **Client authentication** = **Off**, **Standard flow** = **On** → **Next**
- **Login settings:** add **one exact redirect URI per slug** in `public/apps.json` (Keycloak does **not** treat `http://*.localhost:8080/*` as a subdomain wildcard — that pattern will not match `http://tasks.localhost:8080/`).
  - For slug **`tasks`:**  
    `http://tasks.localhost:8080/*`  
    `http://tasks.localhost:8080/`
  - Repeat for every other slug (e.g. `capex` → `http://capex.localhost:8080/*` and `http://capex.localhost:8080/`).
  - **Valid post logout redirect URIs:** same list as above (or `+` if your Keycloak version allows it on logout URIs).
  - **Web origins:** `+` (or list each `http://<slug>.localhost:8080`).
- **Save**

---

## 5. Confirm issuer

Open in a browser (should return JSON):

`http://localhost:8180/realms/embed/.well-known/openid-configuration`

Use **`http://localhost:8180/realms/embed`** as **`auth.issuer`** and **`OIDC_ISSUER`** (no trailing slash).

---

## 6. Wire this sample

**`public/config.json`:**

```json
"tokenEndpoint": "http://localhost:3001/oauth2/token",
"auth": {
  "enabled": true,
  "provider": "keycloak",
  "clientId": "embed-shell",
  "issuer": "http://localhost:8180/realms/embed",
  "audience": "embed-shell",
  "scopes": ["openid", "profile", "email"],
  "redirectUri": ""
}
```

Leave **`redirectUri`** empty so the shell uses the **exact URL** for each slug (e.g. `http://tasks.localhost:8080/`). Do not copy the Keycloak wildcard into `config.json`.

**`lambda/env.local.json`** — same **`OIDC_ISSUER`**, **`OIDC_AUDIENCE": ""`** (Keycloak access tokens often use `aud: account`, not the client id), plus your Superblocks embed token (`SUPERBLOCKS_EMBED_ACCESS_TOKEN`).

---

## 7. Run everything

```bash
# Terminal 1 — token exchange (from repo root; Node on host, not SAM)
cd superblocks-subdomain-embed-sample/lambda && npm run start:local

# Terminal 2 — static shell
cd superblocks-subdomain-embed-sample && npx --yes serve public -l 8080
```

Or from the repo root: **`npm start`** (runs both).

Open **`http://tasks.localhost:8080/`** (replace `tasks` with a key from `public/apps.json`). You should redirect to Keycloak, sign in as `demo`, then return to the embed shell.

---

## Stop Keycloak

```bash
docker stop keycloak-embed && docker rm keycloak-embed
```

---

## Troubleshooting

| Symptom | Check |
| ------- | ----- |
| `invalid_redirect_uri` | Open the browser console on `http://<slug>.localhost:8080/` — the shell logs the exact `redirect_uri` to register. Add **`http://<slug>.localhost:8080/*`** and **`http://<slug>.localhost:8080/`** for that slug in **embed-shell → Valid redirect URIs**. Do **not** rely on `http://*.localhost:8080/*`; Keycloak will reject it. Use **`http://tasks.localhost:8080/`** in the address bar, not bare `http://localhost:8080/`. |
| Port conflict on 8080 | Keycloak container listens on 8080 internally; map host **8180** as above. Static shell stays on **8080**. |
| `audience` / JWT verify failed on Lambda | Decode the access token at [jwt.io](https://jwt.io); Keycloak `aud` is often **`account`** — set **`OIDC_AUDIENCE`** in **`env.local.json`** to that value (or `""`), not necessarily `embed-shell`. |
| HTTP **502** on token exchange | SAM CLI / expired **AWS SSO** — use **`npm run start:local`** (or root **`npm start`**), not **`sam:local`**. See [deploy-lambda.md § Local troubleshooting](deploy-lambda.md#local-troubleshooting). |
| Shell warns about `127.0.0.1` | Use **`http://<slug>.localhost:8080/`**, not numeric loopback. |

See also **[authentication.md](authentication.md#troubleshooting)** for Lambda and embed issues.
