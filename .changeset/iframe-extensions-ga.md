---
'@getbrevo/cli': minor
---

You can now create iframe extensions: UI apps that embed your own page inside a Brevo CRM record.

- `brevo app create` offers *Iframe* next to *Link* when you build a UI app. It asks for the page URL, whether the page opens in a modal or sits inline in a card, its size, and any extra iframe permissions it needs.
- Iframe extensions are for private apps only, and Brevo enables them per account. If your account is not enabled yet, the CLI says so and tells you what to do.
- In `app-config.json`, an `iframeExtension` entry takes `iframe_href`, `layout`, `modal_size`, `modal_height` and `sandbox`. `brevo app upload` checks them and explains what to fix.
- After creating one, the CLI prints what your page needs so that Brevo can show it (framing headers, cookies, sandbox).
- Your page gets the record, user and account from a signed token, through the `@getbrevo/embed-sdk` package. The project files the CLI writes, `AGENTS.md` and the agent skill explain how.
