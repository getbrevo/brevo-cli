import { CliError } from './errors';

// Track whether URL suffix parts were stripped for deferred warning (avoid side effects at import time)
let strippedUrlSuffix: string | undefined;

function getStrippedUrlSuffix(parsed: URL): string | undefined {
  const pathname = parsed.pathname === '/' ? '' : parsed.pathname;
  const suffix = `${pathname}${parsed.search}${parsed.hash}`;
  return suffix || undefined;
}

function stripPath(parsed: URL): string {
  // Use origin only — endpoints already include full paths (e.g. /v3/account).
  // Prevents double-path issues when BREVO_API_URL includes a path like /v3.
  strippedUrlSuffix = getStrippedUrlSuffix(parsed);
  return parsed.origin;
}

export function warnIfPathStripped(): void {
  if (strippedUrlSuffix) {
    process.stderr.write(
      `  Warning: BREVO_API_URL path "${strippedUrlSuffix}" was stripped. Endpoints already include paths.\n`,
    );
    strippedUrlSuffix = undefined;
  }
}

function isLocalHttpAllowed(parsed: URL): boolean {
  return (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1')
  );
}

function resolveApiBase(): string {
  const raw = process.env.BREVO_API_URL || 'https://api.brevo.com';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new CliError(`Invalid BREVO_API_URL: "${raw}" is not a valid URL.`);
  }
  if (parsed.protocol === 'https:') return stripPath(parsed);
  if (isLocalHttpAllowed(parsed)) return stripPath(parsed);
  throw new CliError(
    `BREVO_API_URL must use HTTPS. Got: ${raw}\n  HTTP is only allowed for localhost/127.0.0.1.`,
  );
}

export const API_BASE = resolveApiBase();

function resolveOauthProxyUrl(): string {
  const raw = process.env.BREVO_OAUTH_PROXY_URL || 'https://oauth-cli.brevo.com';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new CliError(`Invalid BREVO_OAUTH_PROXY_URL: "${raw}" is not a valid URL.`);
  }
  if (parsed.protocol !== 'https:' && !isLocalHttpAllowed(parsed)) {
    throw new CliError(
      `BREVO_OAUTH_PROXY_URL must use HTTPS. Got: ${raw}\n  HTTP is only allowed for localhost/127.0.0.1.`,
    );
  }
  return parsed.origin;
}

export const OAUTH_PROXY_URL = resolveOauthProxyUrl();

/**
 * Base URL of the app-store service.
 *
 * The update-notice endpoint is called here **directly**, not through the v3
 * API gateway: the gateway enforces authentication on every path it fronts, and
 * this notice has to render while the user is logged out, mid-`brevo login`, or
 * holding expired credentials — exactly when telling them their CLI is stale
 * matters most. The service serves it unauthenticated.
 *
 * Override with BREVO_APP_STORE_URL to point at a non-production environment.
 */
function resolveAppStoreUrl(): string {
  const raw = process.env.BREVO_APP_STORE_URL || 'https://app-store-bo-be.brevo.com';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new CliError(`Invalid BREVO_APP_STORE_URL: "${raw}" is not a valid URL.`);
  }
  if (parsed.protocol !== 'https:' && !isLocalHttpAllowed(parsed)) {
    throw new CliError(
      `BREVO_APP_STORE_URL must use HTTPS. Got: ${raw}\n  HTTP is only allowed for localhost/127.0.0.1.`,
    );
  }
  return parsed.origin;
}

export const APP_STORE_BASE = resolveAppStoreUrl();

// Header identifying the CLI on every API request. The backend parses it to
// emit product-tracking events (e.g. "CLI installed") on the `cli` Kafka topic.
// Format: `brevo-cli/<version> (<os>[; auth=<method>])` — see lib/telemetry.ts.
export const USER_AGENT_HEADER = 'User-Agent';

