---
'@getbrevo/cli': patch
---

Improved `brevo app install` and the UI app config checks:

- `brevo app install` now offers to upload your local `app-config.json` first when it differs from what the server has stored. If the upload doesn't go through, the install continues with the stored configuration and tells you why. Runs with `--force`, `--json` or no terminal are not asked.
- `brevo app credentials` now works for UI apps that have a client ID.
- `brevo app upload` and `--ui-config` now name a key they don't support, instead of ignoring it or failing with a server error.
