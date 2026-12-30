import { secretRotateCommand } from '../../../commands/app/secret-rotate';
import { messages } from '../../../lang/en';
import { ApiError } from '../../../lib/errors';

jest.mock('inquirer', () => ({
  prompt: jest.fn(),
  registerPrompt: jest.fn(),
  Separator: class {
    type = 'separator';
    line: string;
    constructor(line: string) {
      this.line = line;
    }
  },
}));

jest.mock('../../../lib/config', () => ({
  saveAppCredentials: jest.fn(),
}));

jest.mock('../../../container', () => ({
  appService: {
    fetchAppsList: jest.fn(),
    fetchApp: jest.fn(),
    rotateAppSecret: jest.fn(),
  },
  ...require('./m2m-command-mocks').baseContainerServices(),
}));

jest.mock('../../../lib/ui', () => require('./m2m-command-mocks').uiWithSpinnerSpy());

import inquirer from 'inquirer';
import { appService } from '../../../container';
import { createSpinner } from '../../../lib/ui';
import { saveAppCredentials } from '../../../lib/config';

const mockPrompt = inquirer.prompt as unknown as jest.Mock;
const mockCreateSpinner = createSpinner as jest.Mock;
const mockFetchApp = appService.fetchApp as jest.Mock;
const mockRotateAppSecret = appService.rotateAppSecret as jest.Mock;
const mockFetchAppsList = appService.fetchAppsList as jest.Mock;
const mockSaveAppCredentials = saveAppCredentials as jest.Mock;

const M2M_APP = {
  app_id: 'app-1',
  name: 'My M2M App',
  client_id: 'client-1',
  redirect_uris: null,
  scopes: ['contacts:read', 'crm:read'],
};

// A consent-based OAuth app with redirect URIs. Rotatable since the eligibility widening:
// `distribution_type` is absent here on purpose, which reads as private (the create-time
// default) rather than as "unknown, refuse".
const OAUTH_APP = {
  app_id: 'app-2',
  name: 'My OAuth App',
  client_id: 'client-2',
  redirect_uris: ['https://example.com/callback'],
  scopes: ['contacts:read'],
};

const PRIVATE_OAUTH_APP = { ...OAUTH_APP, app_id: 'app-3', distribution_type: 'private' };

// The one OAuth shape still refused: its secret is in use by every account that installed it.
const PUBLIC_OAUTH_APP = { ...OAUTH_APP, app_id: 'app-4', distribution_type: 'public' };

const ROTATED = {
  clientId: 'client-1',
  clientSecret: 'new-secret-abc',
};