// Auth-method markers carried in the User-Agent comment — part of the same
// backend contract as USER_AGENT_HEADER, so they live here rather than inline.
export const CLI_AUTH_METHODS = {
  API_KEY: 'api_key',
  OAUTH: 'oauth',
} as const;

const coreEndpoints = {
  ACCOUNT: '/v3/account/info',
  // Sub-accounts of a master (corporate) account — `{ count, subAccounts: [...] }`.
  // `offset` and `limit` are both required (there is no "return everything" call),
  // so `count` is the paging terminator. `app install` / `app uninstall` read this to
  // resolve a target account when no <account-id> was given.
  CORPORATE_SUB_ACCOUNTS: '/v3/corporate/subAccount',
  APP_STORE_APPS: '/v3/app-store/apps',
  APP_STORE_APP: (appId: string) => `/v3/app-store/apps/${encodeURIComponent(appId)}`,
  // Served by the app-store service directly (APP_STORE_BASE), not via the v3
  // gateway — see resolveAppStoreUrl above and services/cli-info.ts.
  CLI_INFO: '/cli/info',
  APP_STORE_APP_UPLOAD: (appId: string) => `/v3/app-store/apps/${encodeURIComponent(appId)}/upload`,
  // BEX-486 / BEX-481 — scopes-only PATCH for an M2M app. ASSUMPTION pending BEX-481:
  // path and body shape (`{ scopes }`) are not yet confirmed against a real backend
  // implementation — see the plan for BEX-486. Must not touch grant_types/redirect_uris/
  // public; only the scopes array changes. The CLI always sends the full desired scope
  // list — the app's new scopes are exactly what's in the request — never a partial
  // add/remove delta, so the server can apply it as a straight replace.
  APP_STORE_APP_SCOPES: (appId: string) => `/v3/app-store/apps/${encodeURIComponent(appId)}/scopes`,
  // BEX-482 / backend "brevo app token [Backend]" (not yet built at the time this was
  // written) — mints a short-lived M2M access token for an app. ASSUMPTION pending that
  // ticket: path and body shape (`{ scopes? }`) are a reasonable guess, not a verified
  // implementation — see the plan for BEX-482.
  APP_STORE_APP_TOKEN: (appId: string) => `/v3/app-store/apps/${encodeURIComponent(appId)}/token`,
  // BEX-484 — rotates an app's client secret (M2M, or a private consent-based OAuth app;
  // public apps are refused CLI-side because a public OAuth client has no secret). The
  // path, the optional `revoke_active_tokens: true` request key and the
  // `revoked_active_tokens` count that answers it are CONFIRMED against app-store-bo-be's
  // `http_cli_rotate_app_secret.go` and the OAuth service's rotate-secret route.
  //
  // What is version-dependent is which build an environment runs. The request key is sent
  // only when revocation was asked for, so a backend that predates it still serves a plain
  // rotation; the response key is optional on the way back, and when revocation WAS asked
  // for and no count comes back the command warns rather than staying silent — see
  // APP_SECRET_ROTATE_REVOKE_UNCONFIRMED.
  APP_STORE_APP_SECRET_ROTATE: (appId: string) =>
    `/v3/app-store/apps/${encodeURIComponent(appId)}/secret/rotate`,
  // Per-account availability for UI apps (BEX-290). Until an in-product
  // enable/disable surface ships, this endpoint *is* the install mechanism for
  // an action link: POST to install into an account, DELETE to remove.
  //
  // Both verbs take the same body — `client_id` (the *caller's* organization ID,
  // which the server uses to resolve the app, and which it falls back to as the
  // install target), `deploy_client_id` (the numeric account being installed into),
  // `name`, `is_developer`. The `install` / `uninstall` *commands* are named for
  // the resource itself; `deploy_client_id` is the one wire field that still
  // carries the old server-side vocabulary — never rename it.
  //
  // DELETE resolves the install from this body rather than from an installation ID
  // (BEX-364) — the developer never sees one — so it answers 404 both for an unknown
  // app and for an install that isn't there. `app uninstall` reads either as
  // "not installed"; see the comment on its catch block.
  APP_STORE_APP_INSTALLS: (appId: string) =>
    `/v3/app-store/apps/${encodeURIComponent(appId)}/installs`,
  APP_STORE_SURFACE_POINTS: '/v3/app-store/surface-points',
  // The registry's distinct `location_name` values, and nothing else:
  // `{ locations: ["companyDetails", …], count: 3 }`. `app create` reads this for the
  // record-page prompt and then narrows the row read with `?location=<csv>`, rather than
  // pulling the whole registry to derive the same handful of strings client-side.
  APP_STORE_SURFACE_POINT_LOCATIONS: '/v3/app-store/surface-points/locations',
  // The public-app review lifecycle (BEX-405). Moved here from `preview-constants.ts` at
  // public-apps GA. `APP_STATE` is the canonical review-state read, shared by
  // `app status` and `app submit`'s preflight; the withdraw route answers 404 for both
  // "no such app" and "no such submission" — see `uninstallApp`/`withdrawApp` in
  // `services/app.ts` for why neither can be told apart by status code.
  APP_STATE: (appId: string): string => `/v3/app-store/apps/${encodeURIComponent(appId)}/state`,
  APP_STORE_APP_WITHDRAW: (appId: string): string =>
    `/v3/app-store/apps/${encodeURIComponent(appId)}/withdraw`,
  DP_FUNCTIONS: '/v3/dp-functions/functions',
  DP_FUNCTION: (id: string) => `/v3/dp-functions/functions/${encodeURIComponent(id)}`,
  DP_FUNCTION_GENERATE_STREAM: '/v3/dp-functions/generate/stream',
  DP_FUNCTION_CREATE: '/v3/dp-functions/functions',
  DP_FUNCTION_TEMPLATES: '/v3/dp-functions/functions/templates',
  DP_FUNCTION_CONTACTS: '/v3/dp-functions/live-data/contacts',
  DP_FUNCTION_EXECUTE: '/v3/dp-functions/execute',
  DP_FUNCTION_CREATE_FROM_TEMPLATE: '/v3/dp-functions/functions/from-template',
  APP_STORE_APP_FUNCTIONS: '/v3/app-store/app-functions',
  OAUTH_AUTHORIZE: '/oauth/authorize',
  OAUTH_TOKEN: '/oauth/token',
} as const;

