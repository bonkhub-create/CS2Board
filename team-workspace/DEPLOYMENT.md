# Stratboard deployment

Production Worker: `stratboard`.

Cloudflare Workers Builds tracks the `bfa-team-workspace` branch with root directory `team-workspace`. Build command: `npm ci && npm test`. Deploy command: `npm run deploy` (applies pending D1 migrations before deploying the Worker).

The owner bootstrap is a one-time manual setup, not part of automatic builds. Keep all passwords, recovery codes, and API tokens out of Git.
