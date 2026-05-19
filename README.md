# Superblocks subdomain embed sample

## What this demonstrates

If you embed **several Superblocks apps** behind your own domain, you may want a **clear URL per app** (for example `https://capex.apps.yourcompany.com` and `https://hr.apps.yourcompany.com`) without spinning up a new static site for every application.

This sample does that with **one page** plus JSON config. The browser takes the **subdomain**, looks up the Superblocks **application ID**, and loads the app with the [Embed SDK](https://prod-cdn.superblocks.com/packages/@superblocksteam/embed@latest/embed.bundle.js). To add an app, you just need to **edit the map** and update **DNS**, not create a new repo/deployment. For **production**, use **S3 + CloudFront**; full **step-by-step AWS CLI** setup (including what each piece does) is in **[docs/deploy-s3-cloudfront.md](docs/deploy-s3-cloudfront.md)**.

It fits well when **bookmarkable links per app** and **one shared deployment** matter. If you only embed **one** app, this subdomain routing may be more than you need.

## Quick start (local)

From the **repository root** (`superblocks-subdomain-embed-sample/`):

1. **Copy the example config files.**

   ```bash
   cp public/config.json.example public/config.json
   cp public/apps.json.example public/apps.json
   ```

2. **Edit the JSON.** In `public/config.json` set `parentDomain`, `superblocksBaseUrl`, and `embedPath` (see [Configuration](#configuration)). In `public/apps.json` map each slug (subdomain label) to a Superblocks application UUID.

3. **Start the static shell** and open an app:

   ```bash
   npm run start:static
   ```

   Open `http://<slug>.localhost:8080/` (e.g. `http://capex.localhost:8080/`). For bare `http://localhost:8080/`, set **`"slugRouting": "index"`** in `config.json` (see [Configuration](#configuration)). Do not use `127.0.0.1`.

   **npm scripts** (defined in `package.json`):

   | Command                | What it runs                                                                                          |
   | ---------------------- | ----------------------------------------------------------------------------------------------------- |
   | `npm run start:static` | Static site on port **8080** (`public/`)                                                              |
   | `npm run start:lambda` | Token exchange API on port **3001** (`lambda/local-api.js`; requires `cd lambda && npm install` once) |
   | `npm start`            | Both of the above (for OIDC auth testing)                                                             |

   If a **direct link** to an in-app route (e.g. `/reports/summary`) returns **404** for the document request, use SPA fallback: `npx --yes serve -s public -l 8080` instead of `start:static`, or see [Troubleshooting](#troubleshooting).

   **With OIDC + Lambda:** set **`"tokenEndpoint": "http://localhost:3001/oauth2/token"`** in `public/config.json`, enable **`auth`**, copy and edit `lambda/env.local.json`, then run **`npm start`**. See [Optional authentication](#optional-authentication-lambda--oidc) and, for local Keycloak, **[docs/keycloak-local.md](docs/keycloak-local.md)**.

   **AWS:** first-time infrastructure is in **[docs/deploy-s3-cloudfront.md](docs/deploy-s3-cloudfront.md)**; ongoing uploads use [Deploying updates](#deploying-updates-after-setup) under [Production](#production-architecture-s3-cloudfront).

## Configuration

### `public/config.json`

| Field                      | Description                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parentDomain`             | Parent host for production URLs, for example `apps.example.com` (`https://<slug>.<parentDomain>/`). Must be a DNS name **you** publish (wildcard + CloudFront alternate domain names — see deploy guide); **do not** set this to **`xxxx.cloudfront.net`** — subdomains like **`slug.dxxxx.cloudfront.net`** are not valid DNS names on AWS. Local `***.localhost`\*\* URLs do not change this field; slug detection uses the hostname automatically. |
| `slugRouting`              | **`"strict"`** (default): require an app subdomain (`https://capex.apps.example.com/`, `http://tasks.localhost:8080/`); bare apex / `localhost` shows “Wrong address”. **`"index"`**: on hosts without a slug (apex `parentDomain`, bare `localhost`, `127.0.0.1`), embed the **first** entry in `apps.json` (JSON key order). |
| `superblocksBaseUrl`       | Superblocks host, typically `https://app.superblocks.com` (or your regional / dedicated URL).                                                                                                                                                                                                                                                                                                                                                         |
| `embedPath`                | Usually `/embed/applications` (classic embed) or `/code-mode/embed/applications` for Code Mode apps.                                                                                                                                                                                                                                                                                                                                                  |
| `tokenEndpoint`            | Token exchange URL (used only when **`auth.enabled`** is **`true`**). **Local dev:** `http://localhost:3001/oauth2/token`. **Production:** SAM **`AuthEndpoint`**. Ignored when auth is off — use **`?token=`** for dev JWTs instead. With auth on, the shell `POST`s `{ "slug", "id_token" }` and `Authorization: Bearer <IdP access token>`; expects `{ "access_token" }`. |
| `tokenEndpointCredentials` | `"omit"` (default) or `"include"` if your token API uses cookies on another path.                                                                                                                                                                                                                                                                                                                                                                     |
| `auth`                     | Optional OIDC settings when using the Lambda: **`enabled`**, **`provider`** (`okta` \| `auth0` \| `keycloak`), **`clientId`**, **`issuer`**, **`audience`**, **`scopes`**, **`redirectUri`** (empty = current slug URL; see [authentication.md](docs/authentication.md)), **`autoLogin`**. Copy from **`public/config.json.example`**.                                                                                                                |

### Optional authentication (Lambda + OIDC)

To require sign-in before the embed loads:

1. Register a **SPA** in **Okta**, **Auth0**, or **Keycloak** — **[docs/authentication.md](docs/authentication.md)**.
2. Deploy the token Lambda — **[docs/deploy-lambda.md](docs/deploy-lambda.md)**.
3. Set **`tokenEndpoint`** and **`auth.enabled: true`** in **`public/config.json`** (issuer/audience must match the Lambda parameters).

**Local dev** (after [Quick start](#quick-start-local) steps 1–2):

In **`public/config.json`**, point **`tokenEndpoint`** at the local token API (port **3001**, path **`/oauth2/token`**):

```json
"tokenEndpoint": "http://localhost:3001/oauth2/token",
"auth": {
  "enabled": true,
  "provider": "okta",
  "clientId": "0oaXXXXXXXXXXXXXXX",
  "issuer": "https://dev-12345.okta.com/oauth2/default",
  "audience": "api://default",
  "scopes": ["openid", "profile", "email"],
  "redirectUri": "",
  "autoLogin": true
}
```

Then:

```bash
cp lambda/env.local.json.example lambda/env.local.json
# edit auth.* in public/config.json and OIDC_* / SUPERBLOCKS_* in lambda/env.local.json
cd lambda && npm install   # first time only
cd .. && npm start
```

`npm start` runs **`start:static`** (port 8080) and **`start:lambda`** (port 3001) together. Open **`http://<slug>.localhost:8080/`** (not `127.0.0.1`). The shell redirects to your IdP, then calls the token exchange, then mounts the embed. If **`POST /oauth2/token`** returns **502**, stop **`npm start`** and restart — the default server is **`local-api.js`**, not SAM (see [deploy-lambda.md](docs/deploy-lambda.md#local-troubleshooting)).

Without auth, leave **`auth.enabled`** false (the shell will not call **`tokenEndpoint`** even if it is set). Use **`?token=`** for quick tests — dev only.

### `public/apps.json`

JSON object: keys are **slugs** (first subdomain label), values are Superblocks **application IDs** (UUID strings).

Example:

```json
{
  "capex": "55d57d0b-9c59-485a-a3f4-73da771c72ef",
  "hr": "66e68e1c-0a6a-596b-b4g5-84eb882c83fg"
}
```

`public/apps.json` is listed in `.gitignore` so you can keep environment-specific maps out of git if you prefer.

## Production architecture (S3 + CloudFront)

S3 website hosting alone does not give you **TLS on arbitrary subdomains** from one bucket. The usual pattern:

1. **Private S3 bucket** holding `index.html`, `config.json`, `apps.json`, and any other static assets.
2. **CloudFront distribution** in front of S3 using **Origin Access Control (OAC)** so the bucket is not public.
3. **ACM certificate in `us-east-1`** attached to CloudFront for `*.apps.example.com` and optionally `apps.example.com`.
4. **DNS** pointing `*.apps.example.com` (and apex if needed) at the CloudFront distribution.

**First-time AWS setup** (S3 bucket, OAC, CloudFront, bucket policy, DNS, optional custom domain and SPA error responses): **[docs/deploy-s3-cloudfront.md](docs/deploy-s3-cloudfront.md)**. Copy **`deploy/.env.example`** to **`deploy/.env`**, fill in **`BUCKET_NAME`** / **`AWS_REGION`**, then follow the guide until **`DISTRIBUTION_ID`** and **`DISTRIBUTION_DOMAIN`** are saved in **`deploy/.env`**.

### Deploying updates (after setup)

Do this **whenever** you change files under **`public/`** (including **`config.json`** or **`apps.json`**). You need **`BUCKET_NAME`**, **`DISTRIBUTION_ID`**, and **`AWS_REGION`** in **`deploy/.env`** (see **`deploy/.env.example`**). If you use a named profile, set **`AWS_PROFILE`** there too; for IAM Identity Center / SSO, run **`aws sso login`** when your session has expired.

From the **repository root**:

```bash
cd superblocks-subdomain-embed-sample
set -a && source deploy/.env && set +a
aws s3 sync public/ "s3://${BUCKET_NAME}/" --delete
aws cloudfront create-invalidation \
  --distribution-id "${DISTRIBUTION_ID}" \
  --paths "/*"
```

**`--delete`** removes S3 objects that no longer exist locally so the bucket mirrors **`public/`**; drop that flag if you intentionally keep extra keys in the bucket. Invalidation usually finishes within a few minutes; hard-refresh or wait if you still see old HTML or JSON.

More detail and troubleshooting: [Part 2 — Deploy and re-deploy the app files](docs/deploy-s3-cloudfront.md#part-2-deploy-and-re-deploy-the-app-files).

## DNS checklist (provider-agnostic)

1. **Pick a parent host** for all embedded apps, for example `apps.example.com`, so URLs look like `https://capex.apps.example.com/`. This avoids colliding with your corporate apex or `www`.
2. **Wildcard record**: `*.apps.example.com` → your **CloudFront domain** (CNAME to `dxxxx.cloudfront.net`) or, on Route 53, an **Alias A/AAAA** to the distribution.
3. **Optional apex** `apps.example.com`: same CloudFront target; set **`slugRouting": "index"`** if the bare parent host should embed the first app in `apps.json` (default **`strict`** shows a hint to use a slug subdomain).
4. **ACM (us-east-1 only for CloudFront)**: Request a certificate for `*.apps.example.com` (and `apps.example.com` if you use apex). Complete **DNS validation** by adding the CNAME records ACM shows you.
5. **CloudFront**: Add **Alternate domain names (CNAMEs)** matching the certificate; attach the ACM cert; set **Default root object** to `index.html`; use **S3 origin with OAC**. Optionally map **403/404** to `/index.html` if you add client routes later. Step-by-step for attach + SPA responses is in **[docs/deploy-s3-cloudfront.md](docs/deploy-s3-cloudfront.md)**.

## Behavior notes

- With **`slugRouting": "strict"`** (default), open `https://<slug>.apps.example.com/` (or `http://<slug>.localhost:8080/` locally). With **`"index"`**, apex / bare `localhost` loads the first app in `apps.json`.
- Opening `https://www.apps.example.com/` is rejected the same way (`www` is not an app slug).
- Unknown / unmapped slug → a **client-side 404** page (the static file may still return HTTP 200 unless you add an edge rule for real 404 status codes).
- **URL sync**: The **parent** address bar uses **pathname + query** only (no `/#/`). The iframe **`src`** is `…/applications/<appId>` plus the same **pathname + in-app query** as the parent (for example `…/1234/page1`). Host-driven navigation uses **`navigate_to`** with that same path shape. **`onNavigation`** payloads may still put client routes in the URL **hash**; the shell reads **hash** first, then falls back to pathname/tail parsing, and strips known embed URL prefixes when needed. Internal iframe params (`embed_id`, `embed_mode`) are not copied to the parent. **`?token=`** is parent-only: it stays on the parent URL when present but is **not** part of the in-app route string. A legacy **`#/…`** hash in the parent URL is **replaced once** with a pathname on load (still requires SPA fallback on the server).

## Troubleshooting

### Cannot open the site (connection refused, timeout)

Usually the static server is **not running**, the URL uses the **wrong port** (for example omitting **`:8080`** when `serve` was started with `-l 8080`), or a **firewall** blocks the port. Confirm the process is listening and the URL matches the **host and port** you configured.

### HTTP 404 when opening a link to an in-app route

A **bookmark or refresh** on a URL like `/some/nested/path` (whatever routes your multi-page Superblocks app uses) issues a normal **GET** for that path on **your** static host. If there is no real file there and no **SPA fallback** to `index.html`, the browser gets **404 before any JavaScript runs**—that is a hosting issue, not the Superblocks embed SDK. Locally: run **`serve`** from **`superblocks-subdomain-embed-sample`** with **`public/serve.json`** present (see quick start) or use **`serve -s public`**. In production, map **403/404 → `/index.html`** at CloudFront ([docs/deploy-s3-cloudfront.md](docs/deploy-s3-cloudfront.md) Part 4). Confirm **`/config.json`** and **`/apps.json`** return **200** (the shell uses **root-relative** URLs so they still resolve when the address bar shows an in-app path, not only `/`).

### Shell loads but the Superblocks app looks blank

1. **Console**: **`onAppLoaded` only means the SDK is ready** — the iframe can still be empty (0×0 size, missing JWT, or blocked origin). Look for **`Mounting embed with token`**, **`Iframe document loaded`**, and any **`Authentication error`**. Find **`[Superblocks Embed] App URL:`**, open that URL in a new tab — it should load your app context (not 404). After the embed mounts, confirm the iframe **document** request in the Network tab (filter **Doc**, not only Fetch/XHR). If it never appears, the SDK did not create an iframe, often because **`src`** is invalid (see the next item).
2. **Network**: The embedded app loads as a **document** navigation to your Superblocks host, not a **Fetch/XHR**. In DevTools, set the filter to **All** (not only **Fetch/XHR**), then search for your Superblocks host. If there is no document request, check the console for **`src is not a valid superblocks embed url`**. Valid embed URLs include **`/embed/applications/`** in the path; **Code Mode** uses **`/code-mode/embed/applications/…`**.
3. **HTTP errors (4xx/5xx)** on the iframe document usually mean a wrong **`embedPath`** or **application ID**, or the **parent origin** is not listed under allowed embedding origins in Superblocks.
4. **Authentication**: Many apps need a **JWT**. This sample supports a **`?token=`** query parameter for quick tests and **`tokenEndpoint`** in `public/config.json` to fetch a token at runtime. Without a valid token, the iframe can stay empty even when the shell shows no JavaScript error.
5. **`embedPath` in `public/config.json`**: Use **`/code-mode/embed/applications`** for Code Mode apps and **`/embed/applications`** for classic apps.
6. **Hostname / slug resolution**: For typical local testing, use **`http://<slug>.localhost:<port>/`**. If you open the shell on **`127.0.0.1`** or **`[::1]`**, the page warns you to switch to **`*.localhost`** (cookies and embed behavior often require it). In production, use **`https://<slug>.<parentDomain>/`**. A **wrong address** message means the hostname does not match **`*.parentDomain`** — update **`parentDomain`** or browse the URL shape your deployment expects.

## References

- [Deploy to Amazon S3 + CloudFront](docs/deploy-s3-cloudfront.md) (AWS CLI walkthrough for this sample)
- [Authentication (Okta, Auth0, Keycloak)](docs/authentication.md)
- [Deploy token exchange Lambda](docs/deploy-lambda.md)
- [Local Keycloak (optional, for testing)](docs/keycloak-local.md)
- [Embedded applications](https://docs.superblocks.com/hosting/embedded-apps/overview)
- [Embedded app quickstart](https://docs.superblocks.com/hosting/embedded-apps/quickstart)
- [Authenticating embedded users](https://docs.superblocks.com/hosting/embedded-apps/authentication)
- [Interactive embedding](https://docs.superblocks.com/hosting/embedded-apps/interactivity)