// Kept as a wrapper around `coreEndpoints` — see the note on `CLI` below.
export const ENDPOINTS = {
  ...coreEndpoints,
};

/**
 * The app ID shown in `--help` examples.
 *
 * A UUID, because that is what an app ID is: `app create` issues one and `app-config.json`
 * stores it. The examples used to say `42`, which is short and copy-pasteable and reads as
 * a database row — so the first thing a user learned about `--app-id` was the wrong shape,
 * and every command taught it the same way. One constant so the eight commands that take
 * the flag cannot drift into showing two different shapes.
 *
 * Deliberately not a real app ID (see the public-repo rules in `CLAUDE.md`).
 */
export const EXAMPLE_APP_ID = '3f8c1a2e-5b47-4d9c-8e10-6a2b7d4f0c93';

const coreCli = {
  LOGIN: 'brevo login',
  INIT: 'brevo app init',
  HELP: 'brevo --help',
  APP_CREATE: 'brevo app create',
  APP_LIST: 'brevo app list',
  APP_SCAFFOLD: 'brevo app scaffold',
  // The bootstrap form, kept separate from the bare `APP_SCAFFOLD` above rather than
  // folding both into one function: the bare string is quoted in a dozen messages that
  // mean "run it here", and only the migration copy means "link that app into here".
  APP_SCAFFOLD_APP_ID: (appId?: string) =>
    appId ? `brevo app scaffold --app-id ${appId}` : 'brevo app scaffold --app-id <id>',
  APP_CREDENTIALS: (appId?: string) =>
    appId ? `brevo app credentials --app-id ${appId}` : 'brevo app credentials --app-id <id>',
  APP_DELETE_APP_ID: (appId?: string) =>
    appId ? `brevo app delete --app-id ${appId}` : 'brevo app delete --app-id <id>',
  APP_CREDENTIALS_REVEAL: (appId?: string) =>
    appId
      ? `brevo app credentials --reveal-secret --app-id ${appId}`
      : 'brevo app credentials --reveal-secret',
  APP_UPLOAD: 'brevo app upload',
  // The account ID is optional — omitted, both commands resolve the target from the
  // authenticated account. The no-argument form is the one to show in guidance copy.
  APP_INSTALL: (accountId?: string) =>
    accountId ? `brevo app install ${accountId}` : 'brevo app install',
  APP_UNINSTALL: (accountId?: string) =>
    accountId ? `brevo app uninstall ${accountId}` : 'brevo app uninstall',
  // The `--app-id` forms, used only by the non-interactive picker refusal: that message
  // offers a copy-pasteable replacement for the picker, so it has to NAME the app, which
  // the bare forms above deliberately don't.
  APP_INSTALL_APP_ID: (appId?: string) =>
    appId ? `brevo app install --app-id ${appId}` : 'brevo app install --app-id <id>',
  APP_UNINSTALL_APP_ID: (appId?: string) =>
    appId ? `brevo app uninstall --app-id ${appId}` : 'brevo app uninstall --app-id <id>',
  APP_DELETE: 'brevo app delete',
  APP_START: (feature?: string) =>
    feature ? `brevo app start ${feature}` : 'brevo app start <feature>',
  APP_SCOPES: 'brevo app available-scopes',
  // The public-app review lifecycle (BEX-405). Moved here from `preview-constants.ts` at
  // public-apps GA. `APP_STATUS` takes no app ID because every message quoting it is
  // already about a resolved app; the other two take an optional one so an error can name
  // the exact app to re-run against, falling back to a `<id>` placeholder.
  APP_STATUS: 'brevo app status',
  APP_SUBMIT: (appId?: string): string =>
    appId ? `brevo app submit --app-id ${appId}` : 'brevo app submit --app-id <id>',
  APP_WITHDRAW: (appId?: string): string =>
    appId ? `brevo app withdraw --app-id ${appId}` : 'brevo app withdraw --app-id <id>',
  // Distinct from APP_SCOPES above (`available-scopes` lists the catalog; this updates an
  // existing M2M app's granted scopes).
  // `scopes` fills the --scopes value with the caller's real list (quoted) — pass it
  // whenever the list is in hand, so a hint is copy-pasteable rather than carrying the
  // `<a,b,c>` placeholder, which a shell parses as two redirections.
  APP_SCOPES_UPDATE: (appId?: string, scopes?: string) =>
    `brevo app scopes update --app-id ${appId ?? '<id>'} --scopes ${
      scopes ? `"${scopes}"` : '<a,b,c>'
    }`,
  // Mints a short-lived M2M access token for an app (BEX-482).
  APP_TOKEN: (appId?: string) =>
    appId ? `brevo app token --app-id ${appId}` : 'brevo app token --app-id <id>',
  // Rotates an M2M app's client secret (BEX-484).
  APP_SECRET_ROTATE: (appId?: string) =>
    appId ? `brevo app secret rotate --app-id ${appId}` : 'brevo app secret rotate --app-id <id>',
  FUNCTION_LIST: 'brevo function list',
  FUNCTION_GET: 'brevo function get --id <id>',
  FUNCTION_ACTIVATE: 'brevo function activate --id <id>',
  FUNCTION_DEACTIVATE: 'brevo function deactivate --id <id>',
  FUNCTION_DELETE: 'brevo function delete --id <id>',
  FUNCTION_INIT: 'brevo function init',
  FUNCTION_DEPLOY: 'brevo function deploy --id <draft-id>',
  SKILL_INSTALL: 'brevo skill install',
  SKILL_UPDATE: 'brevo skill update',
  SKILL_UNINSTALL: 'brevo skill uninstall',
  SKILL_LIST: 'brevo skill list',
  SKILL_CHECK: 'brevo skill check',
} as const;

