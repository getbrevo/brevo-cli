import { ApiError, ErrorCode } from '../lib/errors';
import { logHttp, logHttpResponse, logDebug } from '../lib/logger';
import { buildCliHeaders } from '../lib/telemetry';
import { messages } from '../lang/en';

interface RequestOptions {
  method: string;
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
  skipAuth?: boolean;
  authHeader?: Record<string, string>;
  sensitive?: boolean;
  /** Hand back a successful response's body as text, unparsed. See `getText`. */
  raw?: boolean;
}

/**
 * Per-call flags a caller can pass alongside a request.
 *
 * `sensitive` marks a call whose request or response body may carry credentials the
 * debug log cannot recognise by key name — a connector configuration is the case, where
 * the secret fields (`private_key`, `credentials_json`, …) are named by the connector,
 * not by us. `BREVO_DEBUG` then logs the method, path and status but withholds both
 * bodies, rather than relying on `logger.ts`'s fixed key list to catch them.
 */
export interface RequestFlags {
  sensitive?: boolean;
}

type AuthFailureHandler = () => Promise<void>;
type EnsureFreshHandler = () => Promise<void>;

export interface ApiClientDeps {
  baseUrl: string;
  getAuthHeader: () => Record<string, string> | undefined;
}

// What the debug log prints in place of a `sensitive` call's body.
const WITHHELD_BODY = '[body withheld: may carry credentials]';

const MAX_RETRIES = 3;
const DEFAULT_RETRY_AFTER_SECONDS = 5;
const MAX_RETRY_AFTER_SECONDS = 300;

// Methods the 502 retry below may replay. A 502 comes from a gateway, not the origin,
// so the origin may have processed the request before the response was lost — replaying
// a POST can redo the work rather than repeat the answer. Observed live on
// `POST /v3/app-store/apps`: the first create landed, its response surfaced as a 502,
// and the blind replay created the same app twice. GET/PUT/DELETE replays can only
// repeat a result; PATCH is excluded with POST because it is not idempotent in general.
// (The 401 and 429 retries are different: those statuses mean the origin refused the
// request without processing it, so replaying any method there is safe.)
const IDEMPOTENT_METHODS: ReadonlySet<string> = new Set(['GET', 'PUT', 'DELETE']);

const apiCodeMessages: Record<string, string> = {
  APP_LIMIT_REACHED: messages.APP_CREATE_LIMIT_REACHED,
  REGISTRY_ERROR: messages.ERR_REGISTRY,
  // app-store-bo-be's `gateUIApp` answers 403 `ui_app_not_enabled` when the calling
  // account lacks the public-apps flag and the request authors a `ui_app` block. It
  // guards both `app create` and `app upload`, so it is mapped here rather than in
  // either command — the code is stable, unlike the copy.
  ui_app_not_enabled: messages.ERR_UI_APP_NOT_ENABLED,
  // dp-functions' FeatureGateMiddleware answers 403 `feature_not_enabled` when
  // the account lacks the dp-functions entitlement. Guards every /v3/dp-functions
  // endpoint, so it is mapped centrally rather than per command.
  feature_not_enabled: messages.ERR_FEATURE_NOT_ENABLED,
};

function resolveErrorMessage(apiCode: string | undefined, fallback: string): string {
  if (apiCode && apiCode in apiCodeMessages) {
    return apiCodeMessages[apiCode]!;
  }
  return fallback;
}

// Server-provided `retry-after` is untrusted input. Cap it to avoid indefinite
// waits from a malicious or misconfigured server, and reject NaN/negatives
// which would otherwise turn into a 0ms tight retry loop.
export function parseRetryAfter(header: string | null): number {
  if (!header) return DEFAULT_RETRY_AFTER_SECONDS;
  const parsed = Number.parseInt(header, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_RETRY_AFTER_SECONDS;
  return Math.min(parsed, MAX_RETRY_AFTER_SECONDS);
}

// Sanitize untrusted server-provided error strings before they reach the terminal:
// strip ANSI escape sequences and non-printable control characters that could
// reposition the cursor, clear the screen, or inject fake prompts.
export function sanitizeErrorMessage(msg: string): string {
  return (
    msg
      // ANSI CSI/OSC escape sequences
      // eslint-disable-next-line no-control-regex
      .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, '')
      // C0 + DEL + C1 control chars, keeping \t \n \r.
      // Includes 0x80–0x9F so 8-bit CSI (0x9B) / OSC (0x9D) introducers
      // are stripped alongside their 7-bit ESC-prefixed equivalents.
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g, '')
  );
}

