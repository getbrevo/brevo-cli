---
'@getbrevo/cli': patch
---

Data ingestion, in preview builds only: updating an integration no longer overwrites a secret (a password or key) it was not given a new value for. The saved configuration now leaves out each secret the change does not supply, so the stored one is kept, and the connection test still runs on the configuration as returned.