// Nothing is gated any more, so there is no second object to spread in. Kept as a wrapper
// around `coreCli` rather than collapsed into one export: `CLI` is what every call site
// imports, and this is where a future gated-constants module would spread back in.
// `lib/preview.ts` explains why such a module is needed at all — esbuild cannot prune a
// property from an object literal, so gated `CLI.*` names shipped as readable strings in
// the published binary until they were split out.
export const CLI = {
  ...coreCli,
};

export const DEFAULT_APP_FOLDER = 'my-app';
export const DEFAULT_PORT = 3009;
export const DEFAULT_REDIRECT_URI = `http://localhost:${DEFAULT_PORT}/auth/callback`;
export const PLACEHOLDER_CLIENT_ID = 'YOUR_CLIENT_ID';

// Override with BREVO_OAUTH_BASE_URL to point scope lookups and scaffolded
// project templates (project-writer.ts's `{{OAUTH_BASE}}`) at a non-production
// environment.
function resolveOauthBaseUrl(): string {
  const raw = process.env.BREVO_OAUTH_BASE_URL || 'https://oauth.brevo.com';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new CliError(`Invalid BREVO_OAUTH_BASE_URL: "${raw}" is not a valid URL.`);
  }
  if (parsed.protocol !== 'https:' && !isLocalHttpAllowed(parsed)) {
    throw new CliError(
      `BREVO_OAUTH_BASE_URL must use HTTPS. Got: ${raw}\n  HTTP is only allowed for localhost/127.0.0.1.`,
    );
  }
  return parsed.origin;
}

