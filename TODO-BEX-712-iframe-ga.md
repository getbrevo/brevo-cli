# Iframe extensions GA (BEX-712) — to do before merge

> Working doc, branch-local. NOT to be merged: delete it in the last commit of this PR (see CLAUDE.md,
> "Branch-local working docs"). Stacked on #121 (BEX-459 / BEX-498), which ships the iframe authoring
> hidden behind `FEATURE_STAGE['ui-iframe-type'] = 'preview'`. Carried over from
> `TODO-BEX-459-premerge.md` (removed from #121 so it could merge).

## 0. How to approach this (steps, in order)
1. **Understand the architecture, then make the changes.** How an iframe extension works end to end:
   the CLI authors `ui_app` (`extension_type: "iframeExtension"`, per-entry `iframe_href`, `sandbox`,
   `layout`), bo-be stores it, the extensibility manifest serves it, the UI kit
   (`@dtsl/extensibility-ui-kit`, integrations-common-frontend) renders the iframe and runs the embed
   bridge (`PROTOCOL.md`: handshake, token, `ui.*` commands), app-store-backend issues and refreshes the
   instance token, and the partner page uses `@getbrevo/embed-sdk`. Read `src/lib/preview.ts` (the
   gate) before touching any `__BREVO_PREVIEW__` branch.
2. **Release a private package for testing.** Ship a preview build of the CLI to internal testers
   first (`PREVIEW=1` build, internal release) and run the smoke suite and a manual create → upload →
   install against staging and production before the public flip.
3. **Make changes in the Brevo embed package if needed** (`getbrevo/brevo-embed-sdk`): if the CLI
   flow or the docs surface a gap in the SDK (API, docs, examples), fix it there, keeping
   `PROTOCOL.md` identical in the SDK and the UI kit (checksums pinned in both).
4. Then flip the gate (section 3), update the docs (section 4), release (section 5).

## 1. Platform, before un-gating (not code in this repo)
- [ ] Extension-point registry on PRODUCTION: iframe slots enabled for `iframeExtension`, with
      `metadata.sandbox` on the rows the CLI prompt reads.
- [ ] bo-be per-account Unleash flag `app-store-bo-be-iframe-extension`: on for partners, or removed.
- [ ] Embed SDK available to partners (`@getbrevo/embed-sdk`, BEX-705) and partner docs (portal #289):
      a partner who creates an iframe app must be able to build the page.
- [x] Host side live: UI kit embed bridge (0.14.2, integrations-common-frontend v1.9.0) and
      app-store-backend instances API (v1.14.0) are in production (2026-12-09).

## 2. Live smoke run (never done for the iframe leg)
- [ ] `yarn smoke --suite=ui` against an environment whose registry has an iframe slot, with and
      without `metadata.sandbox` on the row. Needs a PREVIEW build until the flip below lands
      (`PREVIEW=1 yarn link:dev`), then again on the flipped branch.
- [ ] Confirm on that environment: the Unleash flag above is on for the test account.

## 3. The GA change (code)
- [ ] `src/lib/preview.ts`: `FEATURE_STAGE['ui-iframe-type']` -> `'ga'`; update the header comment
      ("every row is 'ga'").
- [ ] Remove the `__BREVO_PREVIEW__` wrappers around the iframe branches: `src/commands/app/create.ts`
      (prompts, `renderCreatedUiApp` checklist), `src/commands/app/upload.ts` (refusals),
      `src/app-types/ui/authoring.ts`, `src/lib/help.ts`.
- [ ] Move the iframe strings from `src/lang/preview-messages.ts` back into `src/lang/en.ts`; delete
      `preview-messages.ts` if it is empty, and its spread in `en.ts`.
- [ ] `scripts/build.mjs`: remove the iframe entries from `LEAK_STRINGS` (asserted both ways, so a
      leftover fails the build).
- [ ] Tests: `preview.test.ts`, `preview-gate.test.ts`, `create.test.ts`, `upload.test.ts`.
- [ ] Changeset (minor): add "Iframe extension authoring is available in `app create`" to
      `.changeset/ui-app-authoring-and-install.md` (moved here from #121; keep ONE file, do not add a second).

## 4. Docs (restored in this PR from the removal in 6831bd1)
- [x] `agent-context/SKILL.md`, `agent-context/AGENTS.md`, `src/templates/files/*.tmpl`: iframe rows,
      `sandbox` bullet, framing/CSP checklist, `iframeExtension` in the `extension_type` lists.
      Uses `iframe_href` (never `modal_iframe_url`); checklist item 4 now points to the embed token,
      not query parameters (the host stopped putting context in the iframe URL).
- [ ] At the flip: drop the "(pre-GA, preview builds only)" wording from the checklist headings.
- [ ] At the flip: `iframeExtension` also renders inline (`layout: "inline"`), not only in a modal:
      check every "embeds your URL in a modal" line.

## 5. Release
- [ ] `yarn lint`, `yarn test:ci`, `yarn build` (public and preview builds) green.
- [ ] Delete this file.
