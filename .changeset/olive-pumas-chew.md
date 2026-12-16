---
'@getbrevo/cli': minor
---

`brevo app secret rotate` now works on private OAuth apps as well as M2M apps, and can optionally revoke the app's access tokens.

- **Eligibility widened.** A consent-based OAuth app whose `distribution_type` is private (or absent — private is the create-time default) can now have its client secret rotated. Public OAuth apps are still refused: their secret is in use by every account that installed them. UI and Function apps remain refused — they have no client secret.
- **New `--revoke-active-tokens` flag.** Rotating can also revoke every access token linked to the app, which forces each integration holding one to re-authorize. Interactively the CLI asks right after the rotation confirmation (default No); the flag answers that question ahead of time and is the only way to revoke in a non-interactive run — `--yes` on its own never revokes. When the server reports a count, the CLI prints how many tokens were revoked, and `--json` carries it as `revokedActiveTokens` (`null` when the server reports none).