export const OAUTH_BASE = resolveOauthBaseUrl();
export const OAUTH_REALM = 'partner';
export const OAUTH_SCOPES_URL = `${OAUTH_BASE}/realms/${OAUTH_REALM}/scopes`;
// The token endpoint, spelled out once. `ENDPOINTS.OAUTH_TOKEN` is the bare path used
// against the API client's base URL; this is the absolute URL, which is what guidance
// copy has to print — an M2M app's whole runtime contract is a POST to it, and the
// created-app box is the only place the CLI ever tells the partner where that is.
export const OAUTH_TOKEN_URL = `${OAUTH_BASE}/realms/${OAUTH_REALM}/oauth/token`;

// Legacy catch-all OAuth scope being deprecated (BEX-214). Single source of
// truth for the spelling — every detection path goes through
// `containsLegacyAllScope` in lib/validators.
export const LEGACY_ALL_SCOPE = 'all';

/**
 * The `auth.type` value that marks an app as machine-to-machine on the wire.
 *
 * Sent on `POST /v3/app-store/apps` inside the `auth` block. A consent-based app sends
 * **no** `type` key at all rather than some counterpart value; the flow it is in is stated
 * once, at the top level, by `WIRE_APP_TYPE.OAUTH_CONSENT`. There is deliberately no
 * `'consent'` constant to pair with this one.
 */
export const M2M_AUTH_TYPE = 'm2m';

/**
 * The `app_type` values `brevo app create` sends on `POST /v3/app-store/apps`.
 *
 * **Not the same vocabulary as `app-config.json`'s `app_type` key**, which is a one-word
 * local label (`oauth` / `ui` / `function`) written by the project writer and never sent
 * anywhere. This one names the app type *and* the variant within it, because the two
 * things the platform has to branch on — which contract, and which flow of it — are not
 * separable at the top level of the request. The two fields share a name and nothing else:
 * different values, different source (derived from the request's own discriminator block,
 * see `wireAppTypeForBlock`), different lifetime.
 *
 * A UI app's value is completed with the block's `extension_type`
 * (`ui_app.actionLink` today), so the day another extension type becomes authorable there
 * is nothing here to remember to update.
 */
