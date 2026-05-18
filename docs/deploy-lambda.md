# Deploying the token exchange Lambda

Optional **OIDC authentication** (Okta, Auth0, or Keycloak) uses a small **AWS Lambda** behind **API Gateway HTTP API**. The static embed shell calls it at **`tokenEndpoint`** after the user signs in.

For IdP app registration (redirect URIs, audiences), see **[authentication.md](authentication.md)**.

## Prerequisites

- [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)
- AWS CLI configured (`aws configure` or SSO)
- A **Superblocks embed access token** for `POST /api/v1/public/token`
- An **OIDC issuer** and SPA client from your IdP (Okta, Auth0, or Keycloak)

## 1. Create the Secrets Manager secret

```bash
aws secretsmanager create-secret \
  --name superblocks/embed-access-token \
  --secret-string "your-superblocks-embed-access-token"
```

Save the **ARN** for `sam deploy --guided`.

## 2. Install dependencies and build

```bash
cd lambda
npm install
sam build
```

## 3. Deploy (first time)

```bash
sam deploy --guided
```

| Parameter                   | Description                           | Example                                     |
| --------------------------- | ------------------------------------- | ------------------------------------------- |
| `IdpProvider`               | Label: `okta`, `auth0`, or `keycloak` | `okta`                                      |
| `OidcIssuer`                | OIDC issuer URL                       | `https://dev-12345.okta.com/oauth2/default` |
| `OidcAudience`              | Access token `aud` (often required)   | `api://default` or Auth0 API identifier     |
| `SuperblocksUrl`            | Superblocks instance                  | `https://app.superblocks.com`               |
| `SuperblocksTokenSecretArn` | Secret ARN from step 1                | `arn:aws:secretsmanager:...`                |

SAM prints **`AuthEndpoint`**, for example:

`https://abc123.execute-api.us-east-1.amazonaws.com/oauth2/token`

Set that URL in **`public/config.json`** as **`tokenEndpoint`** and enable **`auth`** (see [authentication.md](authentication.md)).

## 4. Deploy (updates)

```bash
cd lambda
sam build && sam deploy
```

## 5. Local development

1. Copy **`lambda/env.local.json.example`** → **`lambda/env.local.json`**, then add **`SUPERBLOCKS_EMBED_ACCESS_TOKEN`** (required — your Superblocks embed access token from the Superblocks UI; the server exits on startup if it is missing).
2. Start the API (**recommended** — runs on the host, no Docker or AWS credentials):

   ```bash
   cd lambda
   npm run start:local
   ```

   Root **`npm start`** uses this by default. For container parity with deployed Lambda, use **`npm run sam:local`** instead (requires dummy/static AWS creds; see troubleshooting).

3. In **`public/config.json`**:

   ```json
   "tokenEndpoint": "http://localhost:3001/oauth2/token",
   "auth": { "enabled": true, ... }
   ```

4. From the repo root, serve static files and open **`http://<slug>.localhost:8080/`**:

   ```bash
   npx --yes serve public -l 8080
   ```

   Or run both with **`npm start`** (see root **`package.json`**).

## 6. Verify with curl

```bash
curl -sS -X POST "http://localhost:3001/oauth2/token" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"slug\":\"capex\",\"id_token\":\"$ID_TOKEN\"}"
```

Expected: **`{"access_token":"...","token_type":"Bearer","expires_in":...,"slug":"capex"}`** (same shape as Superblocks `/api/v1/public/token`, plus **`slug`**).

### Local troubleshooting

| Symptom                                                              | Cause                                                                                           | Fix                                                                                                                                                                                                                          |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Process exits on `npm run start:local`                               | **`SUPERBLOCKS_EMBED_ACCESS_TOKEN`** missing from **`lambda/env.local.json`**.                  | Add your Superblocks embed access token (required; no placeholder values).                                                                                                                                                   |
| HTTP **502** on `POST /oauth2/token`                                 | SAM failed before your handler ran (often expired **AWS SSO** in the SAM CLI, not the IdP JWT). | Use **`npm run start:local`** (or root **`npm start`**) instead of **`sam:local`**. If you need SAM: `env -u AWS_PROFILE AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local npm run sam:local`, or run **`aws sso login`**. |
| SAM log: `Token has expired and refresh failed` (botocore / AWS SSO) | SAM CLI is loading **your AWS profile**, not validating Keycloak.                               | Prefer **`npm run start:local`**. For SAM, unset **`AWS_PROFILE`** and set dummy access keys (see **`lambda/package.json`** `sam:local` script).                                                                             |
| `jwt audience invalid`                                               | **`OIDC_AUDIENCE`** does not match the access token `aud` claim.                                | Decode the access token at [jwt.io](https://jwt.io); for Keycloak it is often **`account`**, not the client id — set **`OIDC_AUDIENCE`** to that value or **`""`**.                                                          |
| `jwt expired` right after login                                      | Clock skew or wrong token sent as Bearer.                                                       | Confirm the shell sends the **access token**, not the id token; retry after **`npm run sam:local`** restart.                                                                                                                 |
| `connect ECONNREFUSED 127.0.0.1:8180` in Lambda logs                 | SAM runs in Docker; **`localhost`** is the container, not your Mac.                             | Keep **`OIDC_ISSUER`** as `http://localhost:8180/realms/...` (must match the JWT `iss` claim). The handler rewrites discovery/JWKS to **`host.docker.internal`** automatically when **`AWS_SAM_LOCAL`** is set.              |

## API contract

|                   |                                                                                                                 |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| **Method**        | `POST`                                                                                                          |
| **Path**          | `/oauth2/token`                                                                                                 |
| **Authorization** | `Bearer <IdP access token>`                                                                                     |
| **Body**          | `{ "slug": "<subdomain-label>", "id_token": "<optional IdP id token>" }`                                        |
| **Response**      | `{ "access_token": "<superblocks-embed-jwt>", "token_type": "Bearer", "expires_in": <seconds>, "slug": "..." }` |

The shell sends **`slug`** from the hostname; Lambda validates the IdP JWT, then exchanges user claims with Superblocks **`/api/v1/public/token`**.

## Tear down

```bash
cd lambda
sam delete
```

The Secrets Manager secret is **not** deleted automatically.
