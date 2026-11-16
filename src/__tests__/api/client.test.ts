import { ApiClient, parseRetryAfter, sanitizeErrorMessage } from '../../api/client';
import { AuthExpiredError, ErrorCode } from '../../lib/errors';
import { messages } from '../../lang/en';
import { CLI_VERSION } from '../../lib/cli-version';
import { USER_AGENT_HEADER } from '../../lib/constants';
import { getCliOs } from '../../lib/telemetry';

// Mock fetch globally
const mockFetch = jest.fn();
globalThis.fetch = mockFetch;

// Mock hidden-input to prevent interactive prompts
jest.mock('../../lib/hidden-input', () => ({
  readHiddenInput: jest.fn().mockResolvedValue('new-key'),
}));

function createTestClient(authHeader?: Record<string, string>) {
  const headers = authHeader ?? { 'api-key': 'test-api-key' };
  return new ApiClient({
    baseUrl: 'https://api.brevo.com',
    getAuthHeader: () => headers,
  });
}

function sentHeaders(): Record<string, string> {
  return (mockFetch.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
}

describe('api client', () => {
  let client: ApiClient;
  let stderrSpy: jest.SpyInstance;
  let stdoutSpy: jest.SpyInstance;

  beforeEach(() => {
    client = createTestClient();
    mockFetch.mockReset();
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    stderrSpy.mockRestore();
    stdoutSpy.mockRestore();
  });

  describe('client.get', () => {
    it('should make a GET request with api-key header', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ email: 'test@example.com' })),
      });

      const result = await client.get<{ email: string }>('/v3/account');
      expect(result.email).toBe('test@example.com');
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/v3/account'),
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({ 'api-key': 'test-api-key' }),
        }),
      );
    });

    it('should make a GET request with Authorization Bearer header when configured', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ email: 't@e.com' })),
      });
      const bearerClient = createTestClient({ Authorization: 'Bearer oauth-token' });
      await bearerClient.get('/v3/account');
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/v3/account'),
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer oauth-token' }),
        }),
      );
      expect(mockFetch.mock.calls[0][1].headers).not.toHaveProperty('api-key');
    });

    it('should throw ApiError on network failure', async () => {
      mockFetch.mockRejectedValue(new Error('network error'));

      await expect(client.get('/v3/account')).rejects.toThrow('Cannot reach Brevo API');
    });

    it('should throw ApiError on non-ok response', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ message: 'Not found' })),
      });

      await expect(client.get('/v3/apps/999')).rejects.toThrow('Not found');
    });

    it('should pass apiCode from response to ApiError', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Map(),
        text: () =>
          Promise.resolve(
            JSON.stringify({
              code: 'APP_LIMIT_REACHED',
              message: 'Maximum apps reached',
            }),
          ),
      });

      await expect(client.get('/v3/app-store/apps')).rejects.toMatchObject({
        apiCode: 'APP_LIMIT_REACHED',
        errorCode: ErrorCode.APP_LIMIT_REACHED,
      });
    });

    it('should use mapped message for known apiCode instead of raw API message', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Map(),
        text: () =>
          Promise.resolve(
            JSON.stringify({
              code: 'APP_LIMIT_REACHED',
              message: 'raw api message',
            }),
          ),
      });

      await expect(client.get('/v3/app-store/apps')).rejects.toThrow(
        messages.APP_CREATE_LIMIT_REACHED,
      );
    });

    // app-store-bo-be's `gateUIApp` answers 403 `ui_app_not_enabled` for an account
    // without the public-apps flag, on both `app create` and `app upload`. Its own
    // copy — `ui_app is not enabled for this account` — names a wire key, so it is
    // replaced here rather than in either command. Note the server sends the text
    // under `error`, not `message`.
    it('replaces the raw ui_app_not_enabled copy with actionable text', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Map(),
        text: () =>
          Promise.resolve(
            JSON.stringify({
              code: 'ui_app_not_enabled',
              error: 'ui_app is not enabled for this account',
            }),
          ),
      });

      const err: Error = await client
        .post('/v3/app-store/apps', {})
        .then(() => {
          throw new Error('expected the request to be refused');
        })
        .catch((e: Error) => e);

      expect(err.message).toBe(messages.ERR_UI_APP_NOT_ENABLED);
      expect(err.message).toMatch(/UI apps aren't enabled for this Brevo account yet/);
      // The wire key must not reach the user.
      expect(err.message).not.toMatch(/ui_app is not enabled/);
      // Scripts keep a stable identifier even though the prose changed.
      expect(err).toMatchObject({ apiCode: 'ui_app_not_enabled', statusCode: 403 });
    });

    it('should surface the `error` field when the API omits `message`', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 422,
        headers: new Map(),
        text: () =>
          Promise.resolve(
            JSON.stringify({
              error: 'distribution_type cannot be changed via upload',
              code: 'unprocessable_entity',
            }),
          ),
      });

      await expect(client.put('/v3/app-store/apps/1', {})).rejects.toMatchObject({
        message: 'distribution_type cannot be changed via upload',
        apiCode: 'unprocessable_entity',
      });
    });

    it('should prefer `message` over `error` when both are present', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Map(),
        text: () =>
          Promise.resolve(
            JSON.stringify({
              message: 'primary message',
              error: 'secondary error',
            }),
          ),
      });

      await expect(client.get('/v3/app-store/apps')).rejects.toThrow('primary message');
    });

    it('should fall back to API message for unknown apiCode', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Map(),
        text: () =>
          Promise.resolve(
            JSON.stringify({
              code: 'SOME_UNKNOWN_CODE',
              message: 'Something went wrong',
            }),
          ),
      });

      await expect(client.get('/v3/app-store/apps')).rejects.toThrow('Something went wrong');
    });
  });

  describe('client.post', () => {
    it('should make a POST request with body', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 201,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ app_id: 1 })),
      });

      const result = await client.post<{ app_id: number }>('/v3/app-store/apps', { name: 'test' });
      expect(result.app_id).toBe(1);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ name: 'test' }),
        }),
      );
    });
  });

  describe('client.patch', () => {
    it('should make a PATCH request', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ updated: true })),
      });

      await client.patch('/v3/app-store/apps/1', { redirect_uris: ['http://localhost:3000'] });
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ method: 'PATCH' }),
      );
    });
  });

  describe('client.put', () => {
    it('should make a PUT request', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({})),
      });

      await client.put('/v3/app-store/apps/1', { name: 'updated' });
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ method: 'PUT' }),
      );
    });
  });

  describe('client.delete', () => {
    it('should make a DELETE request', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 204,
        headers: new Map(),
        text: () => Promise.resolve(''),
      });

      await client.delete('/v3/app-store/apps/1');
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ method: 'DELETE' }),
      );
    });

    // The app-store installs resource identifies the install by a body field,
    // not a path segment, so DELETE has to be able to carry one.
    it('should send a body when one is passed', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 204,
        headers: new Map(),
        text: () => Promise.resolve(''),
      });

      await client.delete('/v3/app-store/apps/1/installs', { deploy_client_id: 99999 });
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          method: 'DELETE',
          body: JSON.stringify({ deploy_client_id: 99999 }),
        }),
      );
    });
  });

  describe('client.getWithKey', () => {
    it('should make GET request with provided key instead of stored key', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ email: 'other@example.com' })),
      });

      await client.getWithKey('/v3/account', 'custom-api-key');
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({ 'api-key': 'custom-api-key' }),
        }),
      );
    });
  });

  describe('bad gateway (502)', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    const mock502 = {
      ok: false,
      status: 502,
      headers: new Map(),
      text: () => Promise.resolve('Bad Gateway'),
    };
    const mock200 = {
      ok: true,
      status: 200,
      headers: new Map(),
      text: () => Promise.resolve(JSON.stringify({ ok: true })),
    };

    it('retries a GET once after a 502', async () => {
      jest.useFakeTimers({ advanceTimers: true });
      mockFetch.mockResolvedValueOnce(mock502).mockResolvedValueOnce(mock200);

      const promise = client.get('/v3/account');
      await jest.advanceTimersByTimeAsync(2000);
      expect(await promise).toEqual({ ok: true });
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    // A 502 comes from a gateway, so the origin may already have processed the
    // request — replaying a create can duplicate the resource (observed live on
    // POST /v3/app-store/apps). Non-idempotent methods surface the error instead.
    it('does not retry a POST on 502', async () => {
      mockFetch.mockResolvedValue(mock502);
      await expect(client.post('/v3/app-store/apps', { name: 'x' })).rejects.toMatchObject({
        statusCode: 502,
      });
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('does not retry a PATCH on 502', async () => {
      mockFetch.mockResolvedValue(mock502);
      await expect(client.patch('/v3/thing', {})).rejects.toMatchObject({ statusCode: 502 });
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('retries a DELETE once after a 502', async () => {
      jest.useFakeTimers({ advanceTimers: true });
      mockFetch.mockResolvedValueOnce(mock502).mockResolvedValueOnce(mock200);

      const promise = client.delete('/v3/thing');
      await jest.advanceTimersByTimeAsync(2000);
      expect(await promise).toEqual({ ok: true });
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe('rate limiting (429)', () => {
    // Restore real timers in afterEach so a failed assertion inside a test
    // can't leak fake-timer state into unrelated tests below.
    afterEach(() => {
      jest.useRealTimers();
    });

    it('should retry after rate limit and write to stderr', async () => {
      jest.useFakeTimers({ advanceTimers: true });

      const headersMap = new Map([['retry-after', '1']]);
      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: { get: (key: string) => headersMap.get(key) || null },
          text: () => Promise.resolve('{}'),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Map(),
          text: () => Promise.resolve(JSON.stringify({ ok: true })),
        });

      const promise = client.get('/v3/account');
      await jest.advanceTimersByTimeAsync(2000);
      const result = await promise;

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ ok: true });
      expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('Rate limited'));
    });

    it('should throw after max retries on persistent 429', async () => {
      jest.useFakeTimers({ advanceTimers: true });
      const headersMap = new Map([['retry-after', '1']]);
      const mock429 = {
        ok: false,
        status: 429,
        headers: { get: (key: string) => headersMap.get(key) || null },
        text: () => Promise.resolve('{}'),
      };

      mockFetch
        .mockResolvedValueOnce(mock429)
        .mockResolvedValueOnce(mock429)
        .mockResolvedValueOnce(mock429)
        .mockResolvedValueOnce(mock429);

      const rejection = expect(client.get('/v3/account')).rejects.toThrow(
        'Rate limited — max retries exceeded.',
      );
      await jest.advanceTimersByTimeAsync(5000);
      await rejection;
      expect(mockFetch).toHaveBeenCalledTimes(4); // 1 initial + 3 retries
    });

    it('should cap retry-after at 300 seconds', async () => {
      jest.useFakeTimers({ advanceTimers: true });
      const headersMap = new Map([['retry-after', '999999']]);
      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: { get: (key: string) => headersMap.get(key) || null },
          text: () => Promise.resolve('{}'),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Map(),
          text: () => Promise.resolve(JSON.stringify({ ok: true })),
        });

      const promise = client.get('/v3/account');
      await jest.advanceTimersByTimeAsync(301_000);
      await expect(promise).resolves.toEqual({ ok: true });
      expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('300'));
    });
  });

  describe('parseRetryAfter helper', () => {
    it('defaults to 5 when header is missing', () => {
      expect(parseRetryAfter(null)).toBe(5);
      expect(parseRetryAfter('')).toBe(5);
    });

    it('defaults to 5 for NaN / non-numeric input', () => {
      expect(parseRetryAfter('abc')).toBe(5);
      expect(parseRetryAfter('NaN')).toBe(5);
    });

    it('defaults to 5 for zero or negative values', () => {
      expect(parseRetryAfter('0')).toBe(5);
      expect(parseRetryAfter('-10')).toBe(5);
    });

    it('caps at 300 seconds', () => {
      expect(parseRetryAfter('999999')).toBe(300);
      expect(parseRetryAfter('301')).toBe(300);
    });

    it('passes through valid values within range', () => {
      expect(parseRetryAfter('1')).toBe(1);
      expect(parseRetryAfter('60')).toBe(60);
      expect(parseRetryAfter('300')).toBe(300);
    });
  });

  describe('sanitizeErrorMessage helper', () => {
    it('strips ANSI color codes', () => {
      expect(sanitizeErrorMessage('\x1B[31mbad\x1B[0m')).toBe('bad');
    });

    it('strips ANSI cursor-move sequences', () => {
      expect(sanitizeErrorMessage('before\x1B[2Jafter')).toBe('beforeafter');
    });

    it('strips OSC sequences (terminal title injection)', () => {
      expect(sanitizeErrorMessage('\x1B]0;evil\x07hello')).toBe('hello');
    });

    it(String.raw`strips control characters but keeps \t \n \r`, () => {
      expect(sanitizeErrorMessage('a\x00b\x08c')).toBe('abc');
      expect(sanitizeErrorMessage('line1\nline2\tcol\rend')).toBe('line1\nline2\tcol\rend');
    });

    it('strips DEL and C1 control chars (incl. 8-bit CSI/OSC introducers)', () => {
      expect(sanitizeErrorMessage('a\x7Fb')).toBe('ab'); // DEL
      expect(sanitizeErrorMessage('a\x9Bb')).toBe('ab'); // 8-bit CSI
      expect(sanitizeErrorMessage('a\x9Db')).toBe('ab'); // 8-bit OSC
      expect(sanitizeErrorMessage('a\x80\x9Fb')).toBe('ab'); // C1 range bounds
    });

    it('leaves plain text untouched', () => {
      expect(sanitizeErrorMessage('just a normal error')).toBe('just a normal error');
    });
  });

  describe('error message sanitization (integration)', () => {
    it('strips ANSI sequences from API error fallback before throwing', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 500,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ message: '\x1B[31mboom\x1B[0m' })),
      });

      await expect(client.get('/v3/account')).rejects.toThrow('boom');
      await expect(client.get('/v3/account')).rejects.not.toThrow(
        new RegExp(String.fromCodePoint(0x1b)),
      );
    });
  });

  describe('CLI identification headers', () => {
    const okResponse = {
      ok: true,
      status: 200,
      headers: new Map(),
      text: () => Promise.resolve('{}'),
    };

    it('sends a User-Agent with version, os, and auth method on every request', async () => {
      mockFetch.mockResolvedValue(okResponse);

      await client.get('/v3/account');

      expect(sentHeaders()[USER_AGENT_HEADER]).toBe(
        `brevo-cli/${CLI_VERSION} (${getCliOs()}; auth=api_key)`,
      );
    });

    it('sends no X-Brevo-CLI-* headers', async () => {
      mockFetch.mockResolvedValue(okResponse);

      await client.get('/v3/account');

      const extras = Object.keys(sentHeaders()).filter((h) => h.startsWith('X-Brevo-CLI-'));
      expect(extras).toEqual([]);
    });

    it('reports auth=oauth from an Authorization header', async () => {
      mockFetch.mockResolvedValue(okResponse);
      const bearerClient = createTestClient({ Authorization: 'Bearer oauth-token' });

      await bearerClient.get('/v3/account');

      expect(sentHeaders()[USER_AGENT_HEADER]).toContain('auth=oauth');
    });

    it('reports auth=api_key for getWithKey login validation', async () => {
      mockFetch.mockResolvedValue(okResponse);

      await client.getWithKey('/v3/account', 'custom-api-key');

      expect(sentHeaders()[USER_AGENT_HEADER]).toContain('auth=api_key');
    });

    it('reports auth=oauth for getWithBearer login validation', async () => {
      mockFetch.mockResolvedValue(okResponse);

      await client.getWithBearer('/v3/account', 'access-token');

      expect(sentHeaders()[USER_AGENT_HEADER]).toContain('auth=oauth');
    });

    it('omits the auth marker on unauthenticated requests', async () => {
      mockFetch.mockResolvedValue(okResponse);
      const anonClient = new ApiClient({
        baseUrl: 'https://api.brevo.com',
        getAuthHeader: () => undefined,
      });

      await anonClient.get('/v3/account');

      expect(sentHeaders()[USER_AGENT_HEADER]).toBe(`brevo-cli/${CLI_VERSION} (${getCliOs()})`);
    });
  });

  describe('setOnAuthFailure', () => {
    it('should call the auth failure handler on 401 and retry', async () => {
      const authHandler = jest.fn().mockResolvedValue(undefined);
      client.setOnAuthFailure(authHandler);

      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 401,
          headers: new Map(),
          text: () => Promise.resolve(JSON.stringify({ message: 'Unauthorized' })),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Map(),
          text: () => Promise.resolve(JSON.stringify({ email: 'test@example.com' })),
        });

      const result = await client.get<{ email: string }>('/v3/account');

      expect(authHandler).toHaveBeenCalledTimes(1);
      expect(result.email).toBe('test@example.com');
    });
  });

  // Covers a token that expires between the command starting and the request
  // going out — the gap that is the whole of `app create`'s prompt sequence.
  describe('setEnsureFresh', () => {
    const okResponse = {
      ok: true,
      status: 200,
      headers: new Map(),
      text: () => Promise.resolve(JSON.stringify({ email: 'test@example.com' })),
    };

    it('should run before an authenticated request, and before the headers are built', async () => {
      const order: string[] = [];
      const getAuthHeader = jest.fn(() => {
        order.push('headers');
        return { Authorization: 'Bearer token-test' };
      });
      const freshClient = new ApiClient({ baseUrl: 'https://api.brevo.com', getAuthHeader });
      freshClient.setEnsureFresh(async () => {
        order.push('ensureFresh');
      });
      mockFetch.mockResolvedValue(okResponse);

      await freshClient.get('/v3/account');

      expect(order).toEqual(['ensureFresh', 'headers']);
    });

    it('should skip requests that carry their own credential', async () => {
      const ensureFresh = jest.fn().mockResolvedValue(undefined);
      client.setEnsureFresh(ensureFresh);
      mockFetch.mockResolvedValue(okResponse);

      await client.getWithKey('/v3/account', 'xkeysib-test-key');
      await client.getWithBearer('/v3/account', 'access-token-test');

      expect(ensureFresh).not.toHaveBeenCalled();
    });

    it('should propagate a refused session instead of sending the request', async () => {
      client.setEnsureFresh(jest.fn().mockRejectedValue(new AuthExpiredError()));
      mockFetch.mockResolvedValue(okResponse);

      await expect(client.get('/v3/account')).rejects.toBeInstanceOf(AuthExpiredError);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should re-check before a retried request', async () => {
      const ensureFresh = jest.fn().mockResolvedValue(undefined);
      client.setEnsureFresh(ensureFresh);
      client.setOnAuthFailure(jest.fn().mockResolvedValue(undefined));

      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 401,
          headers: new Map(),
          text: () => Promise.resolve(JSON.stringify({ message: 'Unauthorized' })),
        })
        .mockResolvedValueOnce(okResponse);

      await client.get('/v3/account');

      expect(ensureFresh).toHaveBeenCalledTimes(2);
    });
  });

  describe('the body of a failed call', () => {
    // Some endpoints put the actionable part in the body, not the message: a validation
    // failure lists its reasons under `details.errors`.
    it('is kept on the ApiError, parsed, next to the message', async () => {
      const body = {
        error: 'validation_error',
        message: 'source spec validation error',
        details: { errors: [{ reason: 'source-spec-mapping-not-set' }] },
      };
      mockFetch.mockResolvedValue({
        ok: false,
        status: 422,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify(body)),
      });

      await expect(client.post('/v3/example', {})).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringContaining('source spec validation error'),
        body,
      });
    });
  });

  describe('client.getText', () => {
    const CSV = 'timestamp,level,message\n2026-11-01T10:00:00Z,error,"bad, value"\n';

    it('returns a successful body untouched, where get would wrap it as an object', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(CSV),
      });

      const result = await client.getText('/v3/example/traces');

      expect(result).toBe(CSV);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/v3/example/traces'),
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('does not reshape a body that happens to parse as JSON', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve('12345'),
      });

      expect(await client.getText('/v3/example/traces')).toBe('12345');
    });

    it('still raises an ApiError, read as JSON, when the call fails', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ message: 'sync not found' })),
      });

      await expect(client.getText('/v3/example/traces')).rejects.toMatchObject({
        statusCode: 404,
        message: expect.stringContaining('sync not found'),
      });
    });

    it('withholds the body of a sensitive call from the debug log', async () => {
      process.env.BREVO_DEBUG = '1';
      try {
        mockFetch.mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Map(),
          text: () => Promise.resolve(CSV),
        });

        await client.getText('/v3/example/traces', { sensitive: true });

        const logged = stderrSpy.mock.calls.map((c) => String(c[0])).join('\n');
        expect(logged).toContain('GET /v3/example/traces');
        expect(logged).toContain('[body withheld');
        expect(logged).not.toContain('bad, value');
      } finally {
        delete process.env.BREVO_DEBUG;
      }
    });
  });

  // The request body is logged before the fetch, so a payload the server rejects
  // (or never answers) is visible next to the response line under --debug.
  describe('debug request/response logging', () => {
    const okResponse = {
      ok: true,
      status: 200,
      headers: new Map(),
      text: () => Promise.resolve(JSON.stringify({})),
    };

    beforeEach(() => {
      process.env.BREVO_DEBUG = '1';
    });

    afterEach(() => {
      delete process.env.BREVO_DEBUG;
    });

    function debugLines(): string[] {
      return stderrSpy.mock.calls.map((c) => String(c[0]));
    }

    it('logs the request body with the method and path', async () => {
      mockFetch.mockResolvedValue(okResponse);

      await client.post('/v3/app-store/apps', { name: 'testlink', distribution_type: 'private' });

      const line = debugLines().find((l) => l.includes('[debug] request'));
      expect(line).toContain('POST /v3/app-store/apps');
      expect(line).toContain('"name":"testlink"');
      expect(line).toContain('"distribution_type":"private"');
    });

    it('redacts sensitive keys in the request body', async () => {
      mockFetch.mockResolvedValue(okResponse);

      await client.post('/v3/app-store/apps', { name: 'x', client_secret: 'shhh' });

      const line = debugLines().find((l) => l.includes('[debug] request'));
      expect(line).toContain('[REDACTED]');
      expect(line).not.toContain('shhh');
    });

    it('logs nothing for a bodyless request', async () => {
      mockFetch.mockResolvedValue(okResponse);

      await client.get('/v3/account');

      expect(debugLines().some((l) => l.includes('[debug] request'))).toBe(false);
    });

    it('logs the body even when the request never comes back', async () => {
      mockFetch.mockRejectedValue(new Error('socket hang up'));

      await expect(client.post('/v3/app-store/apps', { name: 'testlink' })).rejects.toThrow();

      const line = debugLines().find((l) => l.includes('[debug] request'));
      expect(line).toContain('"name":"testlink"');
    });

    // Request and response carry the same `<method> <path>` so the two halves of
    // one call can be paired by eye (or by grep) in a busy debug log.
    it('labels the response with the same method and path as the request', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ id: 'app-1' })),
      });

      await client.post('/v3/app-store/apps', { name: 'testlink' });

      const request = debugLines().find((l) => l.includes('[debug] request'));
      const response = debugLines().find((l) => l.includes('[debug] response'));
      expect(request).toContain('POST /v3/app-store/apps');
      expect(response).toContain('POST /v3/app-store/apps');
      expect(response).toContain('"id":"app-1"');
    });

    // A connector names its own secret fields (`private_key`, `credentials_json`, …), so
    // the fixed key list in logger.ts cannot be trusted to catch them. A `sensitive` call
    // withholds the bodies entirely instead.
    it('withholds both bodies of a sensitive call, whatever the key names', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ configuration: { private_key: 'echoed-1' } })),
      });

      await client.post(
        '/v3/example',
        { private_key: 'typed-1', host: 'db.example.com' },
        {
          sensitive: true,
        },
      );

      const lines = debugLines().filter((l) => l.includes('[debug]'));
      expect(lines).toHaveLength(2);
      expect(lines.join('\n')).toContain('POST /v3/example');
      expect(lines.join('\n')).toContain('[body withheld');
      expect(lines.join('\n')).not.toContain('typed-1');
      expect(lines.join('\n')).not.toContain('echoed-1');
      expect(lines.join('\n')).not.toContain('db.example.com');
    });

    it('still logs the bodies of a call that is not marked sensitive', async () => {
      mockFetch.mockResolvedValue(okResponse);

      await client.put('/v3/example', { host: 'db.example.com' });

      const line = debugLines().find((l) => l.includes('[debug] request'));
      expect(line).toContain('db.example.com');
    });

    it('redacts sensitive keys in the response body', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map(),
        text: () => Promise.resolve(JSON.stringify({ client_id: 'abc', client_secret: 'shhh' })),
      });

      await client.get('/v3/app-store/apps/app-1/credentials');

      const line = debugLines().find((l) => l.includes('[debug] response'));
      expect(line).toContain('"client_id":"abc"');
      expect(line).toContain('[REDACTED]');
      expect(line).not.toContain('shhh');
    });
  });
});