export const WIRE_APP_TYPE = {
  FUNCTION: 'brevo_function',
  UI_PREFIX: 'ui_app',
  OAUTH_CONSENT: 'oauth.consent',
  OAUTH_M2M: 'oauth.m2m',
} as const;

/**
 * The `?type=` values `GET /v3/app-store/apps` filters on, keyed by the token
 * `brevo app list --type` accepts.
 *
 * **A third vocabulary — do not unify it with either of the other two.** Only
 * `brevo_function` coincides with `WIRE_APP_TYPE` above: `app create` sends
 * `oauth.consent` / `oauth.m2m` / `ui_app.<extension_type>`, while this filter
 * takes a bare `oauth` / `ui_app` / `m2m`. `app-config.json`'s local `app_type`
 * label is a third spelling again. Same reasoning as the `app_type` pair: a
 * shared name is not a shared vocabulary.
 *
 * The **keys** are the user-facing side, and they follow the CLI's own words
 * rather than the wire's — `appType` in `--json` output is `oauth` / `ui` /
 * `function` and `authType` is `m2m`, so a user who read one output can type
 * the other. The wire spellings are deliberately *not* accepted as input.
 *
 * Kept here rather than in `src/app-types/` because `m2m` is an auth flow, not
 * an app type: adding it to `AppTypeId` would break every exhaustive branch the
 * registry relies on, which is exactly what that type exists to do — and a
 * filter token must not be what triggers it.
 */
export const LIST_FILTER_APP_TYPE = {
  oauth: 'oauth',
  ui: 'ui_app',
  function: 'brevo_function',
  m2m: 'm2m',
} as const;

export type ListFilterAppType = keyof typeof LIST_FILTER_APP_TYPE;

/** The accepted `--type` tokens, in help/error order. One source for both. */
export const LIST_FILTER_APP_TYPE_VALUES = Object.keys(LIST_FILTER_APP_TYPE) as ListFilterAppType[];

export const DEFAULT_SCOPES: readonly string[] = [
  'contacts:read',
  'contacts:write',
  'crm:read',
  'crm:write',
] as const;

// ──────────────── UI apps (BEX-290) ────────────────
// A UI app has no OAuth block at all — its config carries an empty
// `auth: {}`, so there is no per-type default scope set (BEX-290 follow-up).

/**
 * Extension-point slot grammar: `<location>.<place>.<kind>` (BEX-350).
 *
 * The CLI holds no list of valid slot names. It used to mirror the platform's
 * twelve-row `extension_points` registry here so `app upload` could pre-flight a
 * hand-edited `surface_point_list` offline, but that mirror could only ever be a
 * lagging copy: a slot the platform had and the mirror didn't failed an upload the
 * server would have accepted, and a slot the platform had dropped still passed.
 *
 * The registry is now the only authority, read at the two points that need it:
 * `app create` prompts from it (`GET /v3/app-store/surface-points/locations` for the
 * record pages, then `GET /v3/app-store/surface-points?location=<csv>` for the
 * placements on the pages that were picked), and the upload
 * endpoint checks every authored name against `extension_points` in one indexed
 * read, answering 400 with the offending names (`checkExtensionPoints`, BEX-361).
 * Neither the UI kit's exact-match rendering nor the platform's silent drop of an
 * unregistered name has changed — a bad slot is still invisible in production —
 * but the partner is now told by the layer that actually knows.
 */

/**
 * There is deliberately no friendly-name map for record pages OR for placements, and no
 * default page.
 *
 * `app create`'s prompts show the registry's own values verbatim: `location_name`
 * (`contactDetails`, …) for the page, then `section_name — component_type`
 * (`headerMenu — action`) for the placement on it. Two local maps used to sit here — a
 * `contact → contactDetails` page map, and an `EXTENSION_PLACE_LABELS` placement map that
 * rendered `headerMenu` as `Header "More" (•••) menu` and the kind segment as
 * `menu entry` / `card`. Both are gone for the same reason: each gave a server-supplied
 * identifier a second, CLI-owned name that had to be kept in step with the platform,
 * needed a guess for anything the map didn't know (so the prompt mixed two vocabularies),
 * and let the prompt show something the API never said. Do not reintroduce either.
 */

