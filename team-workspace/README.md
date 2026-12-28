# BFA Team Workspace — self-hosted Cloudflare Worker

The original static Stratboard remains in the repository root. This directory contains the authenticated team workspace, adapted from the updated Stratboard application. Team records, accounts and password verifiers are kept in a D1 database, not in Git. This source tree contains no live database, owner password, recovery code or provider token.

## Prepare deployment

1. Create or sign in to a Cloudflare account. Keep GoDaddy as the registrar.
2. On a machine with Node.js 22.13+ and the repo checked out, enter `team-workspace` and run `npm install`.
3. Run `npx wrangler login`, then `npx wrangler d1 create stratboard`. Copy the returned database ID into `wrangler.toml` in place of the all-zero placeholder. Do not commit access tokens.
4. Run `npm test`, `npm run check`, then `npm run deploy`. The migration command runs before Worker deployment.
5. For the new database only, run `npm run setup:owner`. Store the generated temporary password and single-use recovery code privately. Open the deployed Worker URL, sign in as `bonk`, and change the temporary password.
6. Verify that an anonymous direct request to the board or team API is denied. Verify owner login, creating a teammate account, changing a temporary password, and saving a strategy on a test account.
7. For automatic GitHub deployments, connect the repository to the Worker via Cloudflare Workers Builds. Use root directory `team-workspace`, production branch `bfa-team-workspace`, install/build command `npm install`, and deploy command `npm run deploy`. Use the existing `stratboard` Worker and D1 binding; do not create a new database on each deploy.
8. After testing, configure `stratboard.app` as the Worker's custom domain. Cloudflare Worker custom domains require an active Cloudflare DNS zone. If your DNS is still at GoDaddy, import and verify **all** existing records (including email/MX) in Cloudflare before changing nameservers at GoDaddy. Only switch production DNS after the new application is verified and retain the old GitHub Pages DNS records for rollback. GoDaddy remains the registrar.

## Existing data

This is a new deployment with its own D1 database. Existing hosted workspace accounts and strategy rows are not automatically transferred. Export strategy and utility data from the current workspace before moving and import/recreate on the new service as appropriate; create teammate accounts in the new owner UI. Existing board files in browser storage are origin-specific and should be exported before changing domain.

## Access

The root and board routes require an app session, and the Worker authorizes team APIs server-side. The custom login page is publicly reachable; the workspace is not anonymously accessible. Passwords and recovery codes are not stored in source. The emergency recovery code is single-use and rotated after recovery. Never publish plaintext credentials or a D1 export.
