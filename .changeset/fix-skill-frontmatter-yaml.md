---
'@getbrevo/cli': patch
---

Fixed the `brevo-cli` skill's frontmatter being invalid YAML. The `description` contained `Activates on: …`, and the colon followed by a space made strict parsers (and GitHub's preview) reject it with "mapping values are not allowed in this context". The description is now quoted.