// Detect HTML bodies returned by auth gateways (Cloudflare Access, SSO proxies).
// Matches case-insensitively and runs regardless of response status, since
// gateways frequently return HTML on 401/403 as well as 2xx.
// Exported so the update notice can apply the same guard to /cli/info.
export function looksLikeHtml(s: string): boolean {
  const lower = s.toLowerCase();
  return lower.includes('<!doctype html') || lower.includes('<html');
}

function parseResponseData(text: string, status: number): Record<string, unknown> {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = text ? JSON.parse(text) : {};
    if (parsed !== null && typeof parsed === 'object') {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    if (looksLikeHtml(text)) {
      throw new ApiError(messages.ERR_AUTH_GATEWAY, status, ErrorCode.AUTH_GATEWAY);
    }
    data = { message: text };
  }

  if (typeof data.message === 'string' && looksLikeHtml(data.message)) {
    throw new ApiError(messages.ERR_AUTH_GATEWAY, status, ErrorCode.AUTH_GATEWAY);
  }
  return data;
}

function throwResponseError(data: Record<string, unknown>, status: number): never {
  const apiCode = typeof data.code === 'string' ? data.code : undefined;
  // Prefer the API's human-readable text: some endpoints return `message`,
  // others (e.g. app upload's `distribution_type cannot be changed via upload`)
  // return it under `error`. Surface whichever is present before falling back
  // to the generic status line.
  const apiText =
    (typeof data.message === 'string' && data.message) ||
    (typeof data.error === 'string' && data.error) ||
    '';
  const rawFallback = apiText || `Request failed with status ${status}`;
  const fallback = sanitizeErrorMessage(rawFallback);
  const message = resolveErrorMessage(apiCode, fallback);
  throw new ApiError(message, status, mapErrorCode(status, apiCode), apiCode, data);
}

function mapErrorCode(status: number, apiCode?: string): ErrorCode | undefined {
  if (apiCode === 'APP_LIMIT_REACHED') return ErrorCode.APP_LIMIT_REACHED;
  if (apiCode === 'REGISTRY_ERROR') return ErrorCode.REGISTRY_ERROR;

  switch (status) {
    case 401:
      return ErrorCode.AUTH_INVALID;
    case 403:
      return ErrorCode.ACCESS_DENIED;
    case 404:
      return ErrorCode.APP_NOT_FOUND;
    case 429:
      return ErrorCode.RATE_LIMITED;
    default:
      return undefined;
  }
}

export class ApiClient {
  private onAuthFailure?: AuthFailureHandler;
  private ensureFresh?: EnsureFreshHandler;

  constructor(private readonly deps: ApiClientDeps) {}

  setOnAuthFailure(handler: AuthFailureHandler): void {
    this.onAuthFailure = handler;
  }

  /**
   * Runs before every authenticated request, to renew an access token that is
   * expired or about to be.
   *
   * The same check also runs once as a `preAction` hook, and that one is not
   * redundant — it is what fails a dead session *before* an interactive command
   * starts asking questions. This one covers the other half: a token that was
   * comfortably fresh when the command started and expired somewhere in the
   * minutes of prompts before the first request went out. `brevo app create`
   * makes no API call at all until every prompt is answered, so that window is
   * as long as the user is slow.
   *
   * Cheap: it only reaches the network when the stored expiry is actually
   * within the skew, so the common case is a file read. Wired in `bin/index.ts`
   * over the same deps as the hook, so the two can't drift.
   */
  setEnsureFresh(handler: EnsureFreshHandler): void {
    this.ensureFresh = handler;
  }

  /** Run the ensureFresh handler if one is registered. Exposed for SSE streams
   *  that bypass `request()` but still need the same token-refresh guarantee. */
  async runEnsureFresh(): Promise<void> {
    if (this.ensureFresh) await this.ensureFresh();
  }

  get<T>(path: string, flags?: RequestFlags): Promise<T> {
    return this.request<T>({ method: 'GET', path, sensitive: flags?.sensitive });
  }

  /**
   * GET an endpoint that answers with a file rather than JSON (a CSV download), returning
   * the body untouched.
   *
   * `get` cannot serve it: `parseResponseData` reads any non-JSON body as an error-shaped
   * `{ message }`, so a successful CSV would come back as an object wrapping its text — and
   * a body that happens to parse as JSON would be reshaped too. Only a *successful*
   * response skips the parse; a failure is still read as JSON and raised as an `ApiError`,
   * exactly as every other call does.
   */
  getText(path: string, flags?: RequestFlags): Promise<string> {
    return this.request<string>({ method: 'GET', path, sensitive: flags?.sensitive, raw: true });
  }

