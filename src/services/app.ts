import inquirer from 'inquirer';
import { ApiClient } from '../api/client';
import { ENDPOINTS } from '../lib/constants';
import { ApiError, CliError } from '../lib/errors';
import { EXIT_CODES } from '../lib/exit-codes';
import { logInfo } from '../lib/logger';
import { createSpinner } from '../lib/ui';
import { messages } from '../lang/en';
import {
  OAuthApp,
  CreateAppResponse,
  AppStateResponse,
  RawSurfacePointRow,
  SurfacePointLocationsResponse,
  SurfacePointRow,
  SurfacePointsResponse,
  UiApp,
  UploadAppPayload,
  UploadAppResponse,
} from '../types';
import {
  AppCredential,
  getAppCredentials,
  getOrganizationId,
  saveAppCredentials,
} from '../lib/config';
import { normalizeAppId } from './normalize-app-id';

/** First of the candidates that is a non-blank string, trimmed; `undefined` if none is. */
function firstNonEmptyString(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return undefined;
}

/**
 * `{ key: value }` when the value is present, `{}` when it is not — so a row missing a
 * column stays missing rather than gaining an explicit `undefined`, which would survive
 * `JSON.stringify` differently and show up in the upload diff.
 */
function pick<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

/**
 * The create response exactly as it comes off the wire: OAuth fields may arrive
 * nested under `auth`, top-level, or (for a UI app) not at all.
 */
type RawCreateAppResponse = CreateAppResponse & {
  auth?: {
    client_id?: string;
    client_secret?: string;
    scopes?: string[];
    redirect_uris?: string[];
  };
};

/**
 * Lift the create response's `auth` block to the top level.
 *
 * The unified-payload work moved the create REQUEST's OAuth fields inside `auth`,
 * to match the upload endpoint. The platform's nested-contract handler
 * (`http_cli_create_app_public.go`) echoes that nesting straight back, so the
 * response became `{app_id, name, version, distribution_type, auth: {...}}` while
 * every caller still read the flat shape. Nothing type-errored, so it shipped:
 * `app create` printed `Client ID: undefined`, dropped its `Redirect URL n:` lines,
 * `--json` silently omitted `clientId`/`redirectUri` (JSON.stringify drops
 * undefined), and the scaffold read-back fallback lost its callbacks too.
 *
 * Normalising here rather than at the ~7 read sites keeps the fix in one place and
 * keeps `CreateAppResponse` a single shape for everything downstream. `auth` is
 * removed after lifting so there is exactly one place to read each field.
 *
 * Both shapes are tolerated because the flat handler is still live on some
 * deployments — this is a compatibility shim, not a migration, and it can go once
 * the nested contract is the only one in production (RELEASE-CHECKLIST.md).
 *
 * A present flat field wins over its nested twin. They should never disagree; if
 * they do, the shape that shipped is the one callers already expect, and quietly
 * preferring the other would be a behaviour change hiding inside a shim.
 */
function flattenCreateAuth(raw: RawCreateAppResponse): CreateAppResponse {
  const { auth, ...rest } = raw;
  if (!auth) return rest;
  return {
    ...rest,
    ...pick('client_id', rest.client_id ?? auth.client_id),
    ...pick('client_secret', rest.client_secret ?? auth.client_secret),
    ...pick('redirect_uris', rest.redirect_uris ?? auth.redirect_uris),
    ...pick('scopes', rest.scopes ?? auth.scopes),
  };
}

function rethrowNotFound(err: unknown, appId: string): never {
  if (err instanceof ApiError && err.statusCode === 404) {
    throw new CliError(messages.APP_NOT_FOUND(appId), err.exitCode);
  }
  throw err;
}

/**
 * Whether an app is machine-to-machine (BEX-486).
 *
 * HEURISTIC, not a server-sent discriminator — `OAuthApp` carries no `type`/`app_type`
 * field distinguishing an M2M app from a consent-based one (verified: neither exists on
 * the type). This mirrors the structural signal `app create`'s own M2M detection relies
 * on: an OAuth app (`client_id` present) with no redirect URIs and no `ui_app`/
 * `brevo_function` block. Prefer a real discriminator over this heuristic the moment
 * BEX-481 (or related backend work) exposes one on `GET /v3/app-store/apps/{id}`.
 */