describe('app/secret-rotate', () => {
  let stdoutSpy: jest.SpyInstance;
  const originalIsTTY = process.stdin.isTTY;

  function withTTY(value: boolean): void {
    Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
  }

  beforeEach(() => {
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    jest.clearAllMocks();
    mockFetchApp.mockResolvedValue(M2M_APP);
    mockRotateAppSecret.mockResolvedValue(ROTATED);
    // Fallback answer for any prompt a test doesn't stub explicitly — notably the revoke
    // question, which every interactive path now reaches. `{}` reads as "no".
    mockPrompt.mockResolvedValue({});
    // Jest runs without a TTY; the confirm-prompt paths need one, and the non-TTY
    // refusal is asserted explicitly with withTTY(false).
    withTTY(true);
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
    Object.defineProperty(process.stdin, 'isTTY', { value: originalIsTTY, configurable: true });
  });

  it('rotates the secret for the app given via --app-id, human output, after confirming', async () => {
    mockPrompt.mockResolvedValueOnce({ confirmed: true });

    await secretRotateCommand({ appId: 'app-1' });

    expect(mockRotateAppSecret).toHaveBeenCalledWith('app-1', { revokeActiveTokens: false });
    const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(output).toContain('new-secret-abc');
  });

  it('prints the new secret in full — no reveal-gate', async () => {
    mockPrompt.mockResolvedValueOnce({ confirmed: true });

    await secretRotateCommand({ appId: 'app-1' });

    const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(output).not.toContain('[hidden');
    expect(output).toContain(messages.APP_SECRET_ROTATE_STORE_HINT);
  });

  it('updates the local credentials cache with the new secret', async () => {
    mockPrompt.mockResolvedValueOnce({ confirmed: true });

    await secretRotateCommand({ appId: 'app-1' });

    expect(mockSaveAppCredentials).toHaveBeenCalledWith('app-1', {
      clientId: 'client-1',
      clientSecret: 'new-secret-abc',
    });
  });

  it("falls back to the fetched app's client_id when the rotate response omits one — never the app UUID", async () => {
    mockRotateAppSecret.mockResolvedValue({ clientSecret: 'new-secret-abc' });

    await secretRotateCommand({ appId: 'app-1', yes: true, json: true });

    expect(mockSaveAppCredentials).toHaveBeenCalledWith('app-1', {
      clientId: 'client-1', // M2M_APP.client_id, not 'app-1'
      clientSecret: 'new-secret-abc',
    });
    const parsed = JSON.parse(String(stdoutSpy.mock.calls[0][0]));
    expect(parsed.clientId).toBe('client-1');
  });

  it('--yes skips the confirmation prompt', async () => {
    await secretRotateCommand({ appId: 'app-1', yes: true });

    expect(mockPrompt).not.toHaveBeenCalled();
    expect(mockRotateAppSecret).toHaveBeenCalledWith('app-1', { revokeActiveTokens: false });
  });

  // Off a TTY the confirm prompt cannot be asked — inquirer used to die with a raw
  // ERR_USE_AFTER_CLOSE readline stack. A piped run without --yes is refused with the
  // same explicit-consent error as --json, before anything rotates.
  it('a non-TTY run without --yes is refused instead of reaching the prompt', async () => {
    withTTY(false);

    await expect(secretRotateCommand({ appId: 'app-1' })).rejects.toThrow(/--yes/);

    expect(mockPrompt).not.toHaveBeenCalled();
    expect(mockRotateAppSecret).not.toHaveBeenCalled();
  });

  it('a non-TTY run with --yes rotates without prompting', async () => {
    withTTY(false);

    await secretRotateCommand({ appId: 'app-1', yes: true });

    expect(mockPrompt).not.toHaveBeenCalled();
    expect(mockRotateAppSecret).toHaveBeenCalledWith('app-1', { revokeActiveTokens: false });
  });

  // --json suppresses the confirmation prompt, so it must not double as consent for a
  // destructive change — the old secret stops working on rotation. Scripts say --yes.
  it('--json without --yes is refused before anything rotates — including the app read', async () => {
    await expect(secretRotateCommand({ appId: 'app-1', json: true })).rejects.toThrow(/--yes/);

    expect(mockPrompt).not.toHaveBeenCalled();
    expect(mockRotateAppSecret).not.toHaveBeenCalled();
    // The gate uses only entry-time values, so it fires before the GET — a deterministic
    // local refusal must not cost an authenticated round trip (CI retry loops).
    expect(mockFetchApp).not.toHaveBeenCalled();
  });

  it('--json with --yes rotates without prompting and emits one JSON document', async () => {
    await secretRotateCommand({ appId: 'app-1', yes: true, json: true });

    expect(mockPrompt).not.toHaveBeenCalled();
    expect(mockRotateAppSecret).toHaveBeenCalledWith('app-1', { revokeActiveTokens: false });
    expect(stdoutSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(stdoutSpy.mock.calls[0][0]));
    expect(parsed.clientSecret).toBe('new-secret-abc');
    expect(parsed.appId).toBe('app-1');
    expect(parsed.graceUntil).toBeNull();
  });

  it('cancels without calling the API when the user declines', async () => {
    mockPrompt.mockResolvedValueOnce({ confirmed: false });

    await secretRotateCommand({ appId: 'app-1' });

    expect(mockRotateAppSecret).not.toHaveBeenCalled();
    const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(output).toContain('Cancelled');
  });

  it('surfaces a grace window when the backend returns one', async () => {
    mockRotateAppSecret.mockResolvedValue({ ...ROTATED, graceUntil: '2026-09-22T00:00:00Z' });

    await secretRotateCommand({ appId: 'app-1', yes: true });

    const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(output).toContain('2026-09-22T00:00:00Z');
  });

  it('refuses the app picker under --json', async () => {
    withTTY(true);

    await expect(secretRotateCommand({ json: true })).rejects.toThrow(/--app-id/);

    expect(mockFetchAppsList).not.toHaveBeenCalled();
  });

  it('prompts the app picker, offering M2M and private OAuth apps but not public ones', async () => {
    withTTY(true);
    mockFetchAppsList.mockResolvedValue([PUBLIC_OAUTH_APP, PRIVATE_OAUTH_APP, M2M_APP]);
    mockPrompt
      .mockResolvedValueOnce({ selectedApp: 'app-1' }) // app picker
      .mockResolvedValueOnce({ confirmed: true }) // rotate confirm
      .mockResolvedValueOnce({ revoke: false }); // revoke question

    await secretRotateCommand({});

    expect(mockFetchAppsList).toHaveBeenCalled();
    // The picker is built from the filtered list, so its choices are the assertion that
    // the filter widened: both eligible apps offered, the public one dropped.
    const pickerChoices = mockPrompt.mock.calls[0][0][0].choices as { value: string }[];
    expect(pickerChoices.map((c) => c.value)).toEqual(expect.arrayContaining(['app-1', 'app-3']));
    expect(pickerChoices.map((c) => c.value)).not.toContain('app-4');
    expect(mockRotateAppSecret).toHaveBeenCalledWith('app-1', { revokeActiveTokens: false });
  });

  // The eligibility widening (M2M + private OAuth). `distribution_type` absent reads as
  // private: a server build that omits the field must not make every app unrotatable.
  it.each([
    ['a private OAuth app', PRIVATE_OAUTH_APP, 'app-3'],
    ['an OAuth app with no distribution_type', OAUTH_APP, 'app-2'],
  ])('rotates the secret for %s', async (_label, app, appId) => {
    mockFetchApp.mockResolvedValue(app);

    await secretRotateCommand({ appId, yes: true });

    expect(mockRotateAppSecret).toHaveBeenCalledWith(appId, { revokeActiveTokens: false });
  });

  it('refuses a public OAuth app before rotating', async () => {
    mockFetchApp.mockResolvedValue(PUBLIC_OAUTH_APP);

    await expect(secretRotateCommand({ appId: 'app-4' })).rejects.toThrow(
      messages.APP_SECRET_ROTATE_NOT_ELIGIBLE('app-4'),
    );

    expect(mockRotateAppSecret).not.toHaveBeenCalled();
  });

  it('refuses a UI app before rotating', async () => {
    mockFetchApp.mockResolvedValue({
      ...M2M_APP,
      app_id: 'app-5',
      ui_app: { extension_type: 'actionLink' },
    });

    await expect(secretRotateCommand({ appId: 'app-5' })).rejects.toThrow(
      messages.APP_SECRET_ROTATE_NOT_ELIGIBLE('app-5'),
    );

    expect(mockRotateAppSecret).not.toHaveBeenCalled();
  });

  // Finding from PR #125 review: the load spinner was only stopped on the success path,
  // so a failed fetch left "Loading app..." redrawing over the error on a TTY.
  it('stops every spinner it started when the app read fails', async () => {
    mockFetchApp.mockRejectedValue(new Error('network down'));

    await expect(secretRotateCommand({ appId: 'app-1', yes: true })).rejects.toThrow(
      'network down',
    );

    const spinners = mockCreateSpinner.mock.results.map((r) => r.value);
    expect(spinners.length).toBeGreaterThan(0);
    for (const spinner of spinners) expect(spinner.stop).toHaveBeenCalled();
  });

  it('propagates a not-found error from the app read', async () => {
    mockFetchApp.mockRejectedValue(new Error('App app-1 not found.'));

    await expect(secretRotateCommand({ appId: 'app-1' })).rejects.toThrow('App app-1 not found.');

    expect(mockRotateAppSecret).not.toHaveBeenCalled();
  });

  it('maps a plain 401 to an unauthorized error', async () => {
    mockRotateAppSecret.mockRejectedValue(new ApiError('unauthorized', 401));

    await expect(secretRotateCommand({ appId: 'app-1', yes: true })).rejects.toThrow(
      messages.APP_SECRET_ROTATE_UNAUTHORIZED('app-1'),
    );
  });

  it('propagates an unmatched ApiError unchanged', async () => {
    mockRotateAppSecret.mockRejectedValue(new ApiError('server exploded', 500));

    await expect(secretRotateCommand({ appId: 'app-1', yes: true })).rejects.toThrow(
      'server exploded',
    );
  });
  // --- Access-token revocation -------------------------------------------------------

  it('asks the revoke question after the rotate confirmation and honours a yes', async () => {
    mockPrompt.mockResolvedValueOnce({ confirmed: true }).mockResolvedValueOnce({ revoke: true });

    await secretRotateCommand({ appId: 'app-1' });

    expect(mockPrompt).toHaveBeenCalledTimes(2);
    expect(mockPrompt.mock.calls[1][0][0].message).toBe(messages.APP_SECRET_ROTATE_REVOKE_CONFIRM);
    expect(mockPrompt.mock.calls[1][0][0].default).toBe(false);
    expect(mockRotateAppSecret).toHaveBeenCalledWith('app-1', { revokeActiveTokens: true });
  });

  it('honours a no to the revoke question', async () => {
    mockPrompt.mockResolvedValueOnce({ confirmed: true }).mockResolvedValueOnce({ revoke: false });

    await secretRotateCommand({ appId: 'app-1' });

    expect(mockRotateAppSecret).toHaveBeenCalledWith('app-1', { revokeActiveTokens: false });
  });

  // Declining the rotation ends the command — a second question about an action that is
  // no longer happening would be nonsense, and answering it could not change anything.
  it('never asks about revocation when the rotation itself is declined', async () => {
    mockPrompt.mockReset();
    mockPrompt.mockResolvedValueOnce({ confirmed: false });

    await secretRotateCommand({ appId: 'app-1' });

    expect(mockPrompt).toHaveBeenCalledTimes(1);
    expect(mockRotateAppSecret).not.toHaveBeenCalled();
  });

  it('--revoke-active-tokens answers the question ahead of time, so it is not asked', async () => {
    mockPrompt.mockReset();
    mockPrompt.mockResolvedValueOnce({ confirmed: true });

    await secretRotateCommand({ appId: 'app-1', revokeActiveTokens: true });

    expect(mockPrompt).toHaveBeenCalledTimes(1); // the rotate confirm only
    expect(mockRotateAppSecret).toHaveBeenCalledWith('app-1', { revokeActiveTokens: true });
  });

  // --yes consents to the command as invoked, not to an extra destructive action nobody
  // asked for: a non-interactive run revokes only when the flag says so.
  it('--yes alone does not revoke', async () => {
    await secretRotateCommand({ appId: 'app-1', yes: true });

    expect(mockPrompt).not.toHaveBeenCalled();
    expect(mockRotateAppSecret).toHaveBeenCalledWith('app-1', { revokeActiveTokens: false });
  });

  it('--yes --revoke-active-tokens revokes without prompting', async () => {
    await secretRotateCommand({ appId: 'app-1', yes: true, revokeActiveTokens: true });

    expect(mockPrompt).not.toHaveBeenCalled();
    expect(mockRotateAppSecret).toHaveBeenCalledWith('app-1', { revokeActiveTokens: true });
  });

  it('reports how many tokens were revoked when the server returns a count', async () => {
    mockRotateAppSecret.mockResolvedValue({ ...ROTATED, revokedActiveTokens: 3 });

    await secretRotateCommand({ appId: 'app-1', yes: true, revokeActiveTokens: true });

    const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(output).toContain(messages.APP_SECRET_ROTATE_REVOKED_LINE(3));
  });

  // Zero is a real answer — the revocation ran and found nothing linked — and must not be
  // swallowed as "the server said nothing", which prints differently.
  it('reports a zero count rather than staying silent', async () => {
    mockRotateAppSecret.mockResolvedValue({ ...ROTATED, revokedActiveTokens: 0 });

    await secretRotateCommand({ appId: 'app-1', yes: true, revokeActiveTokens: true });

    const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(output).toContain(messages.APP_SECRET_ROTATE_REVOKED_LINE(0));
  });

  // A backend that predates the flag ignores it, rotates, and answers 200 with no count.
  // Staying silent there would read as "revoked" to someone rotating after a leak.
  it('warns when revocation was requested but the server reported no count', async () => {
    await secretRotateCommand({ appId: 'app-1', yes: true, revokeActiveTokens: true });

    const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(output).not.toContain('Revoked');
    expect(output).toContain(messages.APP_SECRET_ROTATE_REVOKE_UNCONFIRMED);
  });

  it('does not warn when revocation was never requested', async () => {
    await secretRotateCommand({ appId: 'app-1', yes: true });

    const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(output).not.toContain(messages.APP_SECRET_ROTATE_REVOKE_UNCONFIRMED);
  });

  // The count is of stored token records; access tokens already issued outlive it. The
  // note must ride along with every count so the number is never read as a cut-off.
  it('pairs the revoked count with the still-valid-access-tokens note', async () => {
    mockRotateAppSecret.mockResolvedValue({ ...ROTATED, revokedActiveTokens: 2 });

    await secretRotateCommand({ appId: 'app-1', yes: true, revokeActiveTokens: true });

    const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(output).toContain(messages.APP_SECRET_ROTATE_REVOKED_NOTE);
    expect(output).not.toContain(messages.APP_SECRET_ROTATE_REVOKE_UNCONFIRMED);
  });

  // A count on a run that never asked to revoke would be a claim about an action this
  // invocation did not take.
  it('says nothing about revocation when revocation was not requested', async () => {
    mockRotateAppSecret.mockResolvedValue({ ...ROTATED, revokedActiveTokens: 7 });

    await secretRotateCommand({ appId: 'app-1', yes: true });

    const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(output).not.toContain('Revoked');
  });

  it('carries the revoked count into the JSON document, null when absent', async () => {
    mockRotateAppSecret.mockResolvedValue({ ...ROTATED, revokedActiveTokens: 2 });
    await secretRotateCommand({ appId: 'app-1', yes: true, revokeActiveTokens: true, json: true });
    expect(JSON.parse(String(stdoutSpy.mock.calls[0][0])).revokedActiveTokens).toBe(2);

    stdoutSpy.mockClear();
    mockRotateAppSecret.mockResolvedValue(ROTATED);
    await secretRotateCommand({ appId: 'app-1', yes: true, json: true });
    expect(JSON.parse(String(stdoutSpy.mock.calls[0][0])).revokedActiveTokens).toBeNull();
  });

  // The JSON twin of the warning: requested true + count null is the unconfirmed case, and
  // a script must be able to tell it from a run that never asked.
  it('echoes the requested revocation flag so --json can spot an unconfirmed revocation', async () => {
    await secretRotateCommand({ appId: 'app-1', yes: true, revokeActiveTokens: true, json: true });
    const unconfirmed = JSON.parse(String(stdoutSpy.mock.calls[0][0]));
    expect(unconfirmed.revokeActiveTokens).toBe(true);
    expect(unconfirmed.revokedActiveTokens).toBeNull();

    stdoutSpy.mockClear();
    await secretRotateCommand({ appId: 'app-1', yes: true, json: true });
    expect(JSON.parse(String(stdoutSpy.mock.calls[0][0])).revokeActiveTokens).toBe(false);
  });
  // Nit from review: a hint that drops --revoke-active-tokens rotates WITHOUT revoking when
  // copied — the worst outcome for the user most likely to be reading it.
  it('keeps --revoke-active-tokens in the non-interactive consent hint', async () => {
    await expect(
      secretRotateCommand({ appId: 'app-1', json: true, revokeActiveTokens: true }),
    ).rejects.toThrow(/--yes --revoke-active-tokens --json/);
  });

  it('keeps --revoke-active-tokens in the app-picker hint', async () => {
    await expect(secretRotateCommand({ json: true, revokeActiveTokens: true })).rejects.toThrow(
      /--yes --revoke-active-tokens --json/,
    );
  });

  it('omits --revoke-active-tokens from the hint when it was not passed', async () => {
    await expect(secretRotateCommand({ appId: 'app-1', json: true })).rejects.toThrow(
      /--yes --json/,
    );
    await expect(secretRotateCommand({ appId: 'app-1', json: true })).rejects.not.toThrow(
      /--revoke-active-tokens/,
    );
  });
});
