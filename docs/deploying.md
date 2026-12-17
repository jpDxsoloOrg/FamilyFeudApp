# Deploying

The whole app (DynamoDB table, AppSync API, Lambda, static site) is one SST v3 stack.
Every stage is a fully separate copy.

## Stages

| Stage | Purpose | How it deploys |
|-------|---------|----------------|
| `dev` | Shared test stage | By hand: `AWS_PROFILE=league-szn npx sst deploy --stage dev` |
| `production` | The one hosts use | GitHub Actions on every push to `main` (see below), or by hand with `--stage production` |
| `<yourname>` | Personal sandbox | `npx sst dev` or `npx sst deploy --stage <yourname>` |

Account `435238036810`, region `us-east-1`, AWS profile `league-szn`. First time on a machine:

```sh
npm install
npx sst install          # fetches the pulumi providers (aws, random)
```

A deploy prints the stack outputs: `site` (CloudFront URL), `api`, `apiRealtime`, `apiKey`.
The API key is baked into the site bundle and is not a secret; the host token returned by
`createGame` is what authorises anything.

## GitHub Actions

- `.github/workflows/ci.yml` runs typecheck, tests and the frontend build on every pull request
  and push to `main`.
- `.github/workflows/deploy.yml` deploys `production` on every push to `main`, and can be run by
  hand for any stage from the Actions tab (workflow_dispatch → `stage`).

It needs, in the repository settings:

- **Secrets** (Settings → Secrets and variables → Actions): `AWS_ACCESS_KEY_ID` and
  `AWS_SECRET_ACCESS_KEY` for an IAM user allowed to deploy (the `league-szn` credentials work).
  Consider a GitHub *environment* named `production` with those secrets and a required reviewer,
  since the workflow declares `environment: production`.
- **Variables** (optional): `SITE_DOMAIN` and `SITE_CERT_ARN` for a custom domain.

```sh
gh secret set AWS_ACCESS_KEY_ID --body "<key id>"
gh secret set AWS_SECRET_ACCESS_KEY --body "<secret>"
```

## AI features: access code and API key

The AI features are hidden and refused until the host enters an access code in Setup. Two values in
AWS Secrets Manager (us-east-1) control them. Neither belongs in the repo, GitHub or a chat.

| Secret | What it is |
|--------|------------|
| `familyfeud/<stage>/ai-access-code` | The access code. The deploy creates it empty; you set the value by hand, per stage |
| `music-league/anthropic` | The Anthropic API key, **shared with Music League**, which owns it. This app only reads it, so replacing or revoking that key affects both apps |

To generate a code and set it (use `production` instead of `dev` for the real site), run this. It
shows the code once, so save it in your password manager:

```sh
CODE=$(openssl rand -hex 24); echo "$CODE"; AWS_PROFILE=league-szn aws secretsmanager put-secret-value --region us-east-1 --secret-id familyfeud/dev/ai-access-code --secret-string "$CODE"
```

Codes shorter than 16 characters are ignored. To change the code, run it again: within about a
minute the old one stops working, and browsers that remembered it forget it and hide the AI features.

Limits (in `packages/functions/src/ai/gate.ts`): 5 wrong codes per game in 15 minutes, and 200 AI
calls per stage per day (UTC), failed calls included. Generating questions uses one call for
every 4 questions. **Test AI** in Setup makes one small real call.

## Custom domain

`jpdxsolo.com` DNS is managed in Namecheap, so SST cannot create records itself. To serve the site
on, say, `feud.jpdxsolo.com`:

1. In ACM (**us-east-1**, CloudFront requires it) request a certificate for `feud.jpdxsolo.com`,
   add the DNS validation CNAME in Namecheap, wait for *Issued*, copy the certificate ARN.
2. Deploy with `SITE_DOMAIN=feud.jpdxsolo.com SITE_CERT_ARN=arn:aws:acm:us-east-1:...` in the
   environment (or set them as the GitHub variables above). `sst.config.ts` passes them to the
   StaticSite with `dns: false`.
3. In Namecheap add `CNAME feud → <the stack's CloudFront domain>` (the `site` output without
   `https://`).

The API stays on its AppSync URL; the site bundle carries it.

## Removing a stage

```sh
npx sst remove --stage <name>
```

`production` is configured with `removal: "retain"`, so its table survives a remove.
