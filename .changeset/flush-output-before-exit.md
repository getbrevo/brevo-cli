---
'@getbrevo/cli': patch
---

Fixed output being cut off when a command's result is piped, for example `brevo app list --json | jq`. The CLI exited before everything it had written had reached the pipe, so a response larger than the pipe's buffer (about 64 KB) was truncated and no longer valid JSON. Output written to a terminal or a file was not affected. The CLI now waits for its output to drain before exiting, and the exit code is unchanged.
