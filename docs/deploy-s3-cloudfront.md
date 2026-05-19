# Deploying the static site to Amazon S3 + CloudFront

This guide walks you from **zero** to a **live** Superblocks subdomain embed shell on AWS, using only the **AWS CLI** and (for some optional steps) the **AWS Management Console**. It matches the depth of the other samples in this repo: copy commands in order, read what each step does, and verify before moving on.

For **local development** (no AWS), see the [Quick start](../README.md#quick-start-local) in the README.

---

## What you are building (in plain terms)


| Piece                           | What it is                                                                                          | Why this sample uses it                                                                                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Amazon S3**                   | Object storage (“a hard drive in the cloud” accessed by key/path).                                  | Holds `index.html`, `config.json`, `apps.json`, and other static files from the `public/` folder.                                                                                                                 |
| **Amazon CloudFront**           | A **CDN**: copies of your files are served from AWS edge locations closer to users, with **HTTPS**. | Sits **in front of** S3 so you get TLS and a stable hostname (`xxxx.cloudfront.net` or your own domain). S3 **website hosting alone** does not give you HTTPS on arbitrary paths the way you need for production. |
| **Origin Access Control (OAC)** | A CloudFront ↔ S3 trust link.                                                                       | Keeps the bucket **private** (no public “anyone can list/read” bucket). Only **your** CloudFront distribution may read objects via a **bucket policy**.                                                           |
| **ACM (optional)**              | **AWS Certificate Manager** — TLS certificates.                                                     | Needed if you use **your own domain** (e.g. `*.apps.example.com`) on CloudFront. Certificates used with CloudFront must be in **`us-east-1` (N. Virginia)**, even if the S3 bucket is elsewhere.                  |


**End state:** Users open `https://<slug>.<your-domain>/` (or the default `https://dxxxx.cloudfront.net/` while testing). The browser loads your `index.html` from CloudFront; that page fetches `config.json` and `apps.json` from the **same host** and embeds Superblocks.

---

## Prerequisites

1. **An AWS account** where you are allowed to create S3 buckets, CloudFront distributions, and (if you use custom domains) ACM certificates in `us-east-1`.
2. **AWS CLI v2** installed. Check:
  ```bash
   aws --version
  ```
   You should see something like `aws-cli/2.x.x`. Install or upgrade from [Installing the AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html).
3. **Working credentials in your terminal.** Either:
  - **Access keys** from IAM (`aws configure` and enter Access Key ID, Secret Access Key, default region), or  
  - **IAM Identity Center (SSO)** (see [Signing in with SSO](#signing-in-with-iam-identity-center-sso) below).
4. **Verify** you can call AWS:
  ```bash
   aws sts get-caller-identity
  ```
   You should see JSON with `Account`, `UserId` or `Arn`. If this fails, fix credentials before continuing.
5. **This repository cloned** and a terminal **cd**’d into `superblocks-subdomain-embed-sample` when commands say so.

---

## Configure `deploy/.env`

Infrastructure settings (bucket name, region, OAC name, and later CloudFront ids) live in **`deploy/.env`**. That file is **gitignored** so each developer or environment can have different values.

1. From the **repository root**:

   ```bash
   cd superblocks-subdomain-embed-sample
   cp deploy/.env.example deploy/.env
   ```

2. Edit **`deploy/.env`** with a text editor. At minimum set:
   - **`AWS_REGION`** — must match the region where you want the bucket (and the regional endpoint the CLI uses for S3; see troubleshooting if `create-bucket` fails).
   - **`BUCKET_NAME`** — globally unique across all AWS customers.
   - **`OAC_NAME`** — any short label (shown in the AWS console).

   Leave **`ORIGIN_ID`** and **`S3_ORIGIN_DOMAIN`** as-is unless you understand CloudFront origin naming; they are derived from **`BUCKET_NAME`** and **`AWS_REGION`** when the file is loaded.

3. **Load** the file into your current shell **before** running the `aws` commands in Part 1 and Part 2 (repeat in every new terminal window):

   ```bash
   set -a && source deploy/.env && set +a
   ```

   **`set -a`** causes every variable defined in `deploy/.env` to be **exported** automatically (equivalent to prefixing each line with `export`).

4. **Optional — named profile / SSO:** uncomment **`AWS_PROFILE=...`** in `deploy/.env`, then reload with the command above. Log in with **`aws sso login`** (or your org’s flow) before **`aws sts get-caller-identity`**.

5. **Sanity check:**

   ```bash
   echo "region=$AWS_REGION bucket=$BUCKET_NAME origin=$S3_ORIGIN_DOMAIN"
   ```

---

## How files in this repo map to AWS


| Path                                              | Role                                                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `public/index.html`                               | The shell UI + Superblocks Embed SDK. **Default root object** in CloudFront should be `index.html`.     |
| `public/config.json`                              | `parentDomain`, Superblocks URLs, optional `tokenEndpoint`. **Must** match production (see below).      |
| `public/apps.json`                                | Slug → Superblocks application ID map. **Must** be present in the bucket for the shell to resolve apps. |
| `aws/cloudfront-distribution-config.example.json` | **Template only.** Placeholders are **`REPLACEME_*`** strings; Step 1.6 maps each one to your shell / **`deploy/.env`** values. |


---

## Part 0: Prepare `public/` for production (before AWS)

Do this **once** (and again whenever you change domains or app list).

1. From the repo root, ensure you have real config files (not only the `.example` files):
  ```bash
   cd superblocks-subdomain-embed-sample
   cp -n public/config.json.example public/config.json 2>/dev/null || true
   cp -n public/apps.json.example public/apps.json 2>/dev/null || true
  ```
2. Edit **`public/config.json`**:
   - **`parentDomain`**: the hostname **suffix** you will use in production, e.g. `apps.example.com` (so real URLs look like `https://capex.apps.example.com/`).
   - **`superblocksBaseUrl`** and **`embedPath`**: must match your Superblocks deployment (see the main README configuration table).
3. Edit **`public/apps.json`**: each **key** is the **subdomain label** (e.g. `capex`); each **value** is the Superblocks **application UUID**.
4. **Optional:** run locally with `npx serve public` and confirm `http://<slug>.localhost:8080/` works before you pay for AWS traffic.

---

## Part 1: One-time infrastructure (S3, OAC, CloudFront, bucket policy)

These steps create infrastructure **once**. **`BUCKET_NAME`** and **`DISTRIBUTION_ID`** (after you create the distribution) should stay in **`deploy/.env`** so every future `aws s3 sync` uses the same values.

**Before each step below:** from the repo root, run:

```bash
set -a && source deploy/.env && set +a
```

### Step 1.1: Confirm `deploy/.env` is loaded

You should see the values you edited:

```bash
echo "region=$AWS_REGION bucket=$BUCKET_NAME origin_host=$S3_ORIGIN_DOMAIN"
```

If any line is empty, re-check **`deploy/.env`** and the **`set -a && source deploy/.env && set +a`** command.

---

### Step 1.2: Create the S3 bucket

S3 will hold your static files. New buckets are private by default; you will **not** turn on public website hosting.

Use the high-level **`s3 mb`** command so AWS applies the correct **location constraint** for your chosen **`AWS_REGION`** (this avoids **`IllegalLocationConstraintException`** when `s3api create-bucket` is easy to misconfigure):

```bash
aws s3 mb "s3://${BUCKET_NAME}" --region "${AWS_REGION}"
```

**Expected:** `make_bucket: ...` or similar success message.

**If you see `BucketAlreadyExists`:** change **`BUCKET_NAME`** in **`deploy/.env`**, reload with **`set -a && source deploy/.env && set +a`**, and run **`aws s3 mb`** again.

**If you still see `IllegalLocationConstraintException`:** your CLI is almost certainly talking to a **different region** than the one in **`deploy/.env`**. Fix by (a) ensuring every command uses **`--region "${AWS_REGION}"`** (as above), (b) removing a conflicting **`AWS_DEFAULT_REGION`** in the shell, or (c) aligning **`region`** in **`~/.aws/config`** for this profile with **`AWS_REGION`** in **`deploy/.env`**.

---

### Step 1.3: Block public access on the bucket (recommended)

This prevents accidental public ACLs or policies from exposing objects.

```bash
aws s3api put-public-access-block \
  --bucket "$BUCKET_NAME" \
  --public-access-block-configuration \
  "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"
```

**Expected:** no error output (exit code 0).

---

### Step 1.4: Create an Origin Access Control (OAC)

OAC lets CloudFront sign requests to S3 so **only** your distribution can read objects (once the bucket policy is added).

```bash
OAC_ID=$(aws cloudfront create-origin-access-control \
  --origin-access-control-config \
  "Name=${OAC_NAME},OriginAccessControlOriginType=s3,SigningBehavior=always,SigningProtocol=sigv4" \
  --query 'OriginAccessControl.Id' \
  --output text)

echo "OAC_ID=${OAC_ID}"
```

**Expected:** a line like `OAC_ID=E1234ABCDEFGHI` (alphanumeric).

**Persist it** in **`deploy/.env`** so later steps (and new terminal sessions) can read **`${OAC_ID}`** after you reload the file:

```bash
grep -q '^OAC_ID=' deploy/.env 2>/dev/null && sed -i.bak '/^OAC_ID=/d' deploy/.env
echo "OAC_ID=${OAC_ID}" >> deploy/.env
set -a && source deploy/.env && set +a
```

On **Linux**, if `sed -i.bak` is undesirable, use **`sed -i '/^OAC_ID=/d' deploy/.env`** instead of the **`sed -i.bak`** line. Then run **`set -a && source deploy/.env && set +a`** again.

---

### Step 1.5: Confirm the S3 origin hostname

**`S3_ORIGIN_DOMAIN`** (and **`ORIGIN_ID`**) are computed in **`deploy/.env`** from **`AWS_REGION`** and **`BUCKET_NAME`**. After any edit to those two fields, reload **`deploy/.env`**.

```bash
echo "$S3_ORIGIN_DOMAIN"
```

You should see something like `my-bucket.s3.us-east-1.amazonaws.com`.

---

### Step 1.6: Build the CloudFront distribution config from the template

1. **Copy** the example JSON to a temp file you can edit:

   ```bash
   cd superblocks-subdomain-embed-sample
   cp aws/cloudfront-distribution-config.example.json /tmp/cf-distribution.json
   ```

2. **Replace placeholders** using the table below. The template uses four literal tokens starting with **`REPLACEME_`**; all must be gone before **`create-distribution`** succeeds.

   | Token in JSON | What to put there | Where you get the value |
   | ------------- | ----------------- | ------------------------ |
   | **`REPLACEME_CALLER_REFERENCE`** | Any **string that has never been used** for a `create-distribution` call in this AWS account (AWS uses it for idempotency). | The **`sed`** blocks below set **`CALLER_REF="$(date +%s)-$(openssl rand -hex 4)"`**: Unix epoch seconds, a hyphen, then 8 random hex digits — together a unique value for this run. |
   | **`REPLACEME_ORIGIN_ID`** (appears **twice**: `Origins.Items[0].Id` and `DefaultCacheBehavior.TargetOriginId`) | The same **origin id** string in both places. | Shell / **`deploy/.env`**: **`ORIGIN_ID`** (default `S3-${BUCKET_NAME}`). |
   | **`REPLACEME_S3_ORIGIN_DOMAIN`** | The S3 **virtual-hosted–style** hostname for your bucket (no `https://`). | Shell / **`deploy/.env`**: **`S3_ORIGIN_DOMAIN`** (e.g. `my-bucket.s3.us-east-1.amazonaws.com`). |
   | **`REPLACEME_CLOUDFRONT_OAC_ID`** | The **Origin Access Control id** returned by AWS. | Shell / **`deploy/.env`**: **`OAC_ID`** from Step 1.4. |

   **macOS** (creates `/tmp/cf-distribution.json.bak`):

   ```bash
   CALLER_REF="$(date +%s)-$(openssl rand -hex 4)"

   sed -i.bak \
     -e "s/REPLACEME_CALLER_REFERENCE/${CALLER_REF}/g" \
     -e "s/REPLACEME_ORIGIN_ID/${ORIGIN_ID}/g" \
     -e "s|REPLACEME_S3_ORIGIN_DOMAIN|${S3_ORIGIN_DOMAIN}|g" \
     -e "s|REPLACEME_CLOUDFRONT_OAC_ID|${OAC_ID}|g" \
     /tmp/cf-distribution.json
   ```

   **Linux** (GNU `sed`; no backup file):

   ```bash
   CALLER_REF="$(date +%s)-$(openssl rand -hex 4)"

   sed -i \
     -e "s/REPLACEME_CALLER_REFERENCE/${CALLER_REF}/g" \
     -e "s/REPLACEME_ORIGIN_ID/${ORIGIN_ID}/g" \
     -e "s|REPLACEME_S3_ORIGIN_DOMAIN|${S3_ORIGIN_DOMAIN}|g" \
     -e "s|REPLACEME_CLOUDFRONT_OAC_ID|${OAC_ID}|g" \
     /tmp/cf-distribution.json
   ```

   **If you prefer not to use `sed`:** open `/tmp/cf-distribution.json` and replace each **`REPLACEME_…`** token with the value from the table (same **`ORIGIN_ID`** in both places).

3. **Confirm** no placeholder text remains:

   ```bash
   grep REPLACEME_ /tmp/cf-distribution.json && echo "ERROR: still has placeholders" || echo "OK: no REPLACEME_ strings"
   ```

   You want only the **OK** line.

**What this JSON does (short):** one S3 origin with your OAC id, default root object `index.html`, HTTPS redirect for viewers, IPv6 on, and the AWS-managed **CachingOptimized** cache policy (`CachePolicyId` in the file). The first distribution uses the **default CloudFront certificate** (`*.cloudfront.net`). Custom domains come in [Part 3](#part-3-custom-domain-wildcard-tls-and-subdomain-routing).

---

### Step 1.7: Create the CloudFront distribution

```bash
aws cloudfront create-distribution \
  --distribution-config "file:///tmp/cf-distribution.json" \
  --query 'Distribution.{Id:Id,ARN:ARN,DomainName:DomainName,Status:Status}' \
  --output table
```

**Expected:** a small table with:

- **Id** — starts with `E`; this is your **`DISTRIBUTION_ID`**.
- **DomainName** — like `d111111abcdef8.cloudfront.net`; this is your first **public URL** (after deploy + wait).
- **Status** — usually `InProgress` at first.

**Save the Id** into **`deploy/.env`** (same pattern as **`OAC_ID`**), then reload:

```bash
# Replace E123EXAMPLE with the Id from the table output.
grep -q '^DISTRIBUTION_ID=' deploy/.env 2>/dev/null && sed -i.bak '/^DISTRIBUTION_ID=/d' deploy/.env
echo "DISTRIBUTION_ID=E123EXAMPLE" >> deploy/.env
set -a && source deploy/.env && set +a
```

**Wait until the distribution is fully deployed** (can take several minutes):

```bash
aws cloudfront wait distribution-deployed --id "$DISTRIBUTION_ID"
```

No output on success; the command exits when status is **Deployed**.

**Save the public hostname** (the `dxxxx.cloudfront.net` value) into **`deploy/.env`** so Part 2 can print the site URL without re-querying:

```bash
DISTRIBUTION_DOMAIN="$(aws cloudfront get-distribution \
  --id "$DISTRIBUTION_ID" \
  --query 'Distribution.DomainName' \
  --output text)"
grep -q '^DISTRIBUTION_DOMAIN=' deploy/.env 2>/dev/null && sed -i.bak '/^DISTRIBUTION_DOMAIN=/d' deploy/.env
echo "DISTRIBUTION_DOMAIN=${DISTRIBUTION_DOMAIN}" >> deploy/.env
set -a && source deploy/.env && set +a
echo "https://${DISTRIBUTION_DOMAIN}/"
```

---

### Step 1.8: Attach the S3 bucket policy (grant CloudFront read access)

CloudFront’s ARN must appear in the bucket policy so S3 allows **`s3:GetObject`** only for that distribution.

```bash
export ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
export DIST_ARN="arn:aws:cloudfront::${ACCOUNT_ID}:distribution/${DISTRIBUTION_ID}"

cat > /tmp/sb-embed-bucket-policy.json <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowCloudFrontReadOAC",
      "Effect": "Allow",
      "Principal": { "Service": "cloudfront.amazonaws.com" },
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::${BUCKET_NAME}/*",
      "Condition": {
        "StringEquals": {
          "AWS:SourceArn": "${DIST_ARN}"
        }
      }
    }
  ]
}
EOF

aws s3api put-bucket-policy \
  --bucket "$BUCKET_NAME" \
  --policy file:///tmp/sb-embed-bucket-policy.json
```

**Expected:** no error. If S3 reports a policy error, re-check that **`DISTRIBUTION_ID`** in **`deploy/.env`** matches the distribution you just created (reload with **`set -a && source deploy/.env && set +a`** if you edited the file by hand).

---

## Part 2: Deploy and re-deploy the app files

Do this **every time** you change `public/` (including `config.json` or `apps.json`). If you use **OIDC + Lambda** for embed tokens, deploy the API first — **[authentication.md](authentication.md)** and **[deploy-lambda.md](deploy-lambda.md)** — then set **`tokenEndpoint`** in **`config.json`** before syncing.

From the **repository root**, load **`deploy/.env`** then sync:

```bash
cd superblocks-subdomain-embed-sample
set -a && source deploy/.env && set +a
```

### Step 2.1: Upload everything under `public/` to the bucket

```bash
aws s3 sync public/ "s3://${BUCKET_NAME}/" --delete
```

- **`sync`** uploads new/changed files and can remove remote files missing locally.  
- **`--delete`** removes objects in the bucket that are **not** in your local `public/` anymore — use it if you want the bucket to mirror `public/` exactly (recommended for this sample).

**Expected:** a list of `upload:` lines; ends with summary stats.

---

### Step 2.2: Invalidate the CloudFront cache

Edge caches may still serve **old** `index.html` or JSON until you invalidate:

```bash
aws cloudfront create-invalidation \
  --distribution-id "$DISTRIBUTION_ID" \
  --paths "/*"
```

**Expected:** JSON with an **Invalidation.Id** and **Status** `InProgress`. Propagation usually finishes within a few minutes.

---

### Step 2.3: Open the site

1. In a browser, open **`https://${DISTRIBUTION_DOMAIN}/`** (reload **`deploy/.env`** first if you opened a new terminal: **`set -a && source deploy/.env && set +a`**). Use **https**, not http (CloudFront redirects HTTP to HTTPS).
2. **What you should see on `xxxx.cloudfront.net`:** the page loads from CloudFront, but the shell then checks the **browser hostname** against **`parentDomain`** in **`public/config.json`** (for example `apps.example.com`). The distribution domain **`dxxxx.cloudfront.net`** does **not** end with that parent host (it is not of the form **`{slug}.apps.example.com`**), so you typically get a **domain mismatch** message — that is **expected** until you complete [Part 3](#part-3-custom-domain-wildcard-tls-and-subdomain-routing). Step 2.3 is mainly to confirm **TLS, CloudFront → S3, and `index.html`/`config.json`**; it does **not** prove slug routing yet.
3. **Quick object check** (optional):
  ```bash
   curl -sI "https://${DISTRIBUTION_DOMAIN}/config.json" | head -5
  ```
   You should see **HTTP/2 200** (or **HTTP/1.1 200**) on the first line of the response.

---

## Part 3: Custom domain, wildcard TLS, and subdomain routing

**You need this part** for URLs like **`https://capex.apps.example.com/`** (one hostname per app slug). The default **`xxxx.cloudfront.net`** host has **no** `slug` in front of your configured **`parentDomain`**, so the shell cannot resolve an app the same way it does on **`http://<slug>.localhost`** during local dev.

**Goal:** TLS and DNS so URLs like **`https://capex.apps.example.com/`** (first DNS label = slug, rest = **`parentDomain`**) hit this distribution, with **`parentDomain`** in **`public/config.json`** matching that zone (e.g. `apps.example.com`).

1. **Request an ACM certificate** in the **`us-east-1`** region (CloudFront requirement), for example:
  - `*.apps.example.com`  
  - and optionally `apps.example.com`  
   Use the **AWS Console** → **Certificate Manager** → **Request** → **DNS validation**, then add the **CNAME records** ACM shows you to your DNS (Route 53 or your DNS provider). Wait until the certificate status is **Issued**.
2. **Edit the CloudFront distribution** in the console:
  - **General** → **Edit** → add **Alternate domain names (CNAMEs)** (`*.apps.example.com`, etc.).
  - Set **Custom SSL certificate** to your ACM certificate.
  - Save changes and wait for the distribution to finish deploying.
3. **DNS:** create a **wildcard** record `*.apps.example.com` pointing to your distribution (CNAME to `dxxxx.cloudfront.net`, or Route 53 **Alias A/AAAA** to the distribution). See the main README [DNS checklist](../README.md#dns-checklist-provider-agnostic).
4. **Set `parentDomain`** in `public/config.json` to match (e.g. `apps.example.com`), re-run [Part 2](#part-2-deploy-and-re-deploy-the-app-files), and test `https://<slug>.apps.example.com/`.

The exact **`aws cloudfront update-distribution`** CLI flow requires exporting the full **`DistributionConfig`** and an **`If-Match`** ETag; most teams use the **console** for the first custom-domain attach to avoid mistakes.

---

## Part 4: Optional deep links and client-side routes (SPA)

If your Superblocks app uses paths like `/reports/summary`, a **direct** browser request to that path asks CloudFront/S3 for an object at **`/reports/summary`**, which **does not exist** in the bucket (you only have `index.html`). Users get a **raw 404** unless you add a **custom error response**:

1. AWS Console → **CloudFront** → your distribution → **Error pages** (or **Custom error responses**).
2. Create responses for **403** and **404** (S3 often returns **403** for missing keys on private buckets):
  - **Response page path:** `/index.html`  
  - **HTTP response code:** `200` (so the browser loads your shell and your client router can run).

Then invalidate again (`/*`) and re-test deep links.

Locally, the same idea is `npx serve -s public` (see README quick start).

---

## Signing in with IAM Identity Center (SSO)

If your company uses **SSO** instead of long-lived access keys:

1. Put **`AWS_PROFILE=...`** in **`deploy/.env`** (uncomment the line in **`deploy/.env.example`**), then reload: **`set -a && source deploy/.env && set +a`**.
2. Log in (pick the form that matches your `~/.aws/config`):

   ```bash
   aws sso login --profile "$AWS_PROFILE"
   # or, if you use [sso-session …] blocks:
   aws sso login --sso-session your-session-name
   ```

3. **`aws sts get-caller-identity`** should succeed before any deploy step.

IDEs that run AWS commands for you must pass the same **`AWS_PROFILE`** / **`AWS_CONFIG_FILE`** environment variables as your working terminal (or source the same **`deploy/.env`**).

---

## Updating only configuration or app mappings

1. Edit `public/config.json` and/or `public/apps.json`.
2. Re-run [Part 2](#part-2-deploy-and-re-deploy-the-app-files) (`s3 sync` + `create-invalidation`).
3. Hard-refresh the browser or wait a minute for caches.

---

## Tear down (delete AWS resources)

Order matters: CloudFront must be **disabled and deleted** (or at least removed from the bucket policy) before you rely on deleting the bucket.

1. **Delete or disable the CloudFront distribution** in the console (or use the CLI: disable, wait for `Deployed`, then delete). This can take **30+ minutes**.
2. **Empty the S3 bucket** (bucket must have no objects before delete):

   ```bash
   set -a && source deploy/.env && set +a
   aws s3 rm "s3://${BUCKET_NAME}/" --recursive
   ```

3. **Delete the bucket:**

   ```bash
   aws s3api delete-bucket --bucket "$BUCKET_NAME" --region "$AWS_REGION"
   ```
4. **Origin Access Controls** can be deleted from the console when no distribution references them (CloudFront enforces this).

---

## Troubleshooting


| Symptom | Things to check |
| ------- | ---------------- |
| `IllegalLocationConstraintException` on `create-bucket` / `s3 mb` | **`AWS_REGION`** in **`deploy/.env`** must match **`--region`** on the command; remove conflicting **`AWS_DEFAULT_REGION`**; align **`region`** in **`~/.aws/config`** with **`deploy/.env`**. Prefer **`aws s3 mb`** as in Step 1.2. |
| `AccessDenied` on `s3 sync` | Credentials; **`BUCKET_NAME`**; IAM policy allowing **`s3:PutObject`** on `arn:aws:s3:::BUCKET_NAME/*`. |
| `AccessDenied` from browser on `https://dxxx.cloudfront.net/` | Bucket policy **SourceArn** must match this distribution; OAC id in distribution must match the OAC you created; distribution **Deployed**. |
| Blank page, but `index.html` loads | Browser console; **`config.json`** / **`apps.json`** URLs (must be root-relative **`/config.json`** — this sample already does that); Superblocks allowlist for your **parent origin**. |
| Old content after upload | Run **invalidation** for **`/*`**; wait a few minutes. |
| Deep link 404 | [Part 4](#part-4-optional-deep-links-and-client-side-routes-spa). |
| **`DNS_PROBE_FINISHED_NXDOMAIN`** for a URL like **`https://capex.dxxxx.cloudfront.net/`** | **`parentDomain`** must **not** be the CloudFront distribution domain. AWS DNS only exposes **`https://dxxxx.cloudfront.net/`** for your distribution — **not** **`*.dxxxx.cloudfront.net`**, so any **`{slug}.dxxxx.cloudfront.net`** name **does not resolve**. Use a hostname **you** own (e.g. **`apps.example.com`**), complete **[Part 3](#part-3-custom-domain-wildcard-tls-and-subdomain-routing)** (ACM, alternate domain names, wildcard DNS), then open **`https://capex.apps.example.com/`**. |


---

## Reference: managed cache policy ID

The example JSON uses **Managed-CachingOptimized**. To confirm the ID in your partition:

```bash
aws cloudfront list-cache-policies --type managed \
  --query "CachePolicyList.Items[?Name=='Managed-CachingOptimized'].[Id,Name]" \
  --output table
```

If AWS ever changes the managed policy ID, update `aws/cloudfront-distribution-config.example.json` to match the table output.