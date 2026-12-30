import {
  CLI,
  BREVO_CLI_REFERENCE_URL,
  BREVO_DEVELOPER_TERMS_URL,
  BREVO_OAUTH_SCOPES_DOCS_URL,
} from '../lib/constants';

/**
 * How a scaffold report describes what it just did, given the files it wrote and the
 * files the project ends up with.
 *
 * They are equal on a fresh scaffold and diverge on a merge, which keeps existing files
 * and writes only the missing ones — so "wrote 0" and "the project has 5" are both true
 * and only the pair is informative. Saying just the first printed `(0 files)` above a
 * five-file tree; saying just the second would claim to have written files it left alone.
 */
function scaffoldFileCount(done: string, written: number, total: number): string {
  if (written === total) return `${done} (${total} files)`;
  if (written === 0) return `already in place (${total} files, nothing rewritten)`;
  return `${done} (${written} of ${total} files written)`;
}

/**
 * Numbered "Next steps" lines, with each step's parenthetical note aligned.
 *
 * The note column is derived from the widest command in the list rather than hard-coded
 * per line. It was hard-coded, and the two commands in the UI-app box differ in length by
 * one character while their padding differed by eleven — so `brevo app upload`'s note sat
 * ten columns right of `brevo app install`'s inside the same box.
 *
 * `cdDir` prepends `1. cd <dir>` and shifts the numbering. It is deliberately outside the
 * alignment: it carries no note, so padding it to the command column would only widen the
 * box for nothing.
 */
function numberedSteps(cdDir: string | undefined, steps: Array<[string, string]>): string[] {
  const commandWidth = Math.max(...steps.map(([command]) => command.length));
  const offset = cdDir ? 1 : 0;
  return [
    ...(cdDir ? [`1. cd ${cdDir}`] : []),
    ...steps.map(
      ([command, note], i) => `${i + 1 + offset}. ${command.padEnd(commandWidth)}   (${note})`,
    ),
  ];
}

