# Superblocks subdomain embed sample

## What this demonstrates

If you embed **several Superblocks apps** behind your own domain, you may want a **clear URL per app** (for example `https://capex.apps.yourcompany.com` and `https://hr.apps.yourcompany.com`) without spinning up a new static site for every application.

This sample does that with **one page** plus JSON config. The browser takes the **subdomain**, looks up the Superblocks **application ID**, and loads the app with the [Embed SDK](https://prod-cdn.superblocks.com/packages/@superblocksteam/embed@latest/embed.bundle.js). Adding an app is mostly **editing the map** and **DNS**, not a new repo. The README walks through **S3 + CloudFront** so you can use **wildcard TLS** for `*.apps.yourcompany.com`.

It fits well when **bookmarkable links per app** and **one shared deployment** matter. If you only embed **one** app, or your product already uses **path-based routing** (such as `/apps/:id` in a SPA), subdomain routing may be more than you need.

## Quick start (local)

1. Clone this repository and `cd superblocks-subdomain-embed-sample`.

2. Copy the app map template, then set real Superblocks application UUIDs:

   ```bash
   cp public/apps.json.example public/apps.json
   ```

3. Edit `public/config.json` (a starter file is committed for local dev): set **`parentDomain`** to the host you will use in the browser (`apps.local.test` matches the default). For a clean production-shaped file, start from `public/config.json.example` instead.

4. Edit `public/apps.json`: map each slug to a Superblocks **application ID** from your workspace.

5. Map hostnames to your machine (example):

   ```text
   127.0.0.1  capex.apps.local.test
   127.0.0.1  hr.apps.local.test
   ```

6. Serve the `public/` directory over HTTP (any static server). Example:

   ```bash
   npx --yes serve public -l 8080
   ```

7. Open `http://capex.apps.local.test:8080/` (or `hr.apps.local.test`) and confirm the correct app loads.

### Development-only token in the URL

For local testing you may pass `?token=<jwt>` on the query string. **Do not use this in production** (tokens leak via logs, referrers, and browser history). In production, use a **`tokenEndpoint`** (see below) or another server-driven flow.

## Configuration

### `public/config.json`

| Field | Description |
|--------|-------------|
| `parentDomain` | Host that all app URLs share, for example `apps.example.com`. The page must be served at `https://<slug>.<parentDomain>/`. |
| `superblocksBaseUrl` | Superblocks host, typically `https://app.superblocks.com` (or your regional / dedicated URL). |
| `embedPath` | Usually `/embed/applications` (classic embed) or `/code-mode/embed/applications` for Code Mode apps. |
| `tokenEndpoint` | Optional HTTPS URL. If set, the shell `POST`s JSON `{ "slug": "<slug>" }` and expects `{ "token": "<jwt>" }`. |
| `tokenEndpointCredentials` | `"omit"` (default) or `"include"` if your token API uses cookies on another path. |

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

## Superblocks workspace settings

1. In the Superblocks UI, register your embedding **origins** (allowed parent pages). Add each concrete origin you use, for example `https://capex.apps.example.com` and `https://hr.apps.example.com`, or whatever your product supports for wildcard-style entries such as `https://*.apps.example.com`.

2. Confirm your **embed path** and **Superblocks base URL** in `config.json` match how your organization hosts apps (production vs preview, Code Mode path, and so on).

3. Ensure your backend issues **embed tokens** with the claims Superblocks expects for your integration (see Superblocks documentation for embedded authentication).

## Production architecture (S3 + CloudFront)

S3 website hosting alone does not give you **TLS on arbitrary subdomains** from one bucket. The usual pattern:

1. **Private S3 bucket** holding `index.html`, `config.json`, `apps.json`, and any other static assets.
2. **CloudFront distribution** in front of S3 using **Origin Access Control (OAC)** so the bucket is not public.
3. **ACM certificate in `us-east-1`** attached to CloudFront for `*.apps.example.com` and optionally `apps.example.com`.
4. **DNS** pointing `*.apps.example.com` (and apex if needed) at the CloudFront distribution.

Deploy from the repo root:

```bash
aws s3 sync public/ s3://YOUR_BUCKET_NAME/ --delete
aws cloudfront create-invalidation --distribution-id YOUR_DIST_ID --paths "/*"
```

## DNS checklist (provider-agnostic)

1. **Pick a parent host** for all embedded apps, for example `apps.example.com`, so URLs look like `https://capex.apps.example.com/`. This avoids colliding with your corporate apex or `www`.

2. **Wildcard record**: `*.apps.example.com` → your **CloudFront domain** (CNAME to `dxxxx.cloudfront.net`) or, on Route 53, an **Alias A/AAAA** to the distribution.

3. **Optional apex** `apps.example.com`: same CloudFront target for a small landing page or documentation (your `index.html` already explains “use a slug subdomain” when opened on the bare parent host).

4. **ACM (us-east-1 only for CloudFront)**: Request a certificate for `*.apps.example.com` (and `apps.example.com` if you use apex). Complete **DNS validation** by adding the CNAME records ACM shows you.

5. **CloudFront**: Add **Alternate domain names (CNAMEs)** matching the certificate; attach the ACM cert; set **Default root object** to `index.html`; use **S3 origin with OAC**. Optionally map **403/404** to `/index.html` if you add client routes later.

## Optional Terraform

The [`terraform/`](terraform/) directory defines a minimal **private S3 bucket**, **Origin Access Control**, and **CloudFront distribution** wired for static files from `../public/`.

1. Request an **ACM certificate in `us-east-1` (N. Virginia)** for the hostnames you will put on CloudFront (for example `*.apps.example.com` and, if needed, `apps.example.com` as a separate SAN). Complete DNS validation.

2. From `terraform/`:

   ```bash
   terraform init
   cp terraform.tfvars.example terraform.tfvars
   # Edit terraform.tfvars: set acm_certificate_arn and cloudfront_aliases
   terraform apply
   ```

3. From the **repository root** (parent of `terraform/`), sync the site and invalidate the cache:

   ```bash
   aws s3 sync public/ "s3://$(terraform -chdir=terraform output -raw s3_bucket_id)/" --delete
   aws cloudfront create-invalidation --distribution-id "$(terraform -chdir=terraform output -raw cloudfront_distribution_id)" --paths "/*"
   ```

Commit the generated [`.terraform.lock.hcl`](terraform/.terraform.lock.hcl) so teammates resolve the same provider versions. Do not commit `terraform.tfvars` (it may contain account-specific values).

## Behavior notes

- Opening **`https://apps.example.com/`** (apex of `parentDomain`) shows a message: use a slug subdomain.
- Opening **`https://www.apps.example.com/`** is rejected the same way (`www` is not an app slug).
- Unknown slug → clear **Unknown app subdomain** error if the slug is missing from `apps.json`.

## References

- Similar vanilla embed pattern: [superblocks-databricks-app `public/embed.html`](https://github.com/superblocks-samples/superblocks-databricks-app/blob/main/public/embed.html)
- Embed URL shapes (production vs preview, embed path): compare the `getEmbedUrl` logic in the Superblocks embed tester HTML/JS you use internally for QA.