  post<T>(path: string, body?: unknown, flags?: RequestFlags): Promise<T> {
    return this.request<T>({ method: 'POST', path, body, sensitive: flags?.sensitive });
  }

  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>({ method: 'PATCH', path, body });
  }

  put<T>(path: string, body?: unknown, flags?: RequestFlags): Promise<T> {
    return this.request<T>({ method: 'PUT', path, body, sensitive: flags?.sensitive });
  }

  // A body on DELETE is unusual but not disallowed, and the app-store installs
  // resource requires one (it identifies the install by account, not by path).
  delete<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>({ method: 'DELETE', path, body });
  }

  getWithKey<T>(path: string, apiKey: string): Promise<T> {
    return this.request<T>({
      method: 'GET',
      path,
      skipAuth: true,
      authHeader: { 'api-key': apiKey },
    });
  }

  getWithBearer<T>(path: string, accessToken: string, tokenType = 'Bearer'): Promise<T> {
    return this.request<T>({
      method: 'GET',
      path,
      skipAuth: true,
      authHeader: { Authorization: `${tokenType} ${accessToken}` },
    });
  }

  private buildHeaders(opts: RequestOptions): Record<string, string> {
    const explicitAuth: Record<string, string> | undefined = opts.authHeader;
    const authHeader = explicitAuth ?? (opts.skipAuth ? undefined : this.deps.getAuthHeader());

    return {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...buildCliHeaders(authHeader),
      ...opts.headers,
      ...authHeader,
    };
  }

  private async performFetch(
    url: string,
    opts: RequestOptions,
    headers: Record<string, string>,
  ): Promise<Response> {
    try {
      return await fetch(url, {
        method: opts.method,
        headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      const apiErr = new ApiError(messages.ERR_NETWORK, 0, ErrorCode.NETWORK_ERROR);
      (apiErr as Error).cause = err;
      throw apiErr;
    }
  }

  private async request<T>(opts: RequestOptions, isRetry = false, retryCount = 0): Promise<T> {
    // Before the headers are built, so the renewed token is the one that gets
    // sent. Skipped for requests that carry their own credential: `getWithKey`
    // and `getWithBearer` are login's own validation calls, and refreshing the
    // stored session underneath them would be answering a question they didn't
    // ask. Re-entered on the 401/429/502 retries below — harmless, since it is
    // a no-op unless the token is inside the skew, and after a long 429 backoff
    // it is the check that keeps the retry from going out stale.
    if (this.ensureFresh && !opts.skipAuth && !opts.authHeader) {
      await this.ensureFresh();
    }

    const url = `${this.deps.baseUrl}${opts.path}`;
    const headers = this.buildHeaders(opts);

    logHttp(opts.method, opts.path);
    // The request body, symmetric with the response log below and redacted by the
    // same rules. Logged before the fetch so the payload is visible even when the
    // request never comes back (timeout, network error). A bodyless method logs
    // nothing rather than a bare `undefined`.
    if (opts.body !== undefined) {
      logDebug(`request ${opts.method} ${opts.path}`, opts.sensitive ? WITHHELD_BODY : opts.body);
    }
    const response = await this.performFetch(url, opts, headers);
    logHttpResponse(response.status, opts.path);

    if (response.status === 401 && !isRetry && !opts.skipAuth) {
      if (this.onAuthFailure) {
        await this.onAuthFailure();
        return this.request<T>(opts, true, retryCount);
      }
      throw new ApiError(messages.AUTH_EXPIRED, 401, ErrorCode.AUTH_EXPIRED);
    }

    if (response.status === 429) {
      if (retryCount >= MAX_RETRIES) {
        throw new ApiError('Rate limited — max retries exceeded.', 429, ErrorCode.RATE_LIMITED);
      }
      const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
      process.stderr.write(`  ${messages.ERR_RATE_LIMITED(retryAfter)}\n`);
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      return this.request<T>(opts, isRetry, retryCount + 1);
    }

    if (response.status === 502 && retryCount < 1 && IDEMPOTENT_METHODS.has(opts.method)) {
      await new Promise((r) => setTimeout(r, 2000));
      return this.request<T>(opts, isRetry, retryCount + 1);
    }

    const text = await response.text();
    if (opts.raw && response.ok) {
      logDebug(`response ${opts.method} ${opts.path}`, opts.sensitive ? WITHHELD_BODY : text);
      return text as T;
    }
    const data = parseResponseData(text, response.status);

    logDebug(`response ${opts.method} ${opts.path}`, opts.sensitive ? WITHHELD_BODY : data);

    if (!response.ok) {
      throwResponseError(data, response.status);
    }

    return data as T;
  }
}