const coreMessages = {
  // Update notifier
  UPDATE_AVAILABLE: (current: string, latest: string): string =>
    `Update available: ${current} → ${latest}`,
  UPDATE_RUN: (name: string): string => `Run: npm install -g ${name}`,
  UPDATE_RUN_YARN: (name: string): string => `Or:  yarn global add ${name}`,
  // Homebrew formula is `brevo` (tap getbrevo/tap), not the npm package name.
  UPDATE_RUN_BREW: 'Or:  brew upgrade brevo',

  // Force update (major-version behind — blocks the command)
  FORCE_UPDATE_REQUIRED: (current: string, latest: string): string =>
    `Update required: v${current} is no longer supported (latest v${latest}).`,
  FORCE_UPDATE_HINT: 'Update to continue using the Brevo CLI:',

  // Shown above the update box, never inside it. Replaced by the API's wording
  // when /cli/info returns a usable upgrade_message; must stand on its own when
  // it does not.
  CLI_VERSION_NOTICE_FALLBACK: 'A newer version of the Brevo CLI is available.',

  // Auth
  AUTH_WELCOME: 'Welcome to Brevo CLI',
  AUTH_PROMPT_METHOD: 'How would you like to authenticate?',
  AUTH_PROMPT_API_KEY: 'Paste your API key:',
  AUTH_SUCCESS: (email: string) => `Authenticated as ${email}`,
  AUTH_INVALID_KEY: 'Invalid API key. Please check and try again.',
  AUTH_HINT: (keysUrl: string, docsUrl: string) =>
    `\n  To authenticate, you need a Brevo API key.\n  Create one at: ${keysUrl}\n  Docs: ${docsUrl}\n`,
  AUTH_SAVED: (path: string) => `Credentials saved to ${path}`,
  AUTH_NEXT: `Next: ${CLI.APP_CREATE}`,
  AUTH_CREATE_APP_PROMPT: 'Would you like to create an app?',
  AUTH_NOT_LOGGED_IN: 'Not currently authenticated.',
  AUTH_LOGGED_OUT: 'Credentials cleared.',
  AUTH_LOGGED_OUT_WITH_APPS: (count: number) =>
    `Credentials cleared, including cached credentials for ${count} app${count === 1 ? '' : 's'}.`,
  AUTH_LOGOUT_APP_WARNING:
    'You have cached app credentials (clientId/clientSecret) that cannot be recovered after logout.\n    Run `brevo app credentials --reveal-secret` to view them before proceeding.',
  AUTH_LOGOUT_CONFIRM: 'Proceed with logout?',
  AUTH_EXPIRED: 'Your API key is invalid or expired.',
  AUTH_EXPIRED_PROMPT: 'Enter a new API key:',
  AUTH_GET_KEY_URL: 'Create an API key at: https://app.brevo.com/settings/keys/api',
  AUTH_BROWSER_OPENING: 'Opening your browser to log you in...',
  AUTH_BROWSER_FALLBACK_URL: (url: string) =>
    `If your browser didn't open automatically, open this URL to log in:\n  ${url}`,
  AUTH_BROWSER_WAITING: 'Waiting for login to complete (Ctrl+C to cancel)...',
  AUTH_BROWSER_TOKENS_RECEIVED: (path: string) =>
    `Login complete. Credentials saved to ${path}. Verifying account...`,
  AUTH_BROWSER_TIMEOUT:
    'Login timed out before we received a response from the browser.\n  If you were completing 2FA, close the browser tab and run `brevo login` again.\n  For non-interactive use, set BREVO_API_KEY instead.',
  AUTH_BROWSER_CANCELLED: 'Login cancelled.',
  AUTH_BROWSER_BAD_PAYLOAD: 'Unexpected response from the login service. Please try again.',
  AUTH_BROWSER_NON_INTERACTIVE:
    'Browser login needs an interactive terminal. Set BREVO_API_KEY to authenticate non-interactively.',

  // Whoami
  WHOAMI_AUTHENTICATED: (email: string, company: string) =>
    `Authenticated as ${email} (${company})`,
  WHOAMI_NOT_AUTHENTICATED: `Not authenticated. Run: ${CLI.LOGIN}`,
  WHOAMI_CREDENTIAL_MISMATCH: (fields: string[]) =>
    `Local credentials mismatch with API for: ${fields.join(', ')}. Run \`${CLI.LOGIN}\` to re-authenticate.`,

  // Pre-GA gate (BEX-405). One message for every gated command, prompt choice and
  // flag value — see `src/lib/preview.ts` for why this one is shared while the
  // capability refusals each keep their own wording.
  //
  // Deliberately says nothing about the internal-account escape hatch or the env
  // var: an end user cannot use either, so naming them would only invite an attempt.
  // Both are documented where the people who need them will look — the agent docs
  // and the README.
  PREVIEW_FEATURE_UNAVAILABLE:
    'That command is not available yet. It is part of a Brevo feature that has not been released.',

  // App create
  APP_CREATE_NAME_PROMPT: 'App name:',
  // A `list` choice prompt, same as APP_CREATE_APP_TYPE_PROMPT right below it — but this
  // one used to be a terse noun phrase with a question mark stapled on ('Distribution
  // type?'), while every other choice prompt in the flow (this one, the app-type prompt,
  // and every UI-app prompt in resolveUiApp) is phrased as a full question. Matched to
  // that convention rather than to APP_CREATE_NAME_PROMPT's label-and-colon style, because
  // this is a choice between options, not a value to type in.
  APP_CREATE_TYPE_PROMPT: 'What distribution type should this app use?',
  APP_CREATE_APP_TYPE_PROMPT: 'What type of app are you building?',
  APP_CREATE_APP_TYPE_OAUTH:
    'OAuth app       (Authorize against Brevo and call the API on a user’s behalf)',
  APP_CREATE_APP_TYPE_UI:
    'UI app          (Render inside Brevo \u2014 opens your app from a record)',
  APP_CREATE_APP_TYPE_FUNCTION:
    'Brevo Function  (Serverless function running on Brevo’s infrastructure)',
  // The OAuth flow, asked only for a PRIVATE OAuth app — a sibling of the app-type
  // question right above, and phrased as a full question for the same reason.
  //
  // "Consent Based" and "Machine to Machine" are the product's own names for the two
  // flows, so they are used verbatim rather than being restated as the grant names
  // (`authorization_code` / `client_credentials`). The parentheticals carry the
  // distinction that actually decides the answer — whether a Brevo user is involved —
  // because that is the thing a partner knows about their own integration before they
  // know which grant it implies. Padded so the two parentheticals align with each
  // other, the same way the app-type choices above are padded to align with theirs.
  APP_CREATE_OAUTH_FLOW_PROMPT: 'Which OAuth flow does this app use?',
  APP_CREATE_OAUTH_FLOW_CONSENT:
    'Consent Based       (A user authorizes it; you act on their behalf)',
  APP_CREATE_OAUTH_FLOW_M2M: 'Machine to Machine  (Your server calls the API as itself; no user)',
  // Developer Terms consent for public-distribution apps. The notice and the question
  // are the legal team's wording, VERBATIM, from the "Developing Process/Use of Dev
  // Tools" section of the Developer Terms wording doc — do not reword either without
  // legal sign-off. The doc ends the notice sentence with the terms link; here the URL
  // lives on the "Opening…" line right below instead, printed once, because the CLI
  // opens it in the browser automatically. The `(y/N)` suffix the doc shows is appended
  // by the prompt helper in create.ts, same as every other y/N input prompt.
  APP_CREATE_TERMS_NOTICE:
    'The Brevo Developer Terms apply to the use of the Brevo Developer Tools. Before continuing, ' +
    'please read the Brevo Developer Terms:',
  APP_CREATE_TERMS_PROMPT:
    'Do you confirm that you have read and agree to the Brevo Developer Terms?',
  // Not legal copy — printed between the notice and the question while the browser
  // opens. The URL is on its own line so the terminal renders it as a clickable link
  // even when the auto-open fails.
  APP_CREATE_TERMS_OPENING: `Opening the terms in your browser:\n${BREVO_DEVELOPER_TERMS_URL}`,
  APP_CREATE_TERMS_OPEN_FAILED: 'Could not open a browser here — use the link above instead.',
  APP_CREATE_TERMS_DECLINED:
    'App creation cancelled — creating a public app requires agreeing to the Brevo Developer Terms.',
  // Non-interactive (`--json` / piped) public create: no question can be asked, so the
  // run is refused before any prompt or network call unless consent is given explicitly.
  APP_CREATE_TERMS_REQUIRED_NON_INTERACTIVE:
    'Creating a public app requires agreeing to the Brevo Developer Terms, and no confirmation can be asked in non-interactive mode.\n\n' +
    `  Read them:   ${BREVO_DEVELOPER_TERMS_URL}\n` +
    '  Then re-run with `--accept-developer-terms` to confirm agreement explicitly.',
  APP_CREATE_SUCCESS: 'App created.',
  APP_CREATE_NAME_TAKEN: 'That name is already taken. Try a different name.',
  // Shown only after every prompt has been answered — hence the reassurance:
  // the point of the re-login offer is that nothing typed so far is lost.
  APP_CREATE_SESSION_EXPIRED:
    'Your session expired while you were answering. Your answers are still here.',
  APP_CREATE_RELOGIN_CONFIRM: 'Log in again and create the app?',
  // The platform refuses a public-app create from the CLI (BEX-355). Three short
  // labelled lines rather than one paragraph: the fix, the caveat that stops the
  // user thinking they can flip it later, and the server's own sentence.
  //
  // `Brevo said:` is deliberate — the raw text is quoted rather than swallowed, so
  // if the platform ever rewords the rejection (and `isPublicDistributionRefusal`
  // stops recognising it) nothing was hidden in the meantime. The labels align at
  // one column so the three lines scan as a list.
  APP_CREATE_PUBLIC_REJECTED: (serverMessage: string): string =>
    "Public apps can't be created from the CLI yet — Brevo rejected this request.\n\n" +
    '  Do this:     re-run with `--distribution private`\n' +
    `  Note:        \`distribution_type\` is fixed at creation — \`${CLI.APP_UPLOAD}\` can't change it later\n` +
    `  Brevo said:  ${serverMessage}`,
  APP_CREATE_REDIRECT_PROMPT:
    'OAuth callback URL — where users are sent after authorizing your app:',
  APP_CREATE_REDIRECT_HINT: (cmd: string) =>
    `Tip: The default below is a local test-server callback URL, used when you run \`${cmd}\`. Keep it to test your app locally, then add your production callback URL when you go live.`,
  APP_CREATE_REDIRECT_ANOTHER: 'Add another redirect URL?',
  APP_CREATE_REDIRECT_EMPTY: 'Redirect URL cannot be empty',
  APP_CREATE_REDIRECT_INVALID: 'Invalid format. Must start with http:// or https://',
  APP_CREATE_PORT_IN_USE: (port: number, available: number) =>
    `Port ${port} is in use. Defaulting to port ${available}.`,
  APP_CREATE_PORT_SCAN_FAILED: (port: number) =>
    `Warning: Could not find a free port near ${port}. Defaulting to ${port} — it may conflict with a running process.`,
  APP_CREATE_LIMIT_REACHED:
    'You have reached the maximum number of OAuth apps allowed for your account. To make room, delete an existing app: brevo app delete',
  APP_CREATE_BOX_TITLE: 'App created',
  APP_CREATE_BOX_SCOPES_LABEL: 'Default scopes:',
  APP_CREATE_BOX_SCOPE_HINT: `You can add more scopes later by editing \`auth.scopes\` in app-config.json and running \`${CLI.APP_UPLOAD}\`.`,
  // Names the feature while there is only one of them, because the picker that used
  // to name it is no longer asked (a list of one is not a question). With a second
  // feature in the manifest the label goes away and the picker returns — see
  // `promptFeatureType`.
  APP_SCAFFOLD_FEATURE_CONFIRM: (label?: string) =>
    label ? `Scaffold the ${label}?` : 'Do you want to scaffold a feature?',
  // `written` counts files actually put on disk, `total` the files the project has —
  // and they differ whenever a merge kept what was already there. Reporting only
  // `written` printed "created (0 files)" directly above a five-file tree, which read
  // as a failure. See `scaffoldFileCount`, which both scaffold reports share.
  APP_CREATE_BASE_SUCCESS: (written: number, total: number) =>
    `Project structure ${scaffoldFileCount('created', written, total)}`,
  APP_CREATE_BASE_ONLY_NEXT: (cdDir?: string): string[] =>
    numberedSteps(cdDir, [[CLI.APP_SCAFFOLD, 'add a feature — e.g. the OAuth test server']]),
  APP_CREATE_JSON_SCAFFOLD_DIR_EXISTS: (dir: string) =>
    `Skipped scaffold: directory already exists (${dir}). cd into it and run \`${CLI.APP_SCAFFOLD}\` to add a feature.`,
  APP_CREATE_DIR_EXISTS_SKIPPED: (dir: string) =>
    `Skipped scaffolding: directory already exists (${dir}). cd into it and run \`${CLI.APP_SCAFFOLD}\` to add a feature.`,
  APP_CREATE_ALREADY_LINKED: (name: string) =>
    `App "${name}" is already linked in this directory (app-config.json found). Move to a different directory to create a new app, or run \`${CLI.APP_SCAFFOLD}\` here to add a feature to this project.`,
  APP_CREATE_DIR_UNRESOLVED: 'Could not resolve the output directory for scaffolding.',
  APP_CREATE_UI_NEXT: (cdDir?: string): string[] =>
    numberedSteps(cdDir, [
      [CLI.APP_UPLOAD, 'validate and save your configuration'],
      [CLI.APP_INSTALL(), 'make it available in an account'],
    ]),

  // App create — UI app (BEX-290). Moved here from `preview-messages.ts` at UI-apps GA.
  // Placement choices are read from the platform's extension-point registry at prompt
  // time (BEX-361) — fetch-only, no local fallback, so a partner can never author a slot
  // the platform doesn't have. Two loads: the record pages, then the placements on the
  // pages that were picked.
  APP_CREATE_UI_PAGES_SPINNER: 'Loading record pages...',
  APP_CREATE_UI_POINTS_SPINNER: 'Loading placements...',
  APP_CREATE_UI_POINTS_FETCH_FAILED:
    'Could not load the available placements from the Brevo API — the UI-app flow needs them to offer where your app can appear. Check your connection and try again. Creating an OAuth app does not need this and still works.',
  APP_CREATE_UI_POINTS_EMPTY:
    'The Brevo API returned no available placements for UI apps. This usually means the extension-point registry has not been seeded in this environment — try again later.',
  // Raised when the registry has rows, but none of them can serve the chosen extension
  // type. Distinct from the empty case: the fix is a different integration type, not
  // waiting for a seed.
  APP_CREATE_UI_POINTS_NONE_FOR_TYPE: (extensionType: string) =>
    `None of the available placements can host a "${extensionType}" extension. This environment's extension-point registry may predate it — try again later.`,
  // Non-interactive UI app creation (--ui-config / --ui-app). This iteration only
  // supports actionLink — iframeExtension/legacyComponent are refused here, before
  // the shared validateUiApp() runs, so the message is specific to this entry point
  // rather than the generic "unsupported extension_type" one validateUiApp raises
  // for a hand-edited app-config.json.
  APP_CREATE_UI_NONINTERACTIVE_EXTENSION_TYPE: (extensionType: string) =>
    `Non-interactive UI app creation only supports "actionLink" today (got "${extensionType}"). Create the app interactively instead, or edit app-config.json and use \`brevo app upload\` for other extension types.`,
  APP_CREATE_UI_NONINTERACTIVE_BOTH_INPUTS:
    '--ui-config and --ui-app cannot be used together. Choose one.',
  APP_CREATE_UI_NONINTERACTIVE_MISSING_FLAGS: (flags: string[]) =>
    `Missing required flag(s) for --ui-app: ${flags.join(', ')}.`,
  APP_CREATE_UI_NONINTERACTIVE_OAUTH_FLAG: (flag: string) =>
    `${flag} is for OAuth apps only and cannot be combined with --ui-config or --ui-app.`,
  APP_CREATE_UI_NONINTERACTIVE_CONFIG_INVALID: (file: string, reason: string) =>
    `Could not read --ui-config "${file}": ${reason}`,
  // --ui-config reads a FIXED key set and drops everything else, so a key it does not
  // read has to be refused by name rather than ignored: silently dropping `iframe_href`,
  // `layout`, `modal_size`, `modal_height` or `sandbox` would create an app that renders
  // differently from the file that asked for it, with no error anywhere. All five are
  // `iframeExtension`-only fields and both non-interactive routes author `actionLink`, so
  // there is no version of this file that could carry one and be honoured. They ARE authorable elsewhere — in an
  // iframe app's `app-config.json` — which is what the second sentence points at.
  APP_CREATE_UI_NONINTERACTIVE_UNSUPPORTED_KEY: (key: string) =>
    `"${key}" is not supported by --ui-config: it applies to "iframeExtension" entries only, and non-interactive UI app creation authors "actionLink". Create the app interactively instead, or add it to the \`ui_app\` block in app-config.json and run \`${CLI.APP_UPLOAD}\`.`,
  // The other silent-drop class, and a different failure: these are not authored ANYWHERE.
  // The platform stamps them onto the stored snapshot — `link_target` is injected by
  // `app upload`, `extension_point_name` is derived from the slug, `version` is
  // server-managed — and the CLI strips them off the echo so none reaches
  // `app-config.json`. (`sandbox` is NOT in this class any more: a private app's iframe
  // entry may author one, so `--ui-config` refuses it as iframe-only instead.) So the advice cannot be "put it in app-config.json instead"; it is
  // "delete it", the same thing `validateUiApp` says about a root `link_target`.
  APP_CREATE_UI_NONINTERACTIVE_SERVER_OWNED_KEY: (key: string) =>
    `"${key}" is not supported by --ui-config: the Brevo platform owns it and stamps it onto the stored app itself. It is never authored in the ui_app block — not here, and not in app-config.json. Remove it from the file.`,
  APP_CREATE_UI_NONINTERACTIVE_UNKNOWN_RECORD_PAGE: (page: string, valid: string[]) =>
    `Unknown --record-page "${page}". Valid record pages: ${valid.join(', ')}.`,
  APP_CREATE_UI_NONINTERACTIVE_UNKNOWN_PLACEMENT: (
    placement: string,
    page: string,
    valid: string[],
  ) =>
    `Unknown --placement "${placement}" for record page "${page}". Valid placements: ${valid.join(', ')}.`,
  // Single-select (BEX-426): the interactive flow authors exactly one placement, because
  // the CTA fields (label, more_info, destination) live per placement now and asking them
  // per page would multiply the prompt count. More placements are added by hand as further
  // `surface_point_list` entries in app-config.json — the box hint says so.
  APP_CREATE_UI_SURFACE_PROMPT: 'Which record page should it appear on?',
  // The placement prompt on the picked page: an app takes exactly one spot on a page.
  // Replaces the old kind-then-place pair (kind is a property of the slot, not a question
  // — a partner picking "Header menu" has already said they want a menu entry) and the
  // grouped multi-select that briefly followed it.
  APP_CREATE_UI_PLACEMENT_PAGE_PROMPT: (page: string) =>
    `Where should it appear on the ${page} page?`,
  // Integration type — asked SECOND, before any placement, because it is the decision a
  // partner arrives with. Iframe is back since the iframe-extension launch (it was removed
  // 2026-08-19 while authoring wasn't ready) but is offered only on a PRIVATE app —
  // iframe extensions are private-only in v1, and the same rule is enforced by
  // `validateConfig` locally and by the platform at upload/create.
  APP_CREATE_UI_INTEGRATION_PROMPT: 'What type of integration are you adding?',
  APP_CREATE_UI_INTEGRATION_EXTERNAL_LINK: 'Link (Opens your URL in a new tab)',
  APP_CREATE_UI_INTEGRATION_MODAL_IFRAME: 'Iframe (Embeds your page inside Brevo)',
  // Each field renders in two places (`label` is the menu entry's text AND a card's CTA
  // button; `more_info` is the menu entry's second line AND a card's description) and
  // `redirect_link`'s query-param behaviour is easy to miss — all three explanations stay
  // INLINE in the prompt, not on a separate `Tip:` line above it (an earlier draft tried
  // that, mirroring `APP_CREATE_REDIRECT_HINT`; reverted — that hint is genuinely
  // supplementary, a pre-filled default the prompt still makes sense without, while what
  // these fields render as is the meaning of the question itself. Push that above the
  // prompt and a partner who has scrolled past the tip is left answering a bare `Label:`
  // with nothing to go on). Tightened instead of the original compound sentences, and the
  // redirect-link prompt no longer carries its own example — the created-app box already
  // prints a live one (`renderExampleContextUrlLines`), so the prompt only needs to warn
  // the behaviour exists, not demonstrate it twice.
  APP_CREATE_UI_LABEL_PROMPT: 'Label — the menu entry’s text, and the card’s button text:',
  APP_CREATE_UI_MORE_INFO_PROMPT:
    'More info (optional) — the menu entry’s subtext, and the card’s description:',
  APP_CREATE_UI_REDIRECT_LINK_PROMPT:
    'Redirect link — the destination URL (record context arrives as query params):',
  APP_CREATE_UI_BOX_TITLE: 'UI app created',
  // `label` labels the menu entry (BEX-290). The one piece of rendered text that has
  // no field is a CARD's title, which is the app name — worth saying, since it is now
  // the only place a partner might hunt for a field that doesn't exist.
  APP_CREATE_UI_BOX_LABEL_NOTE: (label: string, appName: string) =>
    `The menu entry is labelled "${label}". On a card that text becomes the button, and the card's title is the app name ("${appName}").`,
  // Record context reaches the partner's endpoint as query parameters only — there is
  // no path templating — so the summary prints the exact URL shape to build against.
  APP_CREATE_UI_BOX_EXAMPLE_URL_LABEL: 'Brevo will open, for example:',
  APP_CREATE_UI_BOX_EXAMPLE_URL_NOTE:
    'Values are placeholders. Read them as query parameters — the path is never templated.',
  // Also the pointer to MORE placements: the flow authors one, and each further one is a
  // hand-written `surface_point_list` entry carrying its own label and destination.
  APP_CREATE_UI_BOX_HINT: `Edit the \`ui_app\` block in app-config.json to change any of this — add more placements as extra \`surface_point_list\` entries, each with its own label and destination URL — then run \`${CLI.APP_UPLOAD}\`.`,
  // The private-only rule (iframe-extension v1), enforced in three places that all say the
  // same thing: the create prompt only offers Iframe on a private app, this message refuses
  // a hand-authored combination locally before any round trip, and the platform 400s it at
  // upload/create. Named the same way the server's own refusal is, so the two read as one
  // rule rather than two opinions.
  APP_UI_IFRAME_PRIVATE_ONLY:
    'ui_app.extension_type "iframeExtension" requires distribution_type "private" — iframe extensions are private-only. Change distribution_type to "private", or use "actionLink".',

  // Asked only for an Iframe on a WIDGET slot (an action slot's menu entry must open
  // something, so it is always a modal). BOTH answers are written to the entry, the
  // default included: an authored `layout: "modal"` says in the file what an absent key
  // only implies, and a reader of app-config.json never has to know the fallback.
  APP_CREATE_UI_LAYOUT_PROMPT: 'How should it appear on the page?',
  APP_CREATE_UI_LAYOUT_MODAL: 'Opens in a modal (card button)',
  APP_CREATE_UI_LAYOUT_INLINE: 'Embedded directly on the page',
  // Modal size — asked for every iframe entry that actually OPENS a modal: an action
  // slot's menu entry always does, and a widget slot does too unless its layout answer
  // was `inline` (an inline card embeds the page in place and opens nothing). So the
  // gating is NOT the layout question's — that one is widget-only, this one is
  // "everything except inline".
  //
  // Large is the default and IS written to the entry, the same contract as the layout
  // question above: the entry records the size it opens at rather than implying it by an
  // absent key. The prompt pre-SELECTS it rather than listing it first, so a bare Enter
  // still lands on the platform's own default.
  APP_CREATE_UI_MODAL_SIZE_PROMPT: 'How big should the modal be?',
  APP_CREATE_UI_MODAL_SIZE_SMALL: 'Small',
  APP_CREATE_UI_MODAL_SIZE_MEDIUM: 'Medium',
  APP_CREATE_UI_MODAL_SIZE_LARGE: 'Large (default)',
  // Card height — asked for the one presentation where the card IS the embedded page:
  // an Iframe whose layout answer was `inline`. A modal sizes itself from `modal_size`
  // above, and every other placement keeps the silent seed, so this is the narrowest of
  // the three presentation questions.
  //
  // Carries its own example because the answer is a CSS length rather than a choice from
  // a list — the grammar (a positive integer with an explicit px or % unit) is not
  // guessable from a bare prompt, and the validator that enforces it is the one
  // `app upload` runs on the file. The slot's own `default_size.height` is pre-filled
  // where the registry declares one, so the example teaches the shape while the
  // pre-fill offers the platform's answer; a blank answer keeps that seed either way.
  APP_CREATE_UI_CARD_HEIGHT_PROMPT: 'Card height — how tall the embedded page is (e.g. 300px):',
  // The iframe counterpart of the redirect-link question: same slot in the flow, different
  // field — the answer lands in `iframe_href`, and the page opens INSIDE Brevo rather than
  // in a new tab, which is what the wording has to make unmistakable.
  //
  // Says "inside Brevo", not "in the modal": this question is asked BEFORE the layout one,
  // so at this point a widget placement may still turn out to be `inline`, which embeds the
  // page in the card and opens no modal. Naming the modal here would contradict the very
  // next question's own answer — and it is the same misnomer the `modal_iframe_url` →
  // `iframe_href` rename removed from the field.
  APP_CREATE_UI_IFRAME_HREF_PROMPT:
    'Iframe URL — the page Brevo embeds in the record (record context arrives in the embed token, not the URL):',
  // The create-time counterpart of the platform's own refusal: `layout` is only
  // meaningful on a placement that renders a card, so stamping it onto a row that
  // renders none would author a block the upload endpoint 400s on. Named per entry, in
  // the `ui_app.surface_point_list["<slug>"].<field>` shape `validateUiApp` uses, so the
  // two refusals read the same whichever one a partner meets first.
  APP_CREATE_UI_LAYOUT_NOT_WIDGET: (slug: string) =>
    `ui_app.surface_point_list["${slug}"].layout cannot be authored on this placement — it renders no card, so there is nothing to embed inline. Only widget placements take a layout.`,
  // The iframe-permissions question (BEX-498): private iframe apps only, and only when the
  // picked slot's registry row publishes a sandbox policy.
  APP_CREATE_UI_SANDBOX_PROMPT: 'Does your page need extra iframe permissions?',

  // The platform's per-account Unleash rollout gate on iframe-extension authoring
  // (bo-be `app-store-bo-be-iframe-extension`, checked by `validateIframeDistribution`
  // alongside the private-only rule). Unlike that rule — which `uiAppType.validateConfig`
  // already catches locally before any round trip — the flag is per-account and the CLI
  // holds no copy of it (same reasoning as `isPublicDistributionRefusal` just above and
  // CLAUDE.md's standing rule), so this can only translate the server's answer.
  //
  // `Brevo said:` is deliberate, for the same reason `APP_CREATE_PUBLIC_REJECTED` quotes
  // it: if the platform ever rewords the rejection (and `isIframeExtensionDisabledRefusal`
  // stops recognising it), nothing is hidden in the meantime.
  APP_CREATE_UI_IFRAME_DISABLED: (serverMessage: string): string =>
    "This account can't create iframe extensions yet — Brevo rejected this request.\n\n" +
    '  Do this:     choose Link instead, or ask Brevo to enable iframe extensions for this account\n' +
    `  Brevo said:  ${serverMessage}`,

  // The framing/CSP checklist (BEX-498), printed after a successful iframe create and
  // pointed to after an iframe upload. Deliberately generic about origins — it says
  // "Brevo's app origin" and names no hostname, because the CLI cannot know which
  // origin(s) a given environment frames from.
  APP_IFRAME_CHECKLIST_TITLE: 'Before your iframe renders',
  APP_IFRAME_CHECKLIST_LINES: [
    "Your page loads inside a frame on Brevo's app origin. A frame the browser blocks shows blank, with no error in the CLI.",
    '',
    '1. Do not send X-Frame-Options: DENY or SAMEORIGIN.',
    "2. If you send a Content-Security-Policy, frame-ancestors must allow Brevo's app origin(s) or be omitted.",
    '3. iframe_href must be an absolute https:// URL. http://localhost is accepted for local development, but Brevo sends no embed token to an http:// page.',
    '4. Do not rely on third-party cookies inside the frame (Safari and Firefox block or partition them). Brevo puts no record context in the iframe URL: use @getbrevo/embed-sdk in the page (createEmbed(), await embed.ready()) and send its short-lived token to your server, which verifies it (verifyToken) and reads the context (record, user, account) from it.',
    '5. The platform sets the iframe sandbox default. A private app may add permissions from the list the platform allows for the slot (including allow-same-origin, which the default no longer grants), by adding a "sandbox" string to the entry; anything else is refused.',
  ],
  APP_IFRAME_CHECKLIST_UPLOAD_HINT:
    'Before your iframe renders: your page must allow framing by non-same-origin parents (no X-Frame-Options DENY/SAMEORIGIN; frame-ancestors must allow the Brevo app origin). A blocked frame shows blank with no CLI error.',

  // App create — M2M (machine-to-machine) OAuth apps.
  //
  // An M2M app uses the `client_credentials` grant: the partner's own server holds the
  // credentials and calls the API as itself, so there is no Brevo user to redirect and no
  // callback to register. That is the whole reason this path exists as its own branch —
  // every OAuth string above assumes a redirect URL.
  //
  // It is also CREATE-ONLY: nothing is written to disk, so none of the copy here may
  // mention `app-config.json`, `cd`, `app upload` or `app scaffold` as a next step. The
  // absence is stated once, in APP_CREATE_M2M_NEXT, rather than left for the partner to
  // discover by running a command that has nothing to read.
  //
  // Scopes are collected two ways, and both are reachable: a multi-select over the IdP's
  // live catalog (the normal path), and the free-text prompt below when that catalog
  // cannot be read. The picker copy therefore may not be the only place a rule is
  // stated — anything the partner must know about M2M scopes has to survive the
  // fallback too, which is why the reminder to name every needed scope lives in
  // APP_CREATE_M2M_SCOPES_FIXED and is printed on both paths.
  //
  // NOTE (BEX-486): scopes are no longer permanent — `brevo app scopes update` can
  // change them after creation — so this copy, despite its constant name, must not
  // claim otherwise. The name is kept (renaming touches every call site for no
  // behavioural gain); only the wording changed.
  APP_CREATE_M2M_SCOPES_FIXED: (updateCmd: string) =>
    `Select every scope this app needs — you can add or remove scopes later with \`${updateCmd}\`.`,
  APP_CREATE_M2M_SCOPES_PICKER_SPINNER: 'Loading available scopes...',
  APP_CREATE_M2M_SCOPES_PICKER_PROMPT: 'Which scopes does this app need?',
  // The trailing half of a selectable section heading — the category's own label from the
  // IdP precedes it, and the two are styled differently, which is why this owns only the
  // phrase. Says the count because that number IS the breadth being granted, and an M2M
  // grant has no consent screen where anyone reads it back.
  APP_CREATE_M2M_SCOPES_SECTION_ALL: (count: number) => `— all ${count} scopes`,
  // Named for what the partner does next, not for what broke: the catalog read is a
  // convenience, and typing the names is still a supported way to answer.
  APP_CREATE_M2M_SCOPES_CATALOG_UNAVAILABLE: (cmd: string) =>
    `Could not load the scope catalog, so scopes have to be typed. Run \`${cmd}\` once the connection is back to see every scope your account can grant.`,
  APP_CREATE_M2M_SCOPES_PROMPT: 'Scopes (comma-separated):',
  APP_CREATE_M2M_SCOPES_HINT: (cmd: string, updateCmd: string) =>
    `Tip: Run \`${cmd}\` in another terminal to see every scope your account can grant. You can add or remove scopes later with \`${updateCmd}\`.`,
  APP_CREATE_M2M_SCOPES_EMPTY: 'Enter at least one scope.',
  APP_CREATE_M2M_BOX_SCOPES_LABEL: 'Scopes:',
  // Deliberately NOT `APP_CREATE_BOX_SCOPE_HINT`, which tells the user to edit
  // `auth.scopes` in app-config.json — a file an M2M app does not have.
  //
  // Every line is kept inside the box's content budget (terminal width minus chrome,
  // so ~74 columns on a standard 80-column terminal) rather than written as prose and
  // left to `printBox` to fold: a wrapped command or URL is no longer copy-pasteable,
  // and the continuation indent reads as a second step. That budget is also why the
  // command shown is `--app-id` alone with `--reveal-secret` named on the next line —
  // both flags plus a 36-character app UUID is 83 columns and cannot fit either way.
  //
  // Step 2 names `brevo app token` and nothing else. It used to spell out the raw
  // `client_credentials` request against the IdP's token endpoint, which predates that
  // command; now that the CLI mints the token itself, printing both would offer the
  // harder route as an equal option on the one screen where the partner has just
  // created the app and wants to see it work.
  APP_CREATE_M2M_NEXT: (appId: string): string[] => [
    '1. Read the credentials back at any time:',
    `   ${CLI.APP_CREDENTIALS(appId)}`,
    '   Add `--reveal-secret` to print the client secret.',
    '',
    '2. Mint a short-lived access token:',
    `   ${CLI.APP_TOKEN(appId)}`,
    '   Add `--scope "<a,b,c>"` to narrow it to some of the granted scopes.',
    '',
    `No project files were written: an M2M app has no app-config.json, so \`${CLI.APP_UPLOAD}\` and \`${CLI.APP_SCAFFOLD}\` do not apply to it.`,
  ],

  // App create — M2M flag combinations. Every one of these is checked before the first
  // prompt, so a bad invocation costs the caller nothing; see `assertM2mFlags`.
  APP_CREATE_M2M_SCOPES_REQUIRED: `\`--m2m\` needs \`--scopes\` at creation time — there is no app-config.json to seed them from later, though scopes can still be changed afterwards with \`${CLI.APP_SCOPES_UPDATE()}\`. Example: \`--m2m --scopes "contacts:read,crm:read"\`.`,
  // Refused rather than ignored: a consent-based create always sends the default scope
  // set, so silently dropping `--scopes` would leave the caller believing they had
  // narrowed an app that in fact got the defaults.
  APP_CREATE_M2M_SCOPES_WITHOUT_M2M: `\`--scopes\` only applies to an M2M app — pass \`--m2m\` as well. A consent-based OAuth app is created with the default scopes; change them by editing \`auth.scopes\` in app-config.json and running \`${CLI.APP_UPLOAD}\`.`,
  APP_CREATE_M2M_REDIRECT_URI: `\`--m2m\` can't be combined with \`--redirect-uri\` — an M2M app calls the API as itself, so there is no user to redirect and no callback to register.`,
  APP_CREATE_M2M_UI_FLAG: (flag: string) =>
    `\`--m2m\` can't be combined with \`${flag}\` — an app is either an OAuth app or a UI app, not both.`,
  APP_CREATE_M2M_PUBLIC: `\`--m2m\` requires \`--distribution private\` — the machine-to-machine flow is only available for private apps.`,

  // App scopes update (BEX-486) — change an existing M2M app's granted scopes.
  //
  // ASSUMPTION pending BEX-481 (the backend scopes-update API, "Ready for dev" as of this
  // writing): the endpoint contract this command sends is built from BEX-481's own spec,
  // not a live implementation — see the plan doc for BEX-486.
  //
  // Design note: there is deliberately no `--mode append|replace` flag. The interactive
  // picker is genuinely pre-selected with the app's CURRENT scopes (`promptScopeSelection`'s
  // `preselected` in `scope-prompts.ts` pre-checks each box), so what a partner ticks/unticks
  // there already IS the complete desired set. The TYPED fallback (catalog unreadable) is
  // weaker: inquirer 8's `input` prompt does not write `default` into an editable line — it
  // only shows it as a dim hint and substitutes it if the line is submitted EMPTY — so
  // `promptTypedScopeList`'s `prefill` cannot make someone's partial edit start from the
  // full list. `APP_SCOPES_UPDATE_TYPED_INTRO` below exists to close that gap in words
  // instead: it tells the partner the current scopes and that Enter alone keeps them, so
  // typing anything is understood as typing the COMPLETE new list, not an addition to it.
  // Either way the server can always treat the request as a plain replace — there is no
  // separate delta to reconcile, and no ambiguity about whether an omitted scope should be
  // dropped, as long as the partner reads that reminder on the typed path.
  APP_SCOPES_UPDATE_SELECT: 'Select an M2M app to update:',
  APP_SCOPES_UPDATE_SPINNER: 'Updating scopes...',
  APP_SCOPES_UPDATE_NO_M2M_APPS:
    'No M2M apps found in this account. Scopes can only be updated on an app created with `--m2m`.',
  APP_SCOPES_UPDATE_NOT_M2M: (appId: string) =>
    `App ${appId} is not an M2M app — only an M2M app's scopes can be changed with this command.`,
  // Refuses BEFORE the scope prompt when there's no terminal to show it on. Distinct from
  // `APP_SELECT_NON_INTERACTIVE` (the app picker's own refusal): by the time this fires the
  // app has already been named (via `--app-id` or that picker) — what can't be shown here is
  // the SCOPE picker, a different prompt with a different fix (`--scopes`, not `--app-id`).
  APP_SCOPES_UPDATE_SCOPES_REQUIRED: (cmd: string) =>
    `\`--scopes\` is required when scripting — there is no terminal to prompt for scopes on. Example: \`${cmd}\`.`,
  // Printed instead of `APP_CREATE_M2M_SCOPES_FIXED` when the picker opens with existing
  // scopes already ticked — that message's "select every scope this app needs" reads oddly
  // once the boxes already reflect a grant, and would say nothing about editing them.
  APP_SCOPES_UPDATE_PICKER_INTRO:
    "Already-granted scopes are pre-selected below — untick to remove, tick more to add. What you submit becomes the app's complete set of scopes.",
  // Printed instead of `APP_CREATE_M2M_SCOPES_HINT` on the typed-fallback path when there
  // ARE current scopes to show (i.e. always, for `app scopes update` — `app create` has
  // none and keeps the plain hint). Says explicitly that Enter-with-no-input keeps the
  // list shown, because inquirer does NOT pre-populate the editable line — see the design
  // note above. Without this a partner could reasonably type just the scope they meant to
  // ADD and silently lose the rest.
  APP_SCOPES_UPDATE_TYPED_INTRO: (current: readonly string[]) =>
    `Current scopes: ${current.length ? current.join(', ') : '(none)'} — press Enter to keep them as-is, or type the complete new list (not just what's being added).`,
  APP_SCOPES_UPDATE_NO_CHANGE: (appId: string) =>
    `No change: app ${appId} already has exactly these scopes.`,
  // The one message that must foreground a REMOVAL: a scope the app currently has, but
  // that isn't in the submitted list, silently disappears unless this line calls it out —
  // easy to miss on the typed-fallback path, where the field starts pre-filled but nothing
  // stops someone deleting more than they meant to.
  APP_SCOPES_UPDATE_DIFF: (
    current: readonly string[],
    next: readonly string[],
    added: readonly string[],
    removed: readonly string[],
  ): string => {
    const lines = [
      `Current scopes: ${current.length ? current.join(', ') : '(none)'}`,
      `New scopes:     ${next.length ? next.join(', ') : '(none)'}`,
    ];
    if (added.length) lines.push(`  + ${added.join(', ')}`);
    if (removed.length) {
      lines.push(`  ⚠ this will REMOVE: ${removed.join(', ')}`);
    }
    return lines.join('\n  ');
  },
  APP_SCOPES_UPDATE_CONFIRM: (appLabel: string, appId: string) =>
    `Set the scopes on "${appLabel}" (${appId}) to this list?`,
  APP_SCOPES_UPDATE_CANCELLED: 'Cancelled — no scopes were changed.',
  APP_SCOPES_UPDATE_SUCCESS: (appId: string, scopes: readonly string[]) =>
    `Updated app ${appId}. Scopes: ${scopes.length ? scopes.join(', ') : '(none)'}`,

  // App token (BEX-482) — mint a short-lived M2M access token for an app.
  //
  // ASSUMPTION pending the "brevo app token [Backend]" ticket (not yet built at the time
  // this command was written): the endpoint contract this command sends is a reasonable
  // guess, not a verified implementation — see the plan doc for BEX-482. A server error
  // shape this command doesn't recognize is not swallowed: `mapTokenError` in
  // `commands/app/token.ts` only remaps the codes it knows and rethrows anything else
  // unchanged, so the server's own message still reaches the partner.
  APP_TOKEN_SELECT: 'Select an M2M app to mint a token for:',
  APP_TOKEN_MINT_SPINNER: 'Minting token...',
  APP_TOKEN_NO_M2M_APPS:
    'No M2M apps found in this account. A token can only be minted for an app created with `--m2m`.',
  APP_TOKEN_NOT_M2M: (appId: string) =>
    `App ${appId} is not an M2M app — only an M2M app can mint an access token with this command.`,
  APP_TOKEN_UNAUTHORIZED: (appId: string) =>
    `Not authorized to mint a token for app ${appId}. Run \`${CLI.LOGIN}\` again, or confirm this account can manage that app.`,
  APP_TOKEN_SCOPE_NOT_GRANTED: (appId: string) =>
    `One or more requested scopes are not granted to app ${appId}. Check granted scopes with \`${CLI.APP_CREDENTIALS(appId)}\`, or omit \`--scope\` to request the app's full granted set.`,
  APP_TOKEN_MALFORMED_RESPONSE:
    'The server returned a token response the CLI does not recognize. Try again, or check for a CLI update.',
  APP_TOKEN_SUCCESS: (expiresIn: number) => `Minted an access token, valid for ${expiresIn}s.`,

  // App secret rotate (BEX-484) — rotate an app's client secret.
  //
  // Eligibility is `isSecretRotatable` in `services/app.ts`: an M2M app, or a consent-based
  // OAuth app that is not publicly distributed. The copy below therefore names "M2M or
  // private OAuth" rather than M2M alone — it was M2M-only when first written.
  //
  // Why a public app is refused: it is registered as a PUBLIC OAuth client (PKCE), and a
  // public client has no secret at all — brevo-oauth-service only assigns one when the
  // client is confidential, and its rotate route answers "cannot rotate secret for public
  // client". So there is nothing to rotate, which is a different statement from the one
  // this copy used to make ("its secret is in use by every account that installed it").
  // That reason was wrong, and wrong in a way that would send a partner looking for a
  // secret they never had.
  //
  // UI and function apps are refused because this command does not support them — NOT for
  // want of a secret. A private iframe UI app has a signing client with a real secret, and
  // the platform will rotate it; the CLI simply does not expose that here.
  //
  // A server error shape this command doesn't recognize is not swallowed: `mapRotateError`
  // in `commands/app/secret-rotate.ts` only remaps the codes it knows and rethrows
  // anything else unchanged, so the server's own message still reaches the partner.
  //
  // Unlike `app credentials`/`app create`, the rotated secret is printed in full
  // immediately rather than hidden behind `--reveal-secret` — the whole point of this
  // command is to hand back the new secret, including for CI-driven rotation, where the
  // reveal-gate's TTY requirement would make the command unable to ever return the value
  // it exists to produce. The confirmation prompt below still gates the destructive
  // ACTION (the old secret stops working immediately); it is not a reveal-gate.
  APP_SECRET_ROTATE_SELECT: 'Select an app to rotate the secret for:',
  APP_SECRET_ROTATE_SPINNER: 'Rotating secret...',
  APP_SECRET_ROTATE_NO_ELIGIBLE_APPS:
    'No app in this account can have its secret rotated. This works on M2M apps and private OAuth apps.',
  APP_SECRET_ROTATE_NOT_ELIGIBLE: (appId: string) =>
    `App ${appId} cannot have its secret rotated with this command. It works on M2M apps and private OAuth apps. Public OAuth apps use PKCE and have no client secret to rotate, and UI and function apps aren't supported by this command.`,
  APP_SECRET_ROTATE_UNAUTHORIZED: (appId: string) =>
    `Not authorized to rotate the secret for app ${appId}. Run \`${CLI.LOGIN}\` again, or confirm this account can manage that app.`,
  APP_SECRET_ROTATE_MALFORMED_RESPONSE:
    'The server returned a secret-rotation response the CLI does not recognize. Try again, or check for a CLI update.',
  APP_SECRET_ROTATE_CONFIRM: (appLabel: string, appId: string) =>
    `This immediately invalidates the current secret for "${appLabel}" (${appId}) — any caller still using it will start failing. Continue?`,
  APP_SECRET_ROTATE_CANCELLED: 'Cancelled — the secret was not rotated.',
  // Asked AFTER the rotate confirmation above, so declining the rotation never reaches it.
  // `--revoke-active-tokens` answers it ahead of time; a `--yes` run never asks and never
  // revokes unless that flag is present.
  //
  // The copy deliberately does NOT say "revoke all access tokens". The platform deletes the
  // app's stored token records — each holding an access and a refresh token — which stops
  // renewal and forces every integration to re-authorize. Access tokens already issued are
  // stateless and keep working until they expire. Someone rotating after a leak would read
  // the shorter wording as an immediate cut-off and stop looking for the real containment
  // step, so every string on this path says what actually happens.
  APP_SECRET_ROTATE_REVOKE_CONFIRM:
    "Also revoke this app's stored tokens? Every integration will have to re-authorize, but access tokens already issued keep working until they expire.",
  APP_SECRET_ROTATE_SUCCESS: (appId: string) => `Rotated the client secret for app ${appId}.`,
  // The two value lines under the success message. Indentation stays at the call site
  // (same pattern as APP_SECRET_ROTATE_STORE_HINT below).
  APP_SECRET_ROTATE_SECRET_LINE: (secret: string) => `Client secret: ${secret}`,
  APP_SECRET_ROTATE_GRACE_LINE: (until: string) => `Old secret valid until: ${until}`,
  // Printed only when revocation was asked for AND the server reported a count; `0` is a
  // real answer and prints. The count is of stored token RECORDS, not of access tokens
  // stopped — hence the note line, which always accompanies it.
  APP_SECRET_ROTATE_REVOKED_LINE: (count: number) =>
    `Revoked ${count} stored token ${count === 1 ? 'record' : 'records'}.`,
  APP_SECRET_ROTATE_REVOKED_NOTE:
    'Integrations must re-authorize; access tokens already issued remain valid until they expire.',
  // Printed when revocation was requested but the server reported no count at all. The
  // likeliest cause is a Brevo environment whose backend predates the flag and ignores it:
  // it rotates, answers 200, and revokes nothing. Silence there would read as success, which
  // is the worst possible outcome for someone rotating after a leak — so say it plainly
  // rather than let an un-revoked app look contained.
  APP_SECRET_ROTATE_REVOKE_UNCONFIRMED:
    'The secret was rotated, but this Brevo environment reported no token revocation — it may not support revoking tokens yet. Treat the existing tokens as still valid and verify before relying on them being gone.',
  APP_SECRET_ROTATE_STORE_HINT:
    'Store this secret in a secret manager now — it will not be shown again by this command.',

  // App install / uninstall — per-account availability for UI apps (BEX-290).
  // Moved here from `preview-messages.ts` at UI-apps GA.
  APP_INSTALL_SELECT: 'Select an app to install:',
  /**
   * How an account is named in every install/uninstall line.
   *
   * The bare ID was not enough. Two of the three resolution paths choose the account
   * *for* the user — their own account, or one picked from the sub-account listing — and
   * someone who never typed an identifier has nothing to check a bare number against. So
   * the company name leads and the identifier follows in parentheses, the same order the
   * sub-account picker already used.
   *
   * `self` marks the plain-account path, where the identifier is the caller's
   * `organization_id` and may be a UUID rather than a number. It is spelled out as "your
   * own account" instead of taking the picker's `Account ID:` prefix, because that prefix
   * names a numeric sub-account ID and this is a different identifier — the same reason
   * the picker avoids calling it a user ID. The label itself says "org ID" rather than
   * plain "ID" for the same reason: it's the organization ID, not a generic identifier.
   *
   * With no name and not self the result is `account 99999`, which is exactly the wording
   * these messages carried before names were added — so the explicit `[account-id]` path,
   * the one CI uses, is unchanged byte for byte.
   */
  APP_INSTALL_ACCOUNT_LABEL: (accountId: string, companyName?: string, self?: boolean): string => {
    const name = companyName?.trim();
    if (self) {
      return name
        ? `${name} (your own account, org ID ${accountId})`
        : `your own account (org ID ${accountId})`;
    }
    return name ? `${name} (account ${accountId})` : `account ${accountId}`;
  },
  /**
   * Header of the pre-confirmation summary. Says "on the server" because that is the whole
   * point of the box: an install serves the configuration the last successful `app upload`
   * stored, so what a partner needs to see before confirming is the stored copy — not the
   * `app-config.json` sitting in front of them, which may have moved on since.
   */
  APP_INSTALL_SUMMARY: 'Installing this configuration (as stored on the server):',
  // Only reachable on a server build that answers the read without a version. The install
  // gate needs one, so in practice this is a "the server told us nothing" placeholder
  // rather than a state a partner can get into by not uploading.
  APP_INSTALL_SUMMARY_NO_VERSION: '(unknown)',
  /**
   * Printed under the summary when the linked project's `ui_app` block no longer matches
   * the stored one. Not an error and not a gate: installing a previously uploaded
   * configuration is legitimate (that is what the server has, and it works), and the local
   * edits may well be work in progress. What the partner must not do is walk away believing
   * the account now renders the file they were just editing.
   */
  APP_INSTALL_CONFIG_DRIFT: `Your local app-config.json differs from the configuration above. The install uses what the server has stored — run \`${CLI.APP_UPLOAD}\` first if you meant to install your local changes.`,
  APP_INSTALL_UPLOAD_FIRST_CONFIRM: `Your local app-config.json has changes that are not uploaded yet. Upload them before installing?`,
  APP_INSTALL_UPLOAD_FIRST_FAILED: (reason: string) =>
    `The upload did not go through, so the install continues with the configuration the server has stored. Reason: ${reason}`,
  APP_INSTALL_CONFIRM: (name: string, appId: string, account: string) =>
    `Install app "${name}" (${appId}) into ${account}?`,
  APP_INSTALL_CANCELLED: 'Install cancelled.',
  APP_INSTALL_SUCCESS: (appId: string, account: string) =>
    `App ${appId} installed into ${account}.`,
  // Only a UI app is installed into an account. The rule is not new — the capability
  // matrix (`src/app-types/capabilities.ts`) has said so since it was written, and its
  // header names this as the example of a type-driven capability — but nothing on the
  // install path consulted it, so an OAuth app installed successfully and rendered
  // nothing. The installs endpoint has no app-type check of its own (same handler the
  // upload gate's note describes), so this is the only place the mistake can be caught.
  APP_INSTALL_NOT_UI_APP: (appId: string) =>
    `App ${appId} is an OAuth app, and only UI apps are installed into an account. An OAuth app becomes usable when a user authorizes it, so there is nothing to install.\n\n  \`${CLI.APP_LIST}\` shows each app's type.`,
  // Gated as well as install, deliberately. The asymmetry with the *upload* gate is real
  // and intended: that one is skipped here because an app installed by an older CLI must
  // stay removable, whereas an OAuth app has no install to remove in the first place. The
  // one case this does strand is an OAuth app installed by a CLI that predates this
  // check — `brevo app uninstall` can no longer reach it. Accepted: the record it would
  // remove is one nothing reads.
  APP_UNINSTALL_NOT_UI_APP: (appId: string) =>
    `App ${appId} is an OAuth app, and only UI apps are installed into an account, so there is nothing to uninstall.\n\n  \`${CLI.APP_LIST}\` shows each app's type.`,
  // Sub-account resolution, shared by install and uninstall. Only a master (corporate)
  // account ever reaches these: a plain account resolves to itself with no prompt.
  // The picker prompt is per command — uninstall must not ask which account to
  // "install into" — while the two error strings stay shared: both name `app install`
  // as the way forward, which is right for either command (there is nothing to
  // uninstall from an account the listing can't even show).
  APP_INSTALL_SELECT_ACCOUNT: 'Select the account to install into:',
  APP_UNINSTALL_SELECT_ACCOUNT: 'Select the account to uninstall from:',
  APP_INSTALL_ACCOUNT_ID_REQUIRED: `This is a corporate account, so the target account can't be resolved automatically.\n\n  Pass it explicitly: ${CLI.APP_INSTALL('<account-id>')}\n  (Choosing one from a list requires an interactive terminal.)`,
  APP_INSTALL_NO_SUB_ACCOUNTS: `No active sub-accounts found on this corporate account.\n\n  Pass the target account explicitly: ${CLI.APP_INSTALL('<account-id>')}`,
  // The spec's installation flow requires install to refuse until the config has
  // been validated by an upload. `version` is only ever written by a successful
  // upload, so its absence is a reliable local signal.
  APP_INSTALL_NOT_UPLOADED: `Please first validate your configuration with \`${CLI.APP_UPLOAD}\`.`,
  APP_UNINSTALL_SELECT: 'Select an app to uninstall:',
  APP_UNINSTALL_CONFIRM: (name: string, appId: string, account: string) =>
    `Uninstall app "${name}" (${appId}) from ${account}?`,
  APP_UNINSTALL_CANCELLED: 'Uninstall cancelled.',
  APP_UNINSTALL_SUCCESS: (appId: string, account: string) =>
    `App ${appId} uninstalled from ${account}.`,
  APP_UNINSTALL_NOT_INSTALLED: (appId: string, account: string) =>
    `App ${appId} is not installed in ${account}.`,
  APP_INSTALL_NON_INTERACTIVE:
    'Cannot prompt for confirmation in non-interactive mode. Use --force or --json to skip.',
  // Raised by the install/uninstall app picker when the filtered list is empty:
  // the picker offers only UI apps (an OAuth row would be a choice whose only
  // outcome is the APP_INSTALL_NOT_UI_APP refusal one step later), so an
  // account holding only OAuth apps has nothing to offer. Shared by both
  // commands, same as APP_INSTALL_NO_SUB_ACCOUNTS.
  APP_INSTALL_NO_UI_APPS: `You have no UI apps, and only UI apps are installed into an account.\n\n  \`${CLI.APP_LIST}\` shows each app's type; \`${CLI.APP_CREATE}\` creates a UI app.`,

  // App list
  APP_LIST_EMPTY: `No apps found. Create one with: ${CLI.APP_CREATE}`,
  // Not "Your OAuth apps" — the listing can contain UI apps too (BEX-290), and
  // each row names its own type.
  APP_LIST_HEADER: 'Your apps:',
  // Under `--type`, the flag is echoed verbatim rather than translated to an
  // `APP_TYPE_*` label: those read "Your OAuth app apps:", and there is no
  // label for `m2m` at all (it is an auth flow, not an app type).
  APP_LIST_HEADER_FILTERED: (type: string) => `Your apps (--type ${type}):`,
  // Not APP_LIST_EMPTY: under a filter the account usually *does* have apps,
  // just none of that type, so "Create one with ..." would be both false and
  // the wrong next step. Name the filter as the cause and the way out.
  APP_LIST_EMPTY_FILTERED: (type: string) =>
    `No apps match --type ${type}. \`${CLI.APP_LIST}\` shows every app.`,

  // App type, as named on a rendered row. `app_type` exists in the config but is
  // informational; the discriminator is `ui_app` / `brevo_function` presence.
  APP_TYPE_OAUTH: 'OAuth app',
  APP_TYPE_UI: 'UI app',
  APP_TYPE_FUNCTION: 'Brevo Function',

  // Raised instead of opening the app picker when there is no terminal to draw
  // it on. The picker writes its choice list to stdout, so under --json it
  // would corrupt the single-document contract, and off a TTY inquirer aborts
  // with a raw ERR_USE_AFTER_CLOSE readline stack instead of anything readable.
  APP_SELECT_NON_INTERACTIVE: (command: string) =>
    `Cannot show the app picker in non-interactive mode. Name the app instead:\n\n      ${command}\n\n  \`${CLI.APP_LIST}\` shows the IDs.`,

  // Raised instead of the confirmation prompt when there is no way to ask it — under
  // --json (one parseable document, no questions) or off a TTY. Silence must not be
  // consent for a change that cannot be undone, so the caller is told to say yes
  // explicitly rather than having it assumed.
  APP_CONFIRM_NON_INTERACTIVE: (command: string) =>
    `This change needs confirmation, and none can be asked in non-interactive mode. Re-run with \`--yes\` to confirm it explicitly:\n\n      ${command}`,

  // The one not-found line every app-addressing command (and the service layer's
  // rethrowNotFound) throws. Scripts match on this text — keep it stable.
  APP_NOT_FOUND: (appId: string) => `App ${appId} not found.`,
  // Shared spinner label for the pre-flight app read the M2M commands perform.
  APP_LOAD_SPINNER: 'Loading app...',

  // Function list
  FUNCTION_LIST_HEADER: 'Your Brevo Functions:',
  FUNCTION_LIST_EMPTY: 'No Brevo Functions found. You have not created any Brevo Functions yet.',
  FUNCTION_LIST_DRAFT_HEADER: 'Your draft Brevo Functions:',
  FUNCTION_LIST_DRAFT_EMPTY: 'No draft Brevo Functions found.',

  // Function get
  FUNCTION_GET_HEADER: 'Brevo Function details:',
  FUNCTION_GET_NOT_FOUND: (id: string) => `Brevo Function "${id}" not found.`,

  // Function selection (shared picker) — moved here from `preview-messages.ts` at
  // Brevo Functions GA.
  FUNCTION_SELECT_NON_INTERACTIVE: (command: string) =>
    `Cannot show the function picker in non-interactive mode. Name the function instead:\n\n      ${command}\n\n  \`${CLI.FUNCTION_LIST}\` shows the IDs.`,
  FUNCTION_GET_SELECT: 'Select a function:',
  FUNCTION_ACTIVATE_SELECT: 'Select a function to activate:',
  FUNCTION_DEACTIVATE_SELECT: 'Select a function to deactivate:',
  FUNCTION_DELETE_SELECT: 'Select a function to delete:',

  // Function activate
  FUNCTION_ACTIVATE_NOT_FOUND: (id: string) => `Brevo Function "${id}" not found.`,
  FUNCTION_ACTIVATE_CARD_TITLE: 'Function Activated',
  FUNCTION_ACTIVATE_CARD_LABEL: 'Status',
  FUNCTION_ACTIVATE_CARD_MESSAGE: (id: string) => `"${id}" is now active and processing data.`,

  // Function deactivate
  FUNCTION_DEACTIVATE_NOT_FOUND: (id: string) => `Brevo Function "${id}" not found.`,
  FUNCTION_DEACTIVATE_CARD_TITLE: 'Function Deactivated',
  FUNCTION_DEACTIVATE_CARD_LABEL: 'Status',
  FUNCTION_DEACTIVATE_CARD_MESSAGE: (id: string) => `"${id}" is now inactive.`,

  // Function delete
  FUNCTION_DELETE_CONFIRM: (id: string) =>
    `Are you sure you want to delete Brevo Function "${id}"? This cannot be undone.`,
  FUNCTION_DELETE_CANCELLED: 'Deletion cancelled.',
  FUNCTION_DELETE_NOT_FOUND: (id: string) => `Brevo Function "${id}" not found.`,
  FUNCTION_DELETE_CARD_TITLE: 'Function Deleted',
  FUNCTION_DELETE_CARD_LABEL: 'Removed',
  FUNCTION_DELETE_CARD_MESSAGE: (id: string) => `"${id}" has been permanently deleted.`,

  // Function init
  FUNCTION_INIT_SELECT_APP: 'Select a Brevo Function app:',
  FUNCTION_INIT_NO_APPS: `No Brevo Function apps found. Create one first with \`${CLI.APP_CREATE}\`.`,
  FUNCTION_INIT_METHOD_PROMPT: 'How would you like to create your function?',
  FUNCTION_INIT_METHOD_AI: 'Generate using AI',
  FUNCTION_INIT_METHOD_TEMPLATE: 'Use a predefined template',
  FUNCTION_INIT_DESCRIPTION_PROMPT: 'Describe what this function should do:',
  FUNCTION_INIT_DESCRIPTION_REQUIRED: 'Description cannot be empty.',
  FUNCTION_INIT_TEMPLATE_PROMPT: 'Select a template:',
  FUNCTION_INIT_NO_TEMPLATES: 'No templates available.',
  FUNCTION_INIT_STAGE_ENRICHING: 'Analyzing the request',
  FUNCTION_INIT_STAGE_PLANNING: 'Contacting databases',
  FUNCTION_INIT_STAGE_GENERATING: 'Creating the function',
  FUNCTION_INIT_STAGE_VALIDATING: 'Testing the function',
  FUNCTION_INIT_GENERATING: 'Generating function...',
  FUNCTION_INIT_ITERATE_PROMPT: 'What would you like to do?',
  FUNCTION_INIT_ITERATE_UPDATE: 'Update / iterate on the prompt',
  FUNCTION_INIT_ITERATE_SAVE: 'Deploy',
  FUNCTION_INIT_ITERATE_DESCRIPTION: 'Describe the changes you want:',
  FUNCTION_INIT_ITERATING: 'Iterating on function...',
  FUNCTION_INIT_SAVE_SPINNER: 'Creating function...',
  FUNCTION_INIT_GENERATION_FAILED: 'Function generation failed.',
  FUNCTION_INIT_GENERATION_ERROR: 'Failed to generate function. Please try again.',
  FUNCTION_INIT_ITERATE_ERROR: 'Failed to update function. Please try again.',
  FUNCTION_INIT_PREVIEW_ERROR: 'Failed to preview function results.',
  FUNCTION_INIT_NON_INTERACTIVE: `\`${CLI.FUNCTION_INIT}\` requires an interactive terminal. It cannot run with --json or piped input.`,
  FUNCTION_INIT_FETCHING_CONTACTS: 'Fetching sample contacts...',
  FUNCTION_INIT_EXECUTING_PREVIEW: 'Previewing function...',
  FUNCTION_INIT_PREVIEW_HEADER: 'Preview results:',
  FUNCTION_INIT_NAME_PROMPT: 'Enter a name for this function:',
  FUNCTION_INIT_NAME_REQUIRED: 'Name cannot be empty.',
  FUNCTION_INIT_DEPLOY_WARNING: 'This will activate the function and run it with real-time data.',
  FUNCTION_INIT_DEPLOY_PROMPT: 'Are you sure you want to deploy?',
  FUNCTION_INIT_NAME_EXISTS:
    'A function with this name already exists. Please choose a different name.',
  FUNCTION_INIT_DEPLOY_CANCELLED: 'Deployment cancelled.',
  FUNCTION_INIT_CREATING_FROM_TEMPLATE: 'Deploying function...',
  FUNCTION_INIT_BOX_TITLE: 'Function deployed',
  FUNCTION_INIT_BOX_ID: (id: string) => `ID:   ${id}`,

  // Function deploy
  FUNCTION_DEPLOY_SELECT: 'Select a draft to deploy:',
  FUNCTION_DEPLOY_NO_DRAFTS:
    'No draft functions found. Create one first with `brevo function init`.',
  FUNCTION_DEPLOY_NON_INTERACTIVE: `Cannot show the draft picker in non-interactive mode. Pass the draft ID instead:\n\n      ${CLI.FUNCTION_DEPLOY}\n\n  \`${CLI.FUNCTION_LIST} --draft\` shows the IDs.`,
  FUNCTION_DEPLOY_NOT_FOUND: (id: string) => `Draft "${id}" not found.`,
  FUNCTION_DEPLOY_PREVIEW_HEADER: 'Preview results:',
  FUNCTION_DEPLOY_PREVIEW_ERROR: 'Failed to preview draft results.',
  FUNCTION_DEPLOY_NAME_PROMPT: 'Enter a name for this function:',
  FUNCTION_DEPLOY_NAME_REQUIRED: 'Name cannot be empty.',
  FUNCTION_DEPLOY_WARNING: 'This will activate the function and run it with real-time data.',
  FUNCTION_DEPLOY_CONFIRM: 'Are you sure you want to deploy?',
  FUNCTION_DEPLOY_CANCELLED: 'Deployment cancelled.',
  FUNCTION_DEPLOY_SPINNER: 'Deploying function...',
  FUNCTION_DEPLOY_NAME_EXISTS:
    'A function with this name already exists. Please choose a different name.',
  FUNCTION_DEPLOY_BOX_TITLE: 'Function deployed',
  FUNCTION_DEPLOY_BOX_ID: (id: string) => `ID:   ${id}`,
  FUNCTION_DEPLOY_FETCHING_CONTACTS: 'Fetching sample contacts...',
  FUNCTION_DEPLOY_EXECUTING_PREVIEW: 'Previewing function...',

  // Function deploy — app linking
  FUNCTION_DEPLOY_LINKING: 'Linking function to app...',
  FUNCTION_DEPLOY_LINK_ERROR: 'Function deployed but failed to link to app.',
  FUNCTION_DEPLOY_SELECT_APP: 'Select an app to link this function to:',
  FUNCTION_DEPLOY_NO_APPS: `No Brevo Function apps found. Create one first with \`${CLI.APP_CREATE}\`.`,

  // Function display labels
  FUNCTION_LABEL_DESCRIPTION: 'Description:',
  FUNCTION_LABEL_NAME: 'Name:',
  FUNCTION_DEFAULT_NAME: 'Untitled Function',

  // Function preview — shared across init and deploy
  FUNCTION_PREVIEW_EXECUTE_FAILED: 'Unable to deploy function.',

  // App credentials
  APP_CREDENTIALS_REVEAL_CONFIRM: 'Are you sure you want to reveal the client secret?',
  APP_CREDENTIALS_SELECT: 'Select an app:',
  CLIENT_SECRET_HIDDEN_HUMAN: `[hidden — run \`${CLI.APP_CREDENTIALS_REVEAL()}\`]`,
  CLIENT_SECRET_HIDDEN_JSON: '[hidden]',
  CLIENT_SECRET_NOT_AVAILABLE: '[not available]',
  APP_CREDENTIALS_CONFIG_BACKFILLED: (fields: string[]) =>
    `Backfilled ${fields.join(', ')} into app-config.json.`,
  // A UI app sends no `auth` block, so there is no client ID, secret, scopes or
  // callbacks to show — rendering the form anyway printed a blank client ID and
  // "(none)" everywhere, which reads as "your app lost its credentials". The
  // decision goes through the capability matrix ('oauth-flow'), whose header has
  // named `app credentials` as OAuth-only since it was written.
  APP_CREDENTIALS_UI_APP: (appId: string) =>
    `App ${appId} is a UI app, and UI apps have no OAuth credentials, so there is nothing to show.\n\n  \`${CLI.APP_LIST}\` shows each app's type.`,

  // App update — removed (BEX-250), kept only as a signpost to `app upload`.
  //
  // Names every flag `update` used to take, because the reason a script or a
  // half-remembered habit lands here is usually one of them, and the answer is the
  // same for all of them: there is no flag any more, edit the file. `distribution_type`
  // is deliberately not offered as editable — it is immutable after `app create`, and
  // `APP_UPLOAD_DISTRIBUTION_IMMUTABLE` is what says so if anyone tries.
  // The second paragraph covers `update --app-id`, which had no successor until
  // `scaffold --app-id` was restored: `upload` reads the linked project only, so a
  // user who drove `update` by ID from any directory would otherwise read "edit
  // app-config.json" while having no such file and no way to get one.
  //
  // Layout: `logError` prints `  ✗ ` in front of the first line, so the body is
  // indented 4 and the runnable commands 6 — the block hangs under the headline
  // instead of dangling two columns left of it, which is what a 2-space body does
  // to a message this long. The dead flags get their own line rather than sitting
  // mid-sentence: someone who arrived here by typing one is scanning for it, not
  // reading. Written a line per line (like `APP_CREATE_PUBLIC_REJECTED`) so the
  // wrapping is visible in the source — this is the longest message in the file
  // and the one where a stray long line is most likely to go unnoticed.
  APP_UPDATE_REMOVED:
    `\`brevo app update\` has been removed — use \`${CLI.APP_UPLOAD}\` instead.\n\n` +
    `    \`${CLI.APP_UPLOAD}\` pushes the whole of app-config.json and takes only\n` +
    '    --yes and --json. None of the old edit flags exist any more:\n\n' +
    '      --name   --redirect-uri   --scope   --logo-uri   --app-id\n\n' +
    "    To change the app's name, redirect URLs, scopes or logo, edit\n" +
    '    app-config.json, then run:\n\n' +
    `      ${CLI.APP_UPLOAD}\n\n` +
    '    No app-config.json here? Set up a project for an app you already\n' +
    `    have (\`${CLI.APP_LIST}\` shows their IDs), then edit and upload:\n\n` +
    `      ${CLI.APP_SCAFFOLD_APP_ID()}\n` +
    `      ${CLI.APP_UPLOAD}\n\n` +
    `    Docs: ${BREVO_CLI_REFERENCE_URL}`,

  // App upload
  APP_UPLOAD_NO_CONFIG: `No app-config.json found in this directory. Run \`${CLI.APP_UPLOAD}\` from the project directory that has your app's app-config.json, or run \`${CLI.APP_CREATE}\` / \`${CLI.APP_SCAFFOLD}\` to set one up.`,
  APP_UPLOAD_INVALID_JSON: `app-config.json contains invalid JSON. Fix the file, or run \`${CLI.APP_SCAFFOLD}\` to regenerate it.`,
  APP_UPLOAD_MISSING_APP_ID: `app-config.json is missing "app_id". Fix the file, or run \`${CLI.APP_SCAFFOLD}\` to regenerate it.`,
  APP_UPLOAD_NO_REDIRECT_URLS: 'app-config.json has no redirect URLs configured.',
  APP_UPLOAD_INVALID_REDIRECT_URL: (url: string) =>
    `Invalid redirect URL "${url}". Must be a valid http:// or https:// URL.`,
  APP_UPLOAD_INVALID_REDIRECT_PROTOCOL: (url: string) =>
    `Invalid redirect URL "${url}". Must use http:// or https://.`,
  APP_UPLOAD_SUMMARY: 'Upload summary:',
  APP_UPLOAD_CONFIRM: 'Proceed with upload?',
  /**
   * The UI-app form of the question. A UI app's `ui_app` block is not a record the
   * platform merely stores — it is what every account the app is installed in renders, and
   * an upload replaces it there with no separate publish step. So the prompt names the
   * consequence instead of asking about an abstract "upload".
   *
   * OAuth apps keep `APP_UPLOAD_CONFIRM`: there is nothing installed to affect (an OAuth
   * app becomes usable when a user authorizes it), so this wording there would warn about
   * nothing.
   */
  APP_UPLOAD_CONFIRM_INSTALLED:
    'Proceed with upload and update every account this app is installed in?',
  /**
   * Printed above that prompt, and printed under `--yes` too — `--yes` skips the question,
   * not the warning, the same way `app delete --force` still prints its install-loss line.
   *
   * Deliberately "may already be installed" rather than a count: the CLI has no way to
   * list an app's installs (the platform exposes no such read), so claiming a number — or
   * claiming there are none — would be an assertion the CLI cannot make. Naming the
   * possibility is both honest and enough to make the partner check.
   */
  APP_UPLOAD_INSTALLED_IMPACT:
    'This app may already be installed in Brevo accounts. Uploading replaces the configuration those accounts render, and the change is live as soon as the upload succeeds.',
  // Whether a slot renders a card is a REGISTRY fact, and the CLI deliberately holds no
  // copy of the registry (see CLAUDE.md) — so `layout: "inline"` on a slot that renders
  // none can only be caught server-side. This translates that refusal into a message that
  // says what to edit, rather than leaving the partner with the wire's own sentence.
  //
  // Narrow on purpose, exactly like `isPublicDistributionRefusal` in `app create`: only a
  // 400 that names `layout` is relabelled, so an unrelated 400 keeps the server's own
  // text. The server's sentence is kept inline because it names the offending slot(s).
  APP_UPLOAD_UI_LAYOUT_REJECTED: (serverMessage: string) =>
    `Brevo rejected this app's iframe layout: ${serverMessage}\n  \`layout: "inline"\` only works on a placement that renders a card. Remove \`layout\` from that \`surface_point_list\` entry in app-config.json (or set it to "modal"), then run \`${CLI.APP_UPLOAD}\` again.`,
  // The platform's per-account Unleash rollout gate on iframe-extension authoring — see
  // `APP_CREATE_UI_IFRAME_DISABLED` for why this is a translation, not a local guard.
  // Reaches an existing app on its first upload that switches `extension_type` to
  // `iframeExtension`, since that combination cannot have been created in the first place
  // while the flag was off.
  APP_UPLOAD_UI_IFRAME_DISABLED: (serverMessage: string) =>
    `Brevo rejected this app's iframe extension: ${serverMessage}\n  Iframe extensions are still rolling out; ask Brevo to enable them for this account, or set \`extension_type\` to "actionLink" in app-config.json and run \`${CLI.APP_UPLOAD}\` again.`,
  APP_UPLOAD_CANCELLED: 'Upload cancelled.',
  APP_UPLOAD_SUCCESS: 'App uploaded.',
  APP_UPLOAD_UP_TO_DATE: (version: string) => `Already up to date at version ${version}.`,
  APP_CONFIG_KEYS_MIGRATED:
    'app-config.json was rewritten with snake_case keys (app_id, app_name, logo_uri, app_type, auth.redirect_uris) — values unchanged. If your own scripts read this file, update them to the new key names.',
  // UI apps have no OAuth callback, so the redirect-URL requirement is
  // OAuth-only — this message names the app type to make that explicit.
  APP_UPLOAD_NO_REDIRECT_URLS_OAUTH:
    'app-config.json has no redirect URLs configured. OAuth apps need at least one — add it to `auth.redirect_uris`.',
  APP_UPLOAD_UI_APP_SUMMARY: 'UI app:',
  // app-config.json does not carry link_target — upload injects it — so the diff row
  // says where the value comes from rather than implying there is a field to edit.
  APP_UPLOAD_UI_LINK_TARGET_NOTE: '(added on upload; not a field in app-config.json)',
  // Auth-shape mismatches are hard errors, not silent ignores — the CLI is the
  // only layer that will ever tell the partner (see validateAuthShape).
  APP_UPLOAD_UI_APP_AUTH_EMPTY_REQUIRED:
    'This is a UI app (app-config.json has a `ui_app` block), so it uses no OAuth — set `auth` to `{}`.',
  APP_UPLOAD_UI_APP_AUTH_HAS_OAUTH_FIELDS:
    "UI apps don't use OAuth — remove `scopes` and `redirect_uris` from `auth` and keep it empty (`{}`).",
  // `app_type` is informational — the blocks are the discriminator — so a disagreement
  // between the two is a hand-edit that half-landed, and the fix is always to make the
  // label match the blocks (or to finish the edit the label was reaching for). Phrased
  // as a migration hint rather than a bare rejection, like APP_SCAFFOLD_APP_ID_MISMATCH:
  // say what the file claims, what it actually is, and the two ways out.
  APP_UPLOAD_APP_TYPE_MISMATCH: (declared: string, detected: string) =>
    `app-config.json says \`"app_type": "${declared}"\`, but its blocks describe a ${detected} app.\n\n  \`app_type\` is a label — the \`ui_app\` / \`brevo_function\` / \`auth\` blocks are what decide the type.\n  Set \`"app_type": "${detected}"\` to match the blocks, or edit the blocks to match the label. Removing \`app_type\` also works: it is optional.`,
  // Both verbs identify the calling account by its organization ID, which is only
  // cached by a successful login. Numeric and UUID values are both forwarded as-is;
  // only an absent or blank one lands here, meaning the credentials predate the field
  // or were written by a partial login — re-authenticating rewrites them.
  APP_INSTALL_MISSING_CLIENT_ID: `Could not determine your Brevo account's organization ID.\n\n  Run \`${CLI.LOGIN}\` to re-authenticate.`,
  APP_UPLOAD_DISTRIBUTION_IMMUTABLE: (current: string, next: string) =>
    `distribution_type cannot be changed via upload — this app is "${current}" on Brevo, but app-config.json says "${next}".\n  Edit \`distribution_type\` in app-config.json back to "${current}", or create a new ${next} app with \`${CLI.APP_CREATE}\`.`,
  LEGACY_ALL_SCOPE_START_BLOCK: `This app's auth.scopes in app-config.json still contains the legacy 'all' OAuth scope, which is being deprecated.\n  Replace 'all' with the specific scopes your integration uses (run \`${CLI.APP_SCOPES}\` to see the catalog),\n  migrate by editing \`auth.scopes\` and running \`${CLI.APP_UPLOAD}\`, then re-run \`${CLI.APP_START('oauth')}\`.`,
  LEGACY_ALL_SCOPE_LIST_TAG: ` (legacy 'all' — deprecated)`,
  LEGACY_ALL_SCOPE_SCAFFOLD_SUBSTITUTED: (writtenScopes: string): string =>
    `This app still has the legacy 'all' OAuth scope (deprecated). Wrote ${writtenScopes} to app-config.json instead of 'all'. Migrate the app by editing \`auth.scopes\` and running \`${CLI.APP_UPLOAD}\`.`,
  LEGACY_ALL_SCOPE_UPDATE_MIGRATING: `Migrating from legacy 'all' scope — 'all' will be removed.`,
  // Deliberately in core rather than `preview-messages`: the legacy-scope deprecation
  // (BEX-214) is GA, and `app upload` — the only reader — ships in every build. It lived
  // in `preview-messages` between BEX-405 and this fix, which meant a public build read
  // the key as `undefined` and `new CliError(undefined)` rendered as a bare `✗` with no
  // text. The build now refuses that class of leak; see `scripts/build.mjs`.
  LEGACY_ALL_SCOPE_DEPRECATED_BLOCK: `This app currently has the legacy 'all' OAuth scope, which is being deprecated.\n  Replace 'all' with the specific scopes your integration uses in app-config.json's \`auth.scopes\`.\n  Run \`${CLI.APP_SCOPES}\` to see the catalog, then run \`${CLI.APP_UPLOAD}\` to migrate.`,

  // App delete
  APP_DELETE_SELECT: 'Select an app to delete:',
  APP_DELETE_WARNING: (name: string, id: string) =>
    `Deleting "${name}" (${id}) will also remove it from every account where it is installed or published.\n  Installs and credentials cannot be recovered after this.`,
  APP_DELETE_CONFIRM: (name: string, id: string) =>
    `Delete app "${name}" (${id})? This cannot be undone.`,
  APP_DELETE_SUCCESS: (id: string) => `App ${id} deleted.`,
  APP_DELETE_CANCELLED: 'Delete cancelled.',
  APP_DELETE_FOLDER_CONFIRM: (dir: string) => `Delete the local project folder at ${dir}?`,
  APP_DELETE_FOLDER_SUCCESS: (dir: string) => `Project folder deleted: ${dir}`,
  APP_DELETE_FOLDER_FAILED: (dir: string) => `Could not delete folder ${dir}. Remove it manually.`,

  // App scaffold
  APP_SCAFFOLD_DIR_PROMPT: 'Output directory:',
  APP_SCAFFOLD_DIR_EXISTS: 'Directory already exists. What would you like to do?',
  APP_SCAFFOLD_FEATURE_TYPE_PROMPT: 'What feature do you want to scaffold?',
  APP_SCAFFOLD_FEATURE_EXISTS:
    'This feature already has files in this project. What would you like to do?',
  APP_SCAFFOLD_FEATURE_EXISTS_OVERWRITE: 'Overwrite existing files',
  APP_SCAFFOLD_FEATURE_EXISTS_MERGE: 'Merge (keep existing, add missing)',
  APP_SCAFFOLD_FEATURE_EXISTS_CANCEL: 'Cancel',
  // Three ways out, in the order they're likely to apply: the user is in the wrong
  // directory, the user has an app but no project for it, or the user has no app.
  // The middle one is the migration path off `brevo app update --app-id` and is the
  // reason `--app-id` exists on this command at all — leaving it out of this message
  // strands exactly the users who need it, since it appears in no help screen they
  // would think to read.
  APP_SCAFFOLD_NO_CONFIG: `No app-config.json found in this directory, so there is no app to scaffold a feature into.\n\n  - cd into an existing project folder and try again, or\n  - run \`${CLI.APP_SCAFFOLD_APP_ID()}\` to set this directory up for an app you already have (\`${CLI.APP_LIST}\` shows their IDs), or\n  - run \`${CLI.APP_CREATE}\` to create a new app here.`,
  // Refuses rather than prompting: the two configs describe different apps, and every
  // resolution (overwrite, merge, pick another directory) is a decision the user is
  // better placed to make in their own shell than through a prompt that has to
  // summarise what would be lost.
  APP_SCAFFOLD_APP_ID_MISMATCH: (localAppId: string, requestedAppId: string) =>
    `This directory is already linked to app ${localAppId}, so it can't be set up for app ${requestedAppId}.\n\n  Run \`${CLI.APP_SCAFFOLD}\` (no --app-id) to work on app ${localAppId}, or cd into an empty directory and run \`${CLI.APP_SCAFFOLD_APP_ID(requestedAppId)}\` there.`,
  // The same refusal for the directory a bootstrap was *pointed at*, which is a
  // different directory from the one the command ran in — hence its own message
  // rather than a reuse of the one above, whose "This directory" would name the
  // wrong place. Reached when the answer to "Output directory:" turns out to hold
  // another app's project: without this, answering "Merge" there would leave that
  // app's app-config.json in place while writing this app's credentials into
  // src/oauth/.env.local beside it.
  APP_SCAFFOLD_TARGET_LINKED_ELSEWHERE: (
    targetDir: string,
    localAppId: string,
    requestedAppId: string,
  ) =>
    `${targetDir} is already a project for app ${localAppId}, so it can't be set up for app ${requestedAppId}.\n\n  - cd ${targetDir} and run \`${CLI.APP_SCAFFOLD}\` to work on app ${localAppId}, or\n  - run \`${CLI.APP_SCAFFOLD}\` again and choose a different directory for app ${requestedAppId}.`,
  // Deliberately doesn't say *which* directory: interactively the next prompt is
  // "Output directory:", so naming one here would promise a location the user is
  // about to be asked to choose. Under --json/non-TTY there is no prompt and the
  // answer is the current directory, but that run prints no messages either.
  APP_SCAFFOLD_BOOTSTRAP_INTRO: (appId: string) => `Setting up a project for app ${appId}...`,
  // Said before the confirm, not merged into it: the picker that follows lists the
  // account's apps, and a user who typed `scaffold` in the wrong directory needs to
  // know why they are suddenly being shown that list. The confirm is what makes the
  // list opt-in rather than something the command drops them into.
  APP_SCAFFOLD_BOOTSTRAP_OFFER:
    'No app-config.json in this directory, so there is no app to add a feature to.',
  APP_SCAFFOLD_BOOTSTRAP_CONFIRM: 'Set up a project for an app you already have?',
  // Declining is a normal answer, not a failure — but the user still has an empty
  // directory, so the two remaining routes go on screen instead of exiting silently.
  APP_SCAFFOLD_BOOTSTRAP_DECLINED: `Nothing to do here yet.\n\n  - run \`${CLI.APP_CREATE}\` to create a new app in this directory, or\n  - cd into an existing project folder and run \`${CLI.APP_SCAFFOLD}\` there.`,
  APP_SCAFFOLD_SELECT: 'Which app do you want to set a project up for?',
  // An M2M app is create-only (BEX-488) — no directory, no app-config.json, nothing
  // for `app scaffold` to set up. Named after the picker filter that keeps M2M apps
  // off this list in the first place; this is what fires when filtering empties it.
  APP_SCAFFOLD_NO_BOOTSTRAPPABLE_APPS:
    "All of this account's apps are M2M apps, which have no local project to set up. " +
    `Run \`${CLI.HELP}\` to see the commands available for an M2M app.`,
  // The authoritative backstop behind the filter above — reached when `--app-id`
  // names an M2M app directly, bypassing the picker.
  APP_SCAFFOLD_BOOTSTRAP_M2M: (appId: string) =>
    `App ${appId} is an M2M app, which has no local project to set up — ` +
    `\`${CLI.APP_SCAFFOLD}\` does not apply to it. Run \`${CLI.HELP}\` to see the ` +
    'commands available for an M2M app.',
  // Refuses rather than bootstrapping a nested project. `readProjectConfig` reads cwd and
  // does not walk up, so this is the only thing standing between a mistyped `cd` and a
  // second app-config.json inside an existing project — after which `app upload` from that
  // directory pushes the wrong app and says nothing.
  APP_SCAFFOLD_INSIDE_PROJECT: (projectDir: string) =>
    `This directory is inside the Brevo app project at ${projectDir}, so setting it up as a second project would nest one inside the other.\n\n  - cd ${projectDir} and run \`${CLI.APP_SCAFFOLD}\` there to work on that app, or\n  - cd to a directory outside it to set up a different app.`,
  // A UI app's whole configuration is its `ui_app` block, so a record that comes back
  // without one has nothing to bootstrap from. Says so explicitly rather than writing a
  // config without the block: that config would read as a valid OAuth app (the block's
  // presence is the type discriminator), and the next upload would push `auth` where
  // `ui_app` belonged.
  //
  // This is an EDGE CASE, not the ordinary post-create state. An earlier version of this
  // message asserted the platform stores the block "only once you run `app upload`" —
  // that is false, and was corrected after reading app-store-bo-be: the CLI create
  // handler's `persistCreateResultTx` inserts an `app_versions` row at version `0.0.1`
  // *inside the create transaction*, with `Snapshot.UIApp` set from the request's block
  // (`http_cli_create_app.go`), and `GET /cli/apps/{id}` serves the block straight back
  // off the latest snapshot (`http_cli_get_app.go`). So a UI app created through this
  // CLI is recoverable immediately, with no upload. What reaches this message is a
  // record whose snapshot genuinely carries no UI block — an app predating that handler,
  // or one created through another path — which is why the copy no longer explains the
  // absence by blaming a missing upload.
  APP_SCAFFOLD_BOOTSTRAP_UNRECOVERABLE: (appId: string) =>
    `App ${appId} is a UI app, but the platform returned no \`ui_app\` configuration for it, so there is nothing to set this directory up from.\n\n  A UI app's configuration lives in the \`ui_app\` block of app-config.json. Normally the platform holds a copy from the moment the app is created, so this usually means the app was created outside this CLI, or before the platform stored the block.\n\n  - If you still have this app's project folder, cd into it and run \`${CLI.APP_UPLOAD}\` from there, or\n  - run \`${CLI.APP_CREATE}\` and choose "UI app" to author the configuration again.`,
  APP_SCAFFOLD_DIFF_INTRO: (name: string) =>
    `App "${name}" is linked here, but its local config differs from the server:`,
  APP_SCAFFOLD_DIFF_LINE: (field: string, local: string, server: string) =>
    `  ${field}: ${local} → ${server}`,
  APP_SCAFFOLD_DIFF_CONFIRM:
    'Scaffolding will update app-config.json to match the server. Continue?',
  APP_SCAFFOLD_CANCELLED: 'Scaffold cancelled.',
  // The no-drift outcome of a bootstrap pointed at a directory that was already a
  // project. Said rather than silently skipped: a bootstrap normally reports the files
  // it wrote, so writing none needs a reason on screen — otherwise it looks like the
  // same "did nothing" this branch exists to stop being silent about.
  APP_SCAFFOLD_BASE_IN_SYNC: 'app-config.json already matches the server — left as it is.',
  APP_SCAFFOLD_JSON_DIFF_CANCELLED:
    'app-config.json differs from the server and --json cannot prompt for confirmation. Re-run without --json to review and confirm the update.',
  // Shown when `app create`'s read-back of the app it just created comes back
  // empty or 404. The app exists — the server issued its ID — so this is a
  // read-path problem, not a missing app, and the create response has everything
  // the scaffold needs except `scopes` (which falls back to the defaults).
  APP_SCAFFOLD_SERVER_READBACK_FAILED: (appId: string) =>
    `App ${appId} was created but could not be read back from the server. Scaffolding from the create response instead — run \`${CLI.APP_SCAFFOLD}\` later to refresh app-config.json from the server.`,
  APP_SCAFFOLD_SUCCESS: (written: number, total: number) =>
    `Feature ${scaffoldFileCount('scaffolded', written, total)}`,
  APP_SCAFFOLD_NO_FEATURES_FOR_UI_APP: `This is a UI app — there are no features to scaffold (an action link has no local server to run). Edit the \`ui_app\` block in app-config.json, then run \`${CLI.APP_UPLOAD}\` and \`${CLI.APP_INSTALL()}\`.`,
  APP_SCAFFOLD_TARGET_IS_CWD: 'Scaffolding into the current directory.',
  APP_SCAFFOLD_CREATING_DIR: (dir: string) => `Creating ${dir} and moving into it...`,
  // The directory was already there and the user has just said how to handle it —
  // reporting "Creating" then would contradict the prompt they answered one line up.
  APP_SCAFFOLD_USING_EXISTING_DIR: (dir: string) => `Moving into ${dir}...`,
  APP_SCAFFOLD_NEXT_STEPS_TITLE: 'Next steps',
  // `cdDir` is the path (relative to the shell the user actually typed the
  // command in) they need to `cd` into. It's undefined when scaffolding
  // landed in that same directory, since process.chdir() inside the CLI
  // only moves the CLI's own process, never the user's shell.
  APP_SCAFFOLD_NEXT_STEPS_LINES: (cdDir?: string) => [
    ...(cdDir ? [`1. cd ${cdDir}`] : []),
    `${cdDir ? 2 : 1}. yarn --cwd src/oauth`,
    `   (or: npm --prefix src/oauth install)`,
    `${cdDir ? 3 : 2}. ${CLI.APP_START('oauth')}`,
  ],
  APP_SCAFFOLD_SCOPES_TIP: `Tip: list available scopes with \`${CLI.APP_SCOPES}\`. Update scopes by editing \`auth.scopes\` in app-config.json and running \`${CLI.APP_UPLOAD}\`.`,

  // App start
  APP_START_FEATURE_NOT_FOUND: (entryFile: string) =>
    `Feature entry file not found.\n\n  Expected: ${entryFile}\n  Current directory: ${process.cwd()}\n\n  Make sure you are inside your scaffolded project directory.\n  Run \`cd <your-project-folder>\` and try again.`,
  APP_START_NO_DEPS: (featureDir: string) =>
    `Dependencies not installed. Run \`yarn --cwd ${featureDir}\` (or \`npm --prefix ${featureDir} install\`) first.`,
  APP_START_STOPPED: 'Process stopped.',
  APP_START_MISSING_FEATURE: (available: string) =>
    `Missing feature name.\n\nAvailable features:\n${available}\n\nUsage: ${CLI.APP_START()}`,
  APP_START_UNKNOWN_FEATURE: (feature: string, available: string) =>
    `Unknown feature "${feature}". Available features: ${available}`,
  APP_START_PORT_IN_USE: (port: number) =>
    `Port ${port} is already in use.\n\n  Either stop the process using port ${port}, use a different port with \`--port <port>\`,\n  or update your redirect URL by editing \`auth.redirect_uris\` in app-config.json and running \`${CLI.APP_UPLOAD}\`.`,
  APP_START_CUSTOM_PORT_IN_USE: (port: number) =>
    `Port ${port} is already in use.\n\n  Stop the process using port ${port}, or pick another port with \`--port <port>\`\n  and update your redirect URL by editing \`auth.redirect_uris\` in app-config.json and running \`${CLI.APP_UPLOAD}\`.`,
  APP_START_EXITED: (feature: string, code: number) => `${feature} exited with code ${code}`,
  APP_START_FAILED: (feature: string, error: string) => `Failed to start ${feature}: ${error}`,
  APP_START_REDIRECT_NOT_REGISTERED: (port: number) =>
    `Port ${port} isn't registered as a redirect URL for this app.`,
  APP_START_REDIRECT_REGISTER_PROMPT: (url: string) =>
    `Register ${url}? You can delete it later if you want.`,
  APP_START_REDIRECT_REGISTERED: (url: string) =>
    `Added ${url} to app-config.json and uploaded the new config.`,
  APP_START_REDIRECT_UPLOAD_FAILED: (url: string) =>
    `${url} was saved to app-config.json but the upload failed. Fix the issue and run \`${CLI.APP_UPLOAD}\` to finish registering it.`,
  APP_START_REDIRECT_DECLINED: (url: string) =>
    `Continuing without registering. The OAuth callback at ${url} will fail until you register it. Add it to \`auth.redirect_uris\` in app-config.json and run \`${CLI.APP_UPLOAD}\` to register later.`,
  APP_START_REDIRECT_NON_INTERACTIVE: (port: number, url: string) =>
    `Port ${port} is not registered as a redirect URL for this app, and we can't prompt in non-interactive mode. Add \`${url}\` to \`auth.redirect_uris\` in app-config.json and run \`${CLI.APP_UPLOAD}\` first, or re-run interactively.`,

  AUTH_LOGOUT_NON_INTERACTIVE:
    'Cannot prompt for confirmation in non-interactive mode. Use --force to skip.',

  // Errors
  ERR_NETWORK: 'Cannot reach Brevo API.',
  ERR_RATE_LIMITED: (retryAfter: number) => `Rate limited. Retrying in ${retryAfter} seconds...`,
  ERR_REGISTRY: 'Operation failed due to a registry error. Please try again.',
  // Replaces the platform's `ui_app is not enabled for this account` (403,
  // `ui_app_not_enabled`) — a wire key is not something a partner can act on. Mapped
  // by API *code* rather than by copy, which is why this one does not quote the
  // server back the way `APP_CREATE_PUBLIC_REJECTED` does: the code is the stable
  // identifier, so there is no mismatch to leave an escape valve for, and the
  // server's sentence says nothing this line doesn't.
  //
  // Keyed centrally in `apiCodeMessages` because the same gate guards two commands:
  // `app create` (authoring a `ui_app` block) and `app upload` (pushing one). The
  // allowance is per account and shares the public-apps flag, so an enabled account
  // never sees this. `--json` consumers still get `code: "ui_app_not_enabled"`.
  ERR_UI_APP_NOT_ENABLED:
    "UI apps aren't enabled for this Brevo account yet.\n\n" +
    '  Why:       UI apps (action links) are still rolling out, and are enabled per account.\n' +
    '  Do this:   build an OAuth app instead, or ask Brevo to enable UI apps for this account.',
  // dp-functions' FeatureGateMiddleware answers 403 `feature_not_enabled` when
  // the account is not entitled to dp-functions. Mapped centrally so every fn
  // subcommand (list, get, init, activate, …) shows the same message.
  ERR_FEATURE_NOT_ENABLED:
    'Brevo Functions is not enabled for this account.\n\n' +
    '  Contact Brevo to enable Brevo Functions for your account.',
  ERR_AUTH_GATEWAY:
    'API is behind an authentication gateway (e.g. Cloudflare Access). Sign in via your browser first, or check your API base URL.',

  // Security warnings
  TLS_VERIFICATION_DISABLED:
    'TLS certificate verification is disabled (NODE_TLS_REJECT_UNAUTHORIZED=0). This is insecure — API keys and tokens can be intercepted on the network.',

  // Init
  INIT_WELCOME: 'Brevo CLI — Quick Setup',
  INIT_ALREADY_LOGGED_IN: 'Already authenticated.',
  INIT_VERIFY_UNAVAILABLE:
    "Couldn't verify your credentials right now — continuing with the stored session.",
  INIT_STEP_LOGIN: '  Step 1: Authenticate with your Brevo account',
  INIT_STEP_CREATE: '  Step 2: Create your first app',
  INIT_APPS_EXIST: (count: number) => `You have ${count} app${count === 1 ? '' : 's'} already.`,
  INIT_APP_LINKED: (name: string) => `App "${name}" is linked to this project (app-config.json).`,
  INIT_APP_ACTION: 'What would you like to do?',
  INIT_DONE: `All set! Run \`${CLI.APP_START('oauth')}\` to test your OAuth flow, or \`${CLI.HELP}\` to see all commands.`,
  // `init` ends by naming the obvious next command, and for a UI app that is not
  // `app start oauth`: an action link has no OAuth flow and no local server to run,
  // so the OAuth line pointed at a command that would fail. It also contradicted the
  // Next steps box printed directly above it, which already said upload → install.
  // Deliberately in core rather than `preview-messages`: `init` is not a gated command,
  // and a hand-edited `ui_app` block can reach this line in a published build.
  INIT_DONE_UI_APP: `All set! Follow the next steps above, or run \`${CLI.HELP}\` to see all commands.`,

  // Skill
  SKILL_INSTALL_SUCCESS: (name: string, version: string, dir: string, agents: string) =>
    `Installed ${name}@${version} for ${agents} → ${dir}`,
  SKILL_UPDATE_SUCCESS: (name: string, from: string, to: string, dir: string, agents: string) =>
    from === to
      ? `Reinstalled ${name}@${to} for ${agents} → ${dir}`
      : `Updated ${name} ${from} → ${to} for ${agents} → ${dir}`,
  SKILL_WOULD_INSTALL: (name: string, version: string, dir: string, agents: string) =>
    `Would install ${name}@${version} for ${agents} → ${dir}`,
  SKILL_WOULD_UPDATE: (name: string, from: string, to: string, dir: string, agents: string) =>
    `Would update ${name} ${from} → ${to} for ${agents} → ${dir}`,
  SKILL_DRY_RUN_NOTE: 'Dry run: nothing was written.',
  SKILL_INSTALL_OTHER_AGENTS:
    "Using Codex or Gemini CLI? Run `brevo skill install --agent codex,gemini` (or `--agent all`). Chat apps that don't read a skills directory, like Claude Desktop chat, can use agent-context/AGENTS.md from the @getbrevo/cli npm package instead.",
  SKILL_UNKNOWN_AGENT: (agent: string, known: string) =>
    `Unknown agent "${agent}". Use one or more of: ${known} (comma-separated), or all.`,
  SKILL_UNKNOWN: (name: string, available: string) =>
    `Unknown skill "${name}". Available: ${available}`,
  SKILL_INSTALL_ALREADY: (name: string, version: string, agents: string) =>
    `${name}@${version} is already up to date for ${agents}.`,
  SKILL_SKIPPED_PLATFORM: (name: string, agents: string, platforms: string) =>
    `Skipped ${name} for ${agents}: it is written for ${platforms || 'no platform'}.`,
  SKILL_SKIPPED_MIN_CLI: (name: string, minVersion: string, cliVersion: string) =>
    `Skipped ${name}: it needs @getbrevo/cli ${minVersion} or newer (you have ${cliVersion}). Run \`npm install -g @getbrevo/cli@latest\`.`,
  SKILL_SKIPPED_HASH: (name: string, detail: string) =>
    `Refused ${name}: the downloaded files do not match the catalog's hash (${detail}). Nothing was written.`,
  SKILL_SKIPPED_DOWNLOAD: (name: string, detail: string) =>
    `Skipped ${name}: download failed (${detail}).`,
  SKILL_SKIPPED_NOT_INSTALLED: (name: string) => `${name} is not installed by the CLI.`,
  SKILL_UNSAFE_PATH: (name: string, file: string) =>
    `Refused ${name}: file "${file}" would be written outside the skill directory. Nothing was written.`,
  SKILL_SKIPPED_NOT_IN_CATALOG: (name: string, release: string) =>
    `Skipped ${name}: not in catalog ${release}.`,
  SKILL_HASH_DETAIL: (expected: string, actual: string) =>
    `expected ${expected.slice(0, 12)}…, got ${actual.slice(0, 12)}…`,
  SKILL_RUN_FAILED: 'One or more skills could not be installed. See the lines above.',
  SKILL_UNINSTALL_SUCCESS: (name: string, dir: string, agents: string) =>
    `Uninstalled ${name} for ${agents} from ${dir}`,
  SKILL_UNINSTALL_NOT_OURS: (name: string, dir: string) =>
    `${name} is not installed by the CLI at ${dir} (no .brevo-skill.json); left alone.`,
  SKILL_UNINSTALL_NONE: 'No Brevo skills installed.',
  SKILL_UPDATE_NONE: 'No installed skills to update. Run `brevo skill install` first.',
  SKILL_UPDATES_AVAILABLE: (items: string) =>
    `↑ Brevo skill update available: ${items}. Run \`brevo skill update\`.`,
  SKILL_AUTOREFRESHED: (name: string, oldVer: string, newVer: string) =>
    `↻ refreshed ${name} skill (v${oldVer} → v${newVer})`,
  SKILL_AUTOREFRESH_FAILED: (name: string, err: string) =>
    `⚠ failed to refresh ${name} skill: ${err}`,
  SKILL_CATALOG_UNREACHABLE: (url: string, reason: string) =>
    `Could not fetch the skills catalog from ${url} (${reason}).`,
  SKILL_CATALOG_UNREACHABLE_INSTALL: (url: string, reason: string, cachedRelease?: string) =>
    `Could not fetch the skills catalog from ${url} (${reason}).` +
    (cachedRelease
      ? ` The cached catalog is release ${cachedRelease}; \`brevo skill list\` and \`brevo skill check\` can read it.`
      : '') +
    ' The brevo-skills repository is not reachable from here. To install only the CLI skill, which' +
    ' is bundled with the CLI and needs no network, run `brevo skill:cli install`' +
    ' (add `--agent codex,gemini` or `--agent all` for other agents).',
  SKILL_CATALOG_INVALID: (problem: string) => `The skills catalog is not valid: ${problem}.`,
  SKILL_OFFLINE_FALLBACK: (url: string) =>
    `The brevo-skills repository is not reachable (${url}); installing the brevo-cli skill bundled with this CLI instead.`,
  SKILL_LOCK_WRITE_FAILED: (err: string) =>
    `Could not write ~/.brevo/skills.lock.json (${err}). The installed skills are in place; pins will not be remembered.`,
  SKILL_LIST_INSTALLED_HEADER: 'Installed skills:',
  SKILL_LIST_NONE_INSTALLED: 'No Brevo skills installed. Run `brevo skill install` to add them.',
  SKILL_LIST_AVAILABLE_HEADER: (release: string, source: string) =>
    `Available in catalog ${release}${source === 'cache' ? ' (cached)' : ''}:`,
  SKILL_LIST_NO_CATALOG: (error: string) => `Catalog unavailable: ${error}`,
  SKILL_CHECK_OK: (count: number) =>
    `${count} skill${count === 1 ? '' : 's'} installed, all current and unmodified.`,
  SKILL_CHECK_OUTDATED: (name: string, installed: string, latest: string, dir: string) =>
    `${name}: outdated (${installed} installed, ${latest} in catalog) → ${dir}`,
  SKILL_CHECK_TAMPERED: (name: string, dir: string) =>
    `${name}: modified on disk since it was installed → ${dir}`,
  SKILL_CHECK_UNVERIFIED: (name: string, dir: string) =>
    `${name}: installed before hashes were recorded; cannot verify → ${dir}`,
  SKILL_CHECK_CURRENT: (name: string, version: string, dir: string) =>
    `${name}@${version}: current → ${dir}`,
  SKILL_CHECK_FAILED: (outdated: number, tampered: number) =>
    `${outdated} outdated, ${tampered} modified. Run \`brevo skill update\` to reinstall from the catalog.`,
  SKILL_MCP_REGISTERED: (agent: string, endpoint: string) =>
    `Registered the Brevo MCP server for ${agent} (${endpoint})`,
  SKILL_MCP_PRINT: (agent: string, command: string) =>
    `To connect ${agent} to the Brevo MCP server, run: ${command}`,
  SKILL_MCP_FAILED: (agent: string, command: string, detail: string) =>
    `Could not register the Brevo MCP server for ${agent} (${detail}). Run it by hand: ${command}`,
  SKILL_MCP_NO_ENDPOINT: (agent: string) =>
    `The catalog lists no MCP endpoint for ${agent}; nothing to register.`,

  // App scopes
  APP_SCOPES_EMPTY: 'The IdP returned an empty scope list.',
  APP_SCOPES_USAGE_HINT: `Add a scope to an app by editing \`auth.scopes\` in app-config.json and running \`${CLI.APP_UPLOAD}\`.`,
  APP_SCOPES_DOCS_HINT: `Full CLI reference: ${BREVO_CLI_REFERENCE_URL}`,
  APP_SCOPES_CATALOG_DOCS_HINT: `Scope catalog docs: ${BREVO_OAUTH_SCOPES_DOCS_URL}`,
  APP_SCOPES_WEB_LISTENING: (url: string): string => `Open in browser: ${url} (Ctrl+C to stop)`,
  APP_SCOPES_WEB_TITLE: 'Brevo OAuth scopes',
  APP_SCOPES_WEB_INTRO: (count: number, sourceUrl: string): string =>
    `${count} scope${count === 1 ? '' : 's'} from ${sourceUrl}`,
  APP_SCOPES_WEB_SEARCH_PLACEHOLDER: 'Filter scopes…',
  APP_SCOPES_WEB_EMPTY: 'The IdP returned an empty scope list.',
  APP_SCOPES_WEB_FOOTER: 'Served locally by the Brevo CLI. Press Ctrl+C in the terminal to stop.',
  APP_SCOPES_WEB_REFRESH: 'Refresh',
  APP_SCOPES_WEB_REFRESHING: 'Refreshing…',
  APP_SCOPES_WEB_REFRESH_FAILED: `Refresh failed. Please restart \`${CLI.APP_SCOPES} --web\` to retry.`,
  APP_SCOPES_WEB_ENDPOINTS_LABEL: 'API endpoints',
  APP_SCOPES_WEB_NO_ENDPOINTS: 'No API endpoints listed for this scope.',
  APP_SCOPES_WEB_COPY: 'Copy',
  APP_SCOPES_WEB_COPIED: 'Copied!',
  // {category} / {scope} are replaced client-side in the web page script.
  APP_SCOPES_WEB_COPY_CATEGORY_ARIA: 'Copy {category} scopes',
  APP_SCOPES_WEB_SELECT_SCOPE_ARIA: 'Select {scope}',
  APP_SCOPES_WEB_COPY_SELECTED: 'Copy selected',
  APP_SCOPES_WEB_SELECTED_PLACEHOLDER: `Tick scopes to build a comma-separated list for app-config.json's \`auth.scopes\``,
  APP_SCOPES_WEB_LEGACY_BADGE: 'deprecated',
  APP_SCOPES_WEB_LEGACY_TITLE: `Legacy 'all' scope — replace with the granular scopes your integration uses.`,
  APP_SCOPES_WEB_DOCS_LINK: 'Full CLI reference',
  APP_SCOPES_WEB_CATALOG_DOCS_CTA: 'Read the scope catalog docs',
  OAUTH_METADATA_MISSING_SCOPES: 'IdP scopes response did not include a scopes array.',
  OAUTH_METADATA_FETCH_FAILED: (url: string, status: number): string =>
    `Failed to fetch OAuth scopes from ${url} (HTTP ${status}).`,

  // App submit / status / withdraw — the public-app review lifecycle (BEX-221 / BEX-251
  // / BEX-252 / BEX-383). Moved here from `preview-messages.ts` at public-apps GA
  // (BEX-405), the same move the UI-app and install strings made at UI-apps GA.
  // App submit (BEX-221)
  APP_SUBMIT_CHECKING_STATUS: 'Checking app status...',
  APP_SUBMIT_FETCHING: 'Fetching app...',
  APP_SUBMIT_PICK_APP: 'Which app do you want to submit for review?',
  APP_SUBMIT_NO_APP_RESOLVED:
    'Cannot determine which app to submit. Provide --app-id or run from a directory with app-config.json.',
  APP_SUBMIT_OUT_OF_SYNC: (fields: string[], appId: string): string =>
    `Configuration mismatch detected — your local app-config.json differs from the app on Brevo (${fields.join(', ')}).\n  Please update your local configuration with the latest server values, or run \`${CLI.APP_UPLOAD}\` to upload your local changes to the server, then re-run \`${CLI.APP_SUBMIT(appId)}\`.`,
  APP_SUBMIT_OUT_OF_SYNC_DIFF: (diff: string, appId: string): string =>
    `Configuration mismatch detected — your local app-config.json differs from the app on Brevo:\n${diff}\n\n  Please update your local configuration with the latest server values, or run \`${CLI.APP_UPLOAD}\` to upload your local changes to the server, then re-run \`${CLI.APP_SUBMIT(appId)}\`.`,
  // Submittability gate (BEX-383). The state API reports which required fields the
  // app still lacks; block before opening the form so the developer isn't sent to
  // complete a submission the backend would reject (`422 app_not_submittable`).
  // Two shapes, matching OUT_OF_SYNC above, both showing the raw server field keys
  // (no local relabelling): a compact inline list for --json, a multiline list for
  // humans.
  APP_SUBMIT_NOT_SUBMITTABLE: (fields: string[], appId: string): string =>
    `Your app isn't ready to submit yet — required fields are still missing (${fields.join(', ')}).\n  Add them to app-config.json, run \`${CLI.APP_UPLOAD}\`, then re-run \`${CLI.APP_SUBMIT(appId)}\`.`,
  // `submittable: false` with no `missing_fields` is a legal server answer (the key is
  // optional on AppStateResponse); copy without the list, or the error names nothing.
  APP_SUBMIT_NOT_SUBMITTABLE_NO_FIELDS: (appId: string): string =>
    `Your app isn't ready to submit yet. The server did not name the missing fields — review app-config.json, run \`${CLI.APP_UPLOAD}\`, then re-run \`${CLI.APP_SUBMIT(appId)}\`.`,
  APP_SUBMIT_NOT_SUBMITTABLE_DIFF: (diff: string, appId: string): string =>
    `Your app isn't ready to submit yet — these required fields are still missing:\n${diff}\n\n  Add them to app-config.json, run \`${CLI.APP_UPLOAD}\`, then re-run \`${CLI.APP_SUBMIT(appId)}\`.`,
  APP_SUBMIT_IN_SYNC:
    'No configuration mismatch detected. Showing the submission confirmation prompt with the complete app configuration below.',
  APP_SUBMIT_CONFIRM_HEADER: 'You are about to submit this app for review:',
  // Legal sign-off (the "Submission Process" affirmation from the Developer Terms
  // wording doc) — the statement is byte-exact to the approved copy, so don't reword
  // it without a new legal sign-off. Printed verbatim as a notice, then confirmed by
  // the question below, which doubles as the submit confirmation: one y/N answer
  // (default No) is both the go-ahead and the affirmation. The `(y/N)` suffix is
  // appended by the prompt call in submit.ts, same as every other y/N input prompt.
  APP_SUBMIT_TERMS_STATEMENT:
    "I have read and agree to the Brevo Developer Terms. I confirm that the information in this submission is accurate and complete, and that my app complies with the Brevo Developer Terms and all applicable laws. I understand that Brevo's activation of my app does not constitute a review, certification, or endorsement of my app.",
  APP_SUBMIT_TERMS_PROMPT: 'Do you confirm the above statement?',
  APP_SUBMIT_TERMS_DECLINED:
    'Submission cancelled — submitting an app for review requires confirming the statement above.',
  // Non-interactive (`--json` / piped) submit: no question can be asked, so the form
  // URL is withheld unless consent is given explicitly. Mirrors `app create`'s
  // `--accept-developer-terms` gate (`APP_CREATE_TERMS_REQUIRED_NON_INTERACTIVE`).
  APP_SUBMIT_TERMS_REQUIRED_NON_INTERACTIVE:
    'Submitting an app for review requires confirming the submission statement (you have read and agree to the Brevo Developer Terms, the submission is accurate and complete, and the app complies with the terms and applicable laws), and no confirmation can be asked in non-interactive mode.\n\n' +
    `  Read the terms:   ${BREVO_DEVELOPER_TERMS_URL}\n` +
    '  Then re-run with `--accept-submission-terms` to confirm the statement explicitly.',
  APP_SUBMIT_FORM_GATE:
    'Note: Your app will be submitted for review only after you complete and submit the Google Form.',
  APP_SUBMIT_BROWSER_OPENED: (url: string, appId: string): string =>
    `We've opened a browser tab with the submission form for app ${appId}:\n  ${url}`,
  APP_SUBMIT_BROWSER_FAILED: (url: string, appId: string): string =>
    `We couldn't open a browser automatically. Open the submission form for app ${appId} yourself:\n  ${url}`,
  APP_SUBMIT_NEXT_STEPS: `Please submit the form for review. You'll receive an email once your app has been reviewed — check its status anytime with \`${CLI.APP_STATUS}\`.`,
  // TC-6.3. A never-uploaded app has no `app_versions` row, so the review-state read
  // fails — and the server's copy for that failure names `name`, `logo_uri`, `scopes`
  // and `redirect_uris` as the things to fix, which is misleading: all four can be
  // present and the read still fails. Nothing in `apiCodeMessages` maps it, so it was
  // relayed verbatim. Refused locally instead, before the read, on the one signal that
  // is certain — an app with no `version` has never been uploaded. Same shape and
  // reasoning as `assertInstallable`'s `requireUploaded` gate (`APP_INSTALL_NOT_UPLOADED`),
  // and a separate string because this names a different precondition in its own voice.
  APP_SUBMIT_NOT_UPLOADED: (appId: string): string =>
    `App ${appId} has never been uploaded, so it has no version to review.\n  Run \`${CLI.APP_UPLOAD}\` first, then re-run \`${CLI.APP_SUBMIT(appId)}\`.`,
  APP_SUBMIT_NO_FORM_URL: `Review submission is currently unavailable. This may happen if your app has not been uploaded yet or if it has already been submitted and is under review. You can check the current status of your app using \`${CLI.APP_STATUS}\`.`,

  // App status
  APP_STATUS_SELECT: 'Select an app:',
  APP_STATUS_TITLE: 'App status',
  // Canned copy per review state (server-side `app_submission_states.state`).
  // Reviewer feedback is delivered by email, not surfaced here (BEX-252).
  APP_STATUS_MESSAGE: (state: string): string => {
    switch (state) {
      // Empty/missing state is normalized to the "unknown" sentinel upstream
      // (src/commands/app/status.ts); '' is kept as a defensive fallthrough.
      case '':
      case 'unknown':
        return `Status information isn't available for your app yet. Make sure your app is public and has been uploaded with \`${CLI.APP_UPLOAD}\`.`;
      case 'draft':
        return "Your app is set up but hasn't been submitted for review yet.";
      case 'submitted':
        return 'Your app has been submitted and is waiting to be reviewed.';
      case 'in_review':
        return 'Your app is currently being reviewed by our team.';
      case 'approved':
        return 'Your app has been approved.';
      case 'rejected':
        return 'Your app was not approved. Check your email for details.';
      case 'changes_requested':
        return 'Changes have been requested for your app. Check your email for details.';
      default:
        return `Your app is in state "${state}".`;
    }
  },

  // App withdraw
  APP_WITHDRAW_SELECT: 'Select an app to withdraw:',
  APP_WITHDRAW_CONFIRM: (name: string, id: string) =>
    `Withdraw app "${name}" (${id}) from submission?`,
  APP_WITHDRAW_CANCELLED: 'Withdrawal cancelled.',
  APP_WITHDRAW_SUCCESS: (id: string) => `App ${id} withdrawn from submission.`,
  APP_WITHDRAW_NOT_SUBMITTED: (id: string) => `App ${id} has not been submitted yet.`,
  APP_WITHDRAW_SUBMIT_HINT: (id: string) => `Submit it first: ${CLI.APP_SUBMIT(id)}`,
  APP_SUBMIT_NOT_PUBLIC: (appId: string): string =>
    `App ${appId} is private. Private apps cannot be submitted for review. Only public apps are eligible for the approval process. Please make your app public before submitting it for review.`,

  // General
  ABORTED: 'Aborted.',
} as const;

// Nothing is gated any more, so there is no second object to spread in. This stayed a
// wrapper around `coreMessages` rather than collapsing into one export because that is
// what every call site imports; the indirection is also where a future gated-strings
// module would spread back in. See `lib/preview.ts` for why object literals need their
// own module to be gatable at all — esbuild cannot prune a property from one.
export const messages = {
  ...coreMessages,
};