export function isM2mApp(app: OAuthApp): boolean {
  return Boolean(app.client_id) && !app.ui_app && !app.brevo_function && !app.redirect_uris?.length;
}

/**
 * Whether `brevo app secret rotate` may rotate this app's client secret: an M2M app, or a
 * consent-based OAuth app that is NOT publicly distributed.
 *
 * Public OAuth apps are refused because a public app is registered as a PUBLIC OAuth client
 * (PKCE) and a public client has no secret: brevo-oauth-service assigns one only to a
 * confidential client, and its rotate route answers "cannot rotate secret for public
 * client". There is nothing to rotate. (An earlier version of this comment said their
 * secret was "in use by every account that installed it" — plausible, and wrong.)
 *
 * UI and function apps are refused because this command does not support them, not for want
 * of a secret: a private iframe UI app's signing client has a real one that the platform
 * will rotate.
 *
 * `distribution_type` is optional on the wire and private is the create-time default, so an
 * ABSENT value is read as private — the test is `!== 'public'`, never `=== 'private'`, or a
 * server build that omits the field would refuse every app it returns.
 *
 * Kept separate from {@link isM2mApp}, which still gates the genuinely M2M-only surfaces
 * (`app token`, `app scopes update`).
 */
export function isSecretRotatable(app: OAuthApp): boolean {
  return (
    Boolean(app.client_id) &&
    !app.ui_app &&
    !app.brevo_function &&
    (isM2mApp(app) || app.distribution_type !== 'public')
  );
}

/** A minted M2M access token (BEX-482), normalized from the wire response. */
export interface AppToken {
  accessToken: string;
  tokenType: string;
  expiresIn: number;
  scope?: string;
}

/**
 * The token-mint response exactly as it might come off the wire.
 *
 * ASSUMPTION pending the "brevo app token [Backend]" ticket (not yet built): this is a
 * reasonable guess at a standard OAuth token response shape, not a verified contract.
 */
interface RawAppTokenPayload {
  access_token?: unknown;
  token_type?: unknown;
  expires_in?: unknown;
  scope?: unknown;
}

/**
 * Validates and normalizes a token-mint response, returning `null` for a shape this CLI
 * doesn't recognize rather than trusting it blindly — the backend contract is unverified
 * (see `RawAppTokenPayload`). `token_type` defaults to `'Bearer'` when absent rather than
 * failing validation on it: the ticket only guarantees a Bearer `access_token`, and OAuth
 * token responses commonly omit or vary this field.
 */
function normalizeAppToken(raw: RawAppTokenPayload): AppToken | null {
  if (typeof raw.access_token !== 'string' || !raw.access_token) return null;
  if (
    typeof raw.expires_in !== 'number' ||
    !Number.isFinite(raw.expires_in) ||
    raw.expires_in <= 0
  ) {
    return null;
  }
  return {
    accessToken: raw.access_token,
    tokenType: typeof raw.token_type === 'string' && raw.token_type ? raw.token_type : 'Bearer',
    expiresIn: raw.expires_in,
    scope: typeof raw.scope === 'string' ? raw.scope : undefined,
  };
}

/** The result of rotating an app's client secret (BEX-484), normalized from the wire response. */
export interface RotatedSecret {
  // Absent when the response omits `client_id`. Deliberately NOT defaulted to the app ID:
  // an app's UUID and its OAuth client_id are different identifiers, and a caller that
  // caches or prints this field would be handing out a value the token endpoint rejects.
  // The caller has the fetched app in hand and can fall back to its real client_id.
  clientId?: string;
  clientSecret: string;
  // Present only if the backend supports dual-secret rotation and the old secret keeps
  // working until this instant — absent means a hard swap (the old secret stops working
  // immediately), which is the v1 assumption this command is built against.
  graceUntil?: string;
  // How many access tokens the server revoked, present only when it reports a count.
  // `0` is a real answer ("revocation ran, nothing was linked") and must survive
  // normalization — absent means the server said nothing, and the command then says
  // nothing either rather than printing a zero it cannot stand behind.
  revokedActiveTokens?: number;
}

