---
'@getbrevo/cli': minor
---

`brevo app secret rotate` now works on private OAuth apps as well as M2M apps, and can optionally revoke the app's stored tokens.

- **Eligibility widened.** A consent-based OAuth app whose `distribution_type` is private (or absent — private is the create-time default) can now have its client secret rotated. Public OAuth apps are still refused — a public app is a public OAuth client (PKCE) and has no client secret to rotate. UI and Function apps remain unsupported by this command.
- **New `--revoke-active-tokens` flag.** Rotating can also revoke the app's stored tokens — the records holding its access and refresh tokens — so nothing can be renewed and every integration must re-authorize. **Access tokens already issued keep working until they expire**, so this is not an immediate cut-off. Interactively the CLI asks right after the rotation confirmation (default No); the flag answers it ahead of time and is the only way to revoke in a non-interactive run — `--yes` on its own never revokes. The reported count is of stored token records, not of access tokens stopped, and `--json` carries it as `revokedActiveTokens` (`null` when the server reports none) alongside the echoed `revokeActiveTokens`.
- If revocation is requested and the server reports no count, the CLI now warns instead of staying silent — that is a Brevo environment whose backend predates the flag, so the tokens are still live.