/**
 * `extension_type` values, camelCase per BEX-350 — the same casing as the
 * extension-point grammar. Source of truth is `FEATURE_TYPES` in the
 * extensibility UI kit (integrations-common-frontend
 * `shared/constants/global.ts`); the kit routes on an exact match against these
 * strings.
 *
 * The pre-BEX-350 snake_case spellings (`action_link`, `iframe_extension`,
 * `legacy_component`) are deliberately NOT accepted. The kit still maps them for
 * backward compatibility, but that map is slated for removal once every producer
 * emits camelCase — and the CLI is a producer, so it only ever writes canonical
 * values. The CLI never wrote snake_case and UI apps went GA (BEX-290) already on
 * camelCase, so no authored config in the wild carries the old spellings; a respelling
 * from here on would need a migration path.
 */
export const EXTENSION_TYPE_ACTION_LINK = 'actionLink';
export const EXTENSION_TYPE_IFRAME = 'iframeExtension';
export const EXTENSION_TYPE_LEGACY = 'legacyComponent';

export const LINK_TARGETS: readonly string[] = ['_blank', '_self'] as const;
// NOT authored into app-config.json (BEX-290) — `brevo app upload` injects this value
// into an actionLink's upload payload, and `brevo app create` never writes it. Sent
// explicitly rather than left to a default, so the payload is unambiguous.
export const DEFAULT_LINK_TARGET = '_blank';

/**
 * The only link_target uploads accept today. `_self` is refused server-side even though
 * both the platform and the UI kit handle it, so the CLI writes `_blank` unconditionally
 * rather than prompting for a choice one of whose options would 400.
 *
 * To restore the choice: widen this back to LINK_TARGETS and re-add the prompt, in step
 * with the server relaxing its own check.
 */
export const UPLOADABLE_LINK_TARGETS: readonly string[] = [DEFAULT_LINK_TARGET] as const;

/**
 * The `modal_size` vocabulary for an `iframeExtension` entry, and the one the create
 * prompt offers. A FIELD vocabulary, not a registry mirror: these are the three values
 * the UI kit knows how to size a modal to, fixed by the kit rather than seeded per slot,
 * so pinning them locally cannot lag the way a copy of the extension-point registry would.
 *
 * `DEFAULT_MODAL_SIZE` is what an absent value means, AND what `brevo app create` writes
 * when the partner takes the default — the two are deliberately the same value rather than
 * the field being omitted. An entry states its own presentation, so a reader of
 * `app-config.json` never has to know what an absent key falls back to; the same contract
 * `layout: "modal"` has. Absent stays valid on the wire and in `validateUiApp`, so configs
 * authored before either field was written still upload unchanged.
 */
export const UI_APP_MODAL_SIZES: readonly string[] = ['small', 'medium', 'large'] as const;
export const DEFAULT_MODAL_SIZE = 'large';

export const BREVO_DASHBOARD_API_KEYS_URL = 'https://app.brevo.com/settings/keys/api';
export const BREVO_API_KEY_DOCS_URL = 'https://developers.brevo.com/docs/api-key-authentication';
export const BREVO_STATUS_URL = 'https://status.brevo.com';
export const BREVO_DOCS_URL = 'https://developers.brevo.com';
export const BREVO_CLI_REFERENCE_URL = 'https://developers.brevo.com/docs/cli-reference';
export const BREVO_OAUTH_SCOPES_DOCS_URL =
  'https://developers.brevo.com/docs/oauth-scopes#scope-catalog';
export const BREVO_DEVELOPER_TERMS_URL = 'https://developers.brevo.com/docs/apps-developer-terms';