/** Caller-supplied options for {@link AppService.rotateAppSecret}. */
export interface RotateSecretOptions {
  /**
   * Ask the server to revoke the app's stored tokens as part of the rotation: the records
   * holding its access and refresh tokens, so nothing can be renewed. Access tokens already
   * issued stay valid until they expire.
   */
  revokeActiveTokens?: boolean;
}

/**
 * The rotate-secret response exactly as it comes off the wire.
 *
 * `client_id`, `client_secret` and `revoked_active_tokens` are confirmed against
 * app-store-bo-be's `cliRotateAppSecretResponse`. `grace_until` is NOT: it is a forward
 * declaration for a dual-secret grace window that does not exist yet — today's rotate is a
 * hard swap, so the field never arrives. Every field is optional here, so a server that
 * sends none of the optional ones still produces a usable rotation.
 */
interface RawRotateSecretPayload {
  client_id?: unknown;
  client_secret?: unknown;
  grace_until?: unknown;
  revoked_active_tokens?: unknown;
}

/**
 * Validates and normalizes a rotate-secret response, returning `null` for a shape this CLI
 * doesn't recognize rather than trusting it blindly — same reasoning as
 * {@link normalizeAppToken}. A missing `client_id` stays missing rather than failing
 * validation (the secret is the one field this command cannot proceed without) and rather
 * than falling back to the app ID — a previous version did that, and an app UUID standing
 * in for an OAuth client_id poisons everything downstream that treats the field as real.
 */
function normalizeRotatedSecret(raw: RawRotateSecretPayload): RotatedSecret | null {
  if (typeof raw.client_secret !== 'string' || !raw.client_secret) return null;
  return {
    clientId: typeof raw.client_id === 'string' && raw.client_id ? raw.client_id : undefined,
    clientSecret: raw.client_secret,
    graceUntil:
      typeof raw.grace_until === 'string' && raw.grace_until ? raw.grace_until : undefined,
    // Tested for number-ness rather than truthiness: `0` is a meaningful count (the
    // revocation ran and found nothing linked), and a truthy check would erase it into
    // "the server said nothing", which prints differently.
    revokedActiveTokens:
      typeof raw.revoked_active_tokens === 'number' && Number.isFinite(raw.revoked_active_tokens)
        ? raw.revoked_active_tokens
        : undefined,
  };
}

/**
 * An account identifier as a number, or `undefined` when it is not one.
 *
 * Brevo identifies accounts two different ways depending on where the value came
 * from — a sub-account listing yields an integer `id`, while `organization_id` may be
 * a UUID — but **both body fields on the installs resource are Go `int64`**, and the
 * handler decodes the body *before* it consults anything else. A UUID in either field
 * is therefore a decode failure: HTTP 400, whole request lost.
 *
 * So a non-numeric identifier is dropped from the payload rather than sent. Omission
 * is not a loss of information, because the server has a better answer for each field
 * than the CLI does — see {@link buildInstallPayload}. What must never happen is
 * `Number()` on everything: `Number('550e8400-…')` is `NaN`, which `JSON.stringify`
 * emits as `null`, and `null` is a decode failure too.
 */
function toNumericIdentifier(value: string | undefined): number | undefined {
  const trimmed = value?.trim();
  return trimmed && /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

/**
 * The caller's own account identifier, as a display/target string.
 *
 * Unlike the wire fields this keeps a UUID intact — it is what `app install` labels the
 * target with and what a plain account resolves to when no `[account-id]` was given.
 * Only an absent or blank value throws, since that means the credentials carry no
 * account at all and re-authenticating is the fix.
 */
export function getCallerAccountId(): string {
  const organizationId = getOrganizationId()?.trim();
  if (!organizationId) {
    throw new CliError(messages.APP_INSTALL_MISSING_CLIENT_ID);
  }
  return organizationId;
}

/**
 * Body shared by both verbs on the app-store installs resource (BEX-290).
 *
 * Both identifiers are **optional on the wire, and deliberately so** — the server
 * resolves each one better than the CLI can when it is absent:
 *
 * - `client_id` is the caller, the account that owns the app, which the server
 *   resolves it against via `FindIDByUUID(uuid, client_id)`. The handler reads the
 *   `X-Sib-Client-Id` header *first* and only falls back to this field, and the API
 *   gateway populates that header from the api-key/bearer credential the CLI already
 *   sends. So this is a fallback for a header that is normally there — worth sending
 *   when it is a number, never worth a 400 when it isn't.
 * - `deploy_client_id` is the target the install lands in, and the server defaults it
 *   to the caller when absent. That default is exactly right for a plain account
 *   installing into itself, which is the only case that can produce a non-numeric value
 *   here (an explicit `[account-id]` is numeric by `parseAccountId`, and a sub-account
 *   `id` is numeric by construction).
 *
 * The two are not interchangeable: they differ whenever a corporate account installs
 * into a sub-account, and collapsing them 404s the app lookup.
 */
function buildInstallPayload(accountId: string, name: string) {
  return {
    ...pick('client_id', toNumericIdentifier(getOrganizationId())),
    ...pick('deploy_client_id', toNumericIdentifier(accountId)),
    name,
    is_developer: true,
  };
}

/**
 * Check apps exist and throw with user-facing message if empty.
 */
function logEmptyAndThrow(): never {
  logInfo(`\n  ${messages.APP_LIST_EMPTY}\n`);
  throw new CliError(messages.APP_LIST_EMPTY, EXIT_CODES.ERROR);
}

/**
 * Merge the locally cached credentials into a freshly-read app, in place: prefer the remote
 * value, fall back to the cache for a field the GET did not carry.
 *
 * Returns the names of the fields where the cache and the server both had a value and they
 * disagreed — the caller surfaces those as a staleness warning rather than silently picking
 * a side.
 */
function mergeCachedCredentials(app: OAuthApp, local: AppCredential | undefined): string[] {
  const diffs: string[] = [];
  if (!local) return diffs;

  if (!app.client_id && local.clientId) {
    app.client_id = local.clientId;
  } else if (local.clientId && local.clientId !== app.client_id) {
    diffs.push('client_id');
  }

  if (!app.client_secret && local.clientSecret) {
    app.client_secret = local.clientSecret;
  } else if (local.clientSecret && local.clientSecret !== app.client_secret) {
    diffs.push('client_secret');
  }

  return diffs;
}

export function createAppService(client: ApiClient) {
  async function fetchAppsList(options?: { type?: string }): Promise<OAuthApp[]> {
    const path = options?.type
      ? `${ENDPOINTS.APP_STORE_APPS}?type=${encodeURIComponent(options.type)}`
      : ENDPOINTS.APP_STORE_APPS;
    const apps = await client.get<OAuthApp[]>(path);
    return (apps || []).map(normalizeAppId);
  }

  return {
    fetchAppsList,

    /**
     * The record-page locations the registry offers, in server order (BEX-361).
     *
     * `GET .../surface-points/locations` answers with the distinct `location_name` values
     * and nothing else (`{ locations, count }`), which is exactly what `app create`'s
     * record-page prompt needs. Reading it beats pulling every row and reducing to the
     * same handful of strings: it is the registry's own answer to "which pages exist"
     * rather than the CLI's inference from whichever rows happened to come back, and it
     * doesn't make the page prompt wait on the full registry.
     *
     * Tolerates a bare array alongside the wrapped shape, and drops non-string, blank and
     * duplicate entries, so callers can trust every value they get.
     *
     * `extensionType` narrows to the pages that still have at least one slot enabled for
     * that type (`?extension_type=`, BEX-422), so the page prompt cannot offer a page whose
     * every placement the row read then hides. A server predating the filter ignores the
     * parameter and answers unnarrowed, which the row read's own type check absorbs.
     *
     * Errors propagate — the caller owns the actionable message, same as below.
     */
    async fetchSurfacePointLocations(extensionType?: string): Promise<string[]> {
      const type = String(extensionType ?? '').trim();
      const query = type ? `?extension_type=${encodeURIComponent(type)}` : '';
      const res = await client.get<SurfacePointLocationsResponse | string[] | null>(
        `${ENDPOINTS.APP_STORE_SURFACE_POINT_LOCATIONS}${query}`,
      );
      const raw = Array.isArray(res) ? res : (res?.locations ?? []);
      const locations = new Set<string>();
      for (const entry of raw) {
        if (typeof entry !== 'string') continue;
        const name = entry.trim();
        if (name) locations.add(name);
      }
      return [...locations];
    },

    /**
     * Read the extension-point registry rows for UI-app slot authoring (BEX-361).
     *
     * `locations` narrows to the given `location_name` values (comma-separated on the
     * wire), which is how `app create` fetches the placements for the pages a partner
     * actually picked — the pages come from `fetchSurfacePointLocations` above. Omit it
     * for the whole registry, which the create flow only falls back to when the narrowed
     * read doesn't cover the picked pages.
     *
     * `extensionType` narrows server-side to the slots enabled for that type
     * (`?extension_type=`, BEX-422). The server owns the enable/disable state — a disabled
     * slot is absent from the catalogue entirely, filter or no filter — but the create flow
     * STILL checks each row's own `extension_type_list`: a server predating the filter
     * ignores the parameter, and the unfiltered retry path deliberately drops it.
     *
     * The backend route is specified (app-store-bo-be GET /cli/surface-points) but not
     * built yet; only the public /v3 mapping is assumed — tracked in the branch-local
     * docs.md (see CLAUDE.md → Working docs). Errors propagate — the caller owns the
     * actionable message, since a 404 currently just means "endpoint not built".
     *
     * Normalization: rows are keyed on `extension_point_name`, falling back to the pre-BEX-361
     * `extension_point` spelling, and the three decomposed segments accept either naming
     * (see RawSurfacePointRow for why both are tolerated). The type list accepts THREE
     * namings for the same reason: `enabled_extension_types` (what the endpoint serves since
     * BEX-422), the CLI's own `extension_type_list`, and the pre-BEX-361 draft's
     * `supported_extension_types` — newest spelling wins. Rows with no usable name are
     * dropped and duplicates deduped, so callers can trust every row's identity.
     */
    async fetchSurfacePoints(
      locations?: readonly string[],
      extensionType?: string,
    ): Promise<SurfacePointRow[]> {
      const filter = (locations ?? []).map((l) => String(l).trim()).filter(Boolean);
      const type = String(extensionType ?? '').trim();
      const params = new URLSearchParams();
      if (filter.length) params.set('location', filter.join(','));
      if (type) params.set('extension_type', type);
      const query = params.size ? `?${params.toString()}` : '';
      const res = await client.get<SurfacePointsResponse | RawSurfacePointRow[] | null>(
        `${ENDPOINTS.APP_STORE_SURFACE_POINTS}${query}`,
      );
      const rows = Array.isArray(res) ? res : (res?.surface_points ?? []);
      const seen = new Set<string>();
      const normalized: SurfacePointRow[] = [];
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const name = firstNonEmptyString(row.extension_point_name, row.extension_point);
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const {
          extension_point: _legacyName,
          location: legacyLocation,
          place: legacyPlace,
          kind: legacyKind,
          supported_extension_types: legacySupportedTypes,
          enabled_extension_types: enabledTypes,
          ...rest
        } = row;
        const typeList = enabledTypes ?? row.extension_type_list ?? legacySupportedTypes;
        normalized.push({
          ...rest,
          extension_point_name: name,
          ...pick('location_name', firstNonEmptyString(row.location_name, legacyLocation)),
          ...pick('section_name', firstNonEmptyString(row.section_name, legacyPlace)),
          ...pick('component_type', firstNonEmptyString(row.component_type, legacyKind)),
          ...(typeList ? { extension_type_list: typeList } : {}),
        });
      }
      return normalized;
    },

    async fetchApp(appId: string): Promise<OAuthApp | null> {
      let app: OAuthApp;
      try {
        app = await client.get<OAuthApp>(ENDPOINTS.APP_STORE_APP(appId));
      } catch (err) {
        rethrowNotFound(err, appId);
      }
      return app ? normalizeAppId(app) : null;
    },

    /**
     * Canonical read of an app's review lifecycle state. This is the single
     * state-read path — `brevo app status` and, later, `submit` (BEX-251) and
     * `withdraw` (BEX-253) all go through here rather than querying separately.
     * Read-only; no mutation.
     */
    async fetchAppState(appId: string): Promise<AppStateResponse> {
      let res: AppStateResponse;
      try {
        res = await client.get<AppStateResponse>(ENDPOINTS.APP_STATE(appId));
      } catch (err) {
        rethrowNotFound(err, appId);
      }
      return res;
    },

    async pickApp(
      promptMessage: string,
      formatChoice?: (app: OAuthApp) => string,
    ): Promise<string> {
      const spinner = createSpinner('Loading apps...');
      const apps = await fetchAppsList();
      spinner.stop();
      if (apps.length === 0) {
        logEmptyAndThrow();
      }

      const { selectedApp } = await inquirer.prompt([
        {
          type: 'rawlist',
          name: 'selectedApp',
          message: promptMessage,
          choices: apps.map((a) => {
            const appName = a.name || 'App ' + a.app_id;
            return {
              name: formatChoice
                ? formatChoice(a)
                : `${appName}  (App ID: ${a.app_id}, Client ID: ${a.client_id})`,
              value: a.app_id,
            };
          }),
        },
      ]);
      return selectedApp as string;
    },

    /**
     * Fetch app from API and merge with local cache.
     * The GET endpoint may not return client_secret (only shown at creation),
     * so we fall back to the locally cached value.
     *
     * `tolerateMissing` turns a 404 into `null` instead of the friendly not-found
     * error. Only one caller wants that: `app create`'s read-back of the app it
     * just created, where a 404 means the server cannot resolve an ID it issued
     * itself moments earlier — see `fetchAppContext`'s `fallbackApp`. Every other
     * caller reads an ID the user supplied, where 404 genuinely means "wrong ID"
     * and must stay fatal.
     */
    async resolveAppCredentials(
      appId: string,
      opts?: { tolerateMissing?: boolean },
    ): Promise<{ app: OAuthApp; diffs: string[] } | null> {
      let raw: OAuthApp;
      try {
        raw = await client.get<OAuthApp>(ENDPOINTS.APP_STORE_APP(appId));
      } catch (err) {
        if (opts?.tolerateMissing && err instanceof ApiError && err.statusCode === 404) {
          return null;
        }
        rethrowNotFound(err, appId);
      }
      if (!raw) return null;
      const app = normalizeAppId(raw);
      const diffs = mergeCachedCredentials(app, getAppCredentials(appId));
      return { app, diffs };
    },

    /**
     * Save credentials to local cache.
     * Preserves existing local values when the app has missing fields
     * (e.g. GET endpoint doesn't return client_secret).
     */
    syncAppCredentials(appId: string, app: OAuthApp): void {
      const existing = getAppCredentials(appId);
      const clientId = app.client_id || existing?.clientId;
      const clientSecret = app.client_secret || existing?.clientSecret;
      // Only write if we have at least a client ID and a non-empty secret
      if (clientId && clientSecret) {
        saveAppCredentials(appId, { clientId, clientSecret });
      }
    },

    // The payload goes over the wire unchanged, for the same reason `uploadApp`
    // does: a top-level key outside the declared create contract is a key the
    // server can start rejecting. `source: 'cli'` used to be stamped here and was
    // removed — the backend derives the caller from the structured `User-Agent`
    // (`brevo-cli/...`, see telemetry.ts), so nothing is lost by not sending it.
    async createApp(payload: {
      name: string;
      distribution_type: 'public' | 'private';
      /**
       * What kind of app to create — `oauth.consent`, `oauth.m2m`, `ui_app.<extension_type>`
       * or `brevo_function` (`WIRE_APP_TYPE`). Built by the caller from the discriminator
       * block below and passed through untouched: this service must never synthesise or
       * default it, or the label could describe an app the body does not.
       */
      app_type: string;
      // OAuth fields travel inside `auth`, the same block the upload endpoint
      // takes (unified payload structure). Omitted entirely for UI and Function apps.
      //
      // `type` marks a machine-to-machine app (`client_credentials`), and a
      // consent-based app omits it rather than sending a counterpart value — so
      // this block stays byte-identical to what pre-M2M versions sent. An M2M app
      // sends no `redirect_uris` at all, which is why that key is optional here:
      // it has no callback, and `[]` would register state the grant never reads.
      auth?: {
        type?: string;
        scopes: string[];
        redirect_uris?: string[];
      };
      // Sent for UI apps only, under the same key the upload endpoint takes and
      // the same key the block carries in app-config.json. It is the app-type
      // discriminator on the wire as well as locally: without it, create has no
      // way to know the app has no OAuth flow, and rejects the absent `auth`
      // block with `redirect_uris is required and must not be empty`.
      ui_app?: UiApp;
      // Sent for Brevo Function apps only. An empty object that tells the server
      // this app has no OAuth flow — the discriminator on the wire.
      brevo_function?: Record<string, never>;
    }): Promise<CreateAppResponse> {
      const raw = await client.post<RawCreateAppResponse>(ENDPOINTS.APP_STORE_APPS, payload);
      return flattenCreateAuth(normalizeAppId(raw));
    },

    // The payload goes over the wire unchanged: the upload endpoint rejects
    // unknown top-level keys with a 400, and the CLI version already reaches
    // the server on every request via the User-Agent header (see telemetry.ts).
    async uploadApp(appId: string, payload: UploadAppPayload): Promise<UploadAppResponse> {
      return client.post<UploadAppResponse>(ENDPOINTS.APP_STORE_APP_UPLOAD(appId), payload);
    },

    async deleteApp(appId: string): Promise<void> {
      try {
        await client.delete(ENDPOINTS.APP_STORE_APP(appId));
      } catch (err) {
        rethrowNotFound(err, appId);
      }
    },

    /**
     * Set an M2M app's granted scopes (BEX-486). ASSUMPTION pending BEX-481: the exact
     * endpoint path/body shape is not yet confirmed against a real backend
     * implementation.
     *
     * `scopes` is always the FULL desired scope list — the command that calls this
     * pre-fills the interactive picker/prompt with the app's current scopes so a partner
     * edits a complete set rather than typing a delta, which is what lets this be a plain
     * replace with no separate add/remove mode. The response reflects the scope set the
     * server actually stored.
     *
     * Deliberately does NOT run the response through `normalizeAppId`: that throws on a
     * missing/malformed `app_id`, and the unverified response shape could plausibly be a
     * bare `{ scopes }` body or an empty one (a 204 maps to `{}`). The caller already knows
     * `appId` — it's what it just PATCHed — and only ever reads `.scopes` off the result
     * (with its own `?? newScopes` fallback), so trusting the response's own `app_id`
     * buys nothing and risks turning a successful update into a reported failure over a
     * field nobody reads back.
     */
    async updateAppScopes(appId: string, scopes: string[]): Promise<OAuthApp> {
      try {
        const raw = await client.patch<Partial<OAuthApp>>(ENDPOINTS.APP_STORE_APP_SCOPES(appId), {
          scopes,
        });
        return { ...raw, app_id: appId } as OAuthApp;
      } catch (err) {
        rethrowNotFound(err, appId);
      }
    },

    /**
     * Mint a short-lived M2M access token for an app (BEX-482). ASSUMPTION pending the
     * "brevo app token [Backend]" ticket (not yet built at the time this was written): the
     * endpoint path and body/response shape are a reasonable guess, not a verified
     * implementation.
     *
     * `scopes` omitted (or empty) sends no `scopes` key at all, rather than `scopes: []` —
     * keeping "request the app's full granted set" unambiguous from "explicitly request
     * zero scopes".
     */
    async mintAppToken(appId: string, scopes?: string[]): Promise<AppToken> {
      try {
        const body = scopes && scopes.length > 0 ? { scopes } : undefined;
        const raw = await client.post<RawAppTokenPayload>(
          ENDPOINTS.APP_STORE_APP_TOKEN(appId),
          body,
        );
        const token = normalizeAppToken(raw);
        if (!token) throw new CliError(messages.APP_TOKEN_MALFORMED_RESPONSE);
        return token;
      } catch (err) {
        rethrowNotFound(err, appId);
      }
    },

    /**
     * Rotate an app's client secret (BEX-484). The endpoint path, the
     * `revoke_active_tokens` request key and the response shape are confirmed against
     * app-store-bo-be's `http_cli_rotate_app_secret.go`; what varies is which build an
     * environment runs (see the endpoint comment in `lib/constants.ts`).
     *
     * `revoke_active_tokens` is sent ONLY when it is true — no body at all otherwise. An
     * omitted key leaves the server on its own default, which is what "don't revoke" means
     * here; sending an explicit `false` would instead assert a contract the backend may not
     * have, on a request that must keep working if the key is unknown to it.
     */
    async rotateAppSecret(
      appId: string,
      options: RotateSecretOptions = {},
    ): Promise<RotatedSecret> {
      try {
        const raw = await client.post<RawRotateSecretPayload>(
          ENDPOINTS.APP_STORE_APP_SECRET_ROTATE(appId),
          options.revokeActiveTokens ? { revoke_active_tokens: true } : undefined,
        );
        const rotated = normalizeRotatedSecret(raw);
        if (!rotated) throw new CliError(messages.APP_SECRET_ROTATE_MALFORMED_RESPONSE);
        return rotated;
      } catch (err) {
        rethrowNotFound(err, appId);
      }
    },

    /**
     * Make a UI app available in a single Brevo account (BEX-290) by creating an
     * install on `POST /v3/app-store/apps/{id}/installs`.
     *
     * `deploy_client_id` is the numeric account ID — sent as a number, not the
     * string `parseAccountId` returns. `is_developer` is always true: every
     * install the CLI creates is a developer install by construction.
     *
     * 404 becomes a friendly CliError: on install there is only one thing to miss,
     * the app itself. Everything else (notably the "not yet uploaded" rejection)
     * propagates for the command to map.
     */
    async installApp(appId: string, accountId: string, name: string): Promise<void> {
      try {
        await client.post(
          ENDPOINTS.APP_STORE_APP_INSTALLS(appId),
          buildInstallPayload(accountId, name),
        );
      } catch (err) {
        rethrowNotFound(err, appId);
      }
    },

    /**
     * Withdraw a UI app's availability from a single account — deletes the
     * install created by {@link installApp}. Same resource, same body, DELETE.
     *
     * Deliberately no `rethrowNotFound` here, unlike every other verb. The developer
     * uninstall route (BEX-364) has no `installation_id` to delete by, so it resolves
     * the install from the same details the install was created with — and answers 404
     * for *both* "app doesn't exist" and "no such install", distinguishable only by the
     * error copy. Collapsing them into "App not found" would report a hard failure for
     * the ordinary already-uninstalled case, so the ApiError reaches the command intact
     * and `uninstall` maps any 404 to its informational not-installed path.
     */
    async uninstallApp(appId: string, accountId: string, name: string): Promise<void> {
      await client.delete(
        ENDPOINTS.APP_STORE_APP_INSTALLS(appId),
        buildInstallPayload(accountId, name),
      );
    },

    async withdrawApp(appId: string): Promise<void> {
      try {
        await client.post(ENDPOINTS.APP_STORE_APP_WITHDRAW(appId));
      } catch (err) {
        // 404 becomes a friendly CliError; everything else (including 422
        // "not submitted") propagates unchanged for the command to handle.
        rethrowNotFound(err, appId);
      }
    },
  };
}

export type AppService = ReturnType<typeof createAppService>;
