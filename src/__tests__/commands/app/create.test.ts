import { createCommand } from '../../../commands/app/create';
import { ApiError, AuthExpiredError, ErrorCode } from '../../../lib/errors';

jest.mock('inquirer', () => ({
  prompt: jest.fn(),
  // The M2M scope picker registers its own cascading checkbox at prompt time; without this
  // the registration fails and these tests would quietly exercise its fallback instead.
  registerPrompt: jest.fn(),
  // The grouped placement prompt puts one separator above each page's placements.
  // Mirrors inquirer 8's own Separator, which carries `type: 'separator'` and the
  // rendered `line` — the tests read both to assert the grouping.
  Separator: class {
    type = 'separator';
    line: string;
    constructor(line: string) {
      this.line = line;
    }
  },
}));

jest.mock('../../../lib/config', () => ({
  getApiKey: jest.fn().mockReturnValue('test-key'),
  saveAppCredentials: jest.fn(),
  saveAppName: jest.fn(),
  hasLocalApp: jest.fn().mockReturnValue(false),
  isAuthenticated: jest.fn().mockReturnValue(true),
  readProjectConfig: jest.fn().mockReturnValue(null),
  isUiAppConfig: (config: { ui_app?: unknown } | null | undefined) => !!config?.ui_app,
}));

// `create` reaches for the login command only to recover a session that died
// mid-flow. Mocked rather than real: the real one opens a browser.
jest.mock('../../../commands/login', () => ({
  loginCommand: jest.fn().mockResolvedValue(undefined),
}));

// The Developer Terms consent prompt opens the terms on an `o` answer. Mocked so no
// test launches a real browser.
jest.mock('../../../lib/browser', () => ({
  openBrowser: jest.fn(),
}));

jest.mock('../../../container', () => ({
  appService: {
    fetchAppsList: jest.fn(),
    fetchApp: jest.fn(),
    fetchSurfacePoints: jest.fn(),
    fetchSurfacePointLocations: jest.fn(),
    pickApp: jest.fn(),
    createApp: jest.fn(),
    updateApp: jest.fn(),
    deleteApp: jest.fn(),
  },
  accountService: {
    validateApiKey: jest.fn(),
    getAccount: jest.fn(),
  },
  client: {},
}));

// The project writer, not the `scaffold` command — that is what `create.ts` depends on.
jest.mock('../../../commands/app/project-writer', () => ({
  computeSlug: jest.fn(
    (name: string | undefined) =>
      (name || 'my-app')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'my-app',
  ),
  fetchAppContext: jest.fn(),
  runBaseScaffold: jest.fn(),
  runFeatureScaffold: jest.fn(),
  resolveProjectDirectory: jest.fn(),
  applyProjectDirectory: jest.fn(),
  reportBaseScaffoldSuccess: jest.fn(),
  reportScaffoldSuccess: jest.fn(),
  computeCdHint: jest.fn(),
}));

// Partial: `promptFeatureType` is stubbed so the feature choice is deterministic, but
// `promptScaffoldFeature` stays REAL — its confirm is answered through the mocked
// inquirer (the `scaffoldRaw` answers below), which is what exercises the default-yes
// and decline paths from `create`'s side.
jest.mock('../../../commands/app/scaffold-prompts', () => ({
  ...jest.requireActual('../../../commands/app/scaffold-prompts'),
  promptFeatureType: jest.fn(),
}));

// The M2M scope picker reads the IdP catalog live. Only the network call is mocked —
// `groupScopesByCategory` is pure and shared with `app available-scopes`, so the real one
// runs and the choices these tests read are grouped the way the command groups them.
jest.mock('../../../services/oauth-metadata', () => ({
  ...jest.requireActual('../../../services/oauth-metadata'),
  fetchSupportedScopes: jest.fn(),
}));

jest.mock('node:fs');

// Need to import after mocks
import * as fs from 'node:fs';
import inquirer from 'inquirer';
import { appService } from '../../../container';
import {
  saveAppCredentials,
  saveAppName,
  hasLocalApp,
  isAuthenticated,
  readProjectConfig,
} from '../../../lib/config';
import { loginCommand } from '../../../commands/login';
import { openBrowser } from '../../../lib/browser';
import { messages } from '../../../lang/en';
import {
  fetchAppContext,
  runBaseScaffold,
  runFeatureScaffold,
  resolveProjectDirectory,
  applyProjectDirectory,
  reportBaseScaffoldSuccess,
  reportScaffoldSuccess,
  computeCdHint,
} from '../../../commands/app/project-writer';
import { promptFeatureType } from '../../../commands/app/scaffold-prompts';
// The platform-owned key list `--ui-config` derives its second refusal from. Imported
// so the test asserts the derivation rather than re-typing the four names.
import { uiAppType } from '../../../app-types/ui';
import { fetchSupportedScopes } from '../../../services/oauth-metadata';
import { SECTION_CHECKBOX_PROMPT } from '../../../commands/app/section-checkbox';

const mockPrompt = inquirer.prompt as unknown as jest.Mock;

/**
 * Mocks a successful OAuth-app create response with the standard fixture fields —
 * every field overridable, unset ones keep this default. Extracted because the same
 * response shape, repeated with different literal values across many tests, is
 * indistinguishable duplication to SonarCloud's copy-paste detector (it normalizes
 * literals).
 */
function mockOAuthCreateResponse(overrides: Record<string, unknown> = {}): void {
  (appService.createApp as jest.Mock).mockResolvedValue({
    app_id: 1,
    name: 'Test App',
    client_id: 'cli-123',
    client_secret: 'secret-456',
    redirect_uris: ['http://localhost:3009/auth/callback'],
    ...overrides,
  });
}

/**
 * A value that answers the SAME question differently each time it is asked — the repeated
 * "Add another redirect URL?" prompt is the only flow that needs it. The last value
 * repeats once the list runs out, so a loop that asks one more time than expected stops
 * rather than falling off the end.
 */
class PromptSequence {
  private index = 0;
  constructor(private readonly values: readonly unknown[]) {}
  next(): unknown {
    const value = this.values[Math.min(this.index, this.values.length - 1)];
    this.index += 1;
    return value;
  }
}

function inOrder(...values: unknown[]): PromptSequence {
  return new PromptSequence(values);
}

/** Accumulated across every `answerPrompts` call in a test; reset in `beforeEach`. */
let promptAnswers: Record<string, unknown> = {};

/**
 * Answer the create prompts by question *name* rather than by call order.
 *
 * The flow's prompts used to be answered with `mockResolvedValueOnce` chains, which pin an
 * answer to a *position*: inserting or reordering a question silently shifts every later
 * answer onto the wrong field, and the test then fails somewhere unrelated to the change —
 * or worse, passes while asserting the wrong thing. Adding the `oauthFlow` question broke
 * 44 of them at once, which is what prompted this migration.
 *
 * A question whose name is absent resolves to `{}`, so a test only names the answers it
 * cares about. Calls **accumulate** rather than replace, matching what chaining
 * `mockResolvedValueOnce` used to do, so a shared setup helper and a per-test addition
 * compose. Pass `asked` to also record the order questions fired in — that is what the
 * prompt-ordering tests assert on. Use {@link inOrder} for a question asked twice.
 */
function answerPrompts(answers: Record<string, unknown>, asked?: string[]): void {
  promptAnswers = { ...promptAnswers, ...answers };
  mockPrompt.mockImplementation((questions: Array<Record<string, unknown>>) => {
    const name = String(questions[0]?.name ?? '');
    asked?.push(name);
    if (!(name in promptAnswers)) return Promise.resolve({});
    const value = promptAnswers[name];
    return Promise.resolve({
      [name]: value instanceof PromptSequence ? value.next() : value,
    });
  });
}

describe('app/create', () => {
  let stdoutSpy: jest.SpyInstance;
  const originalIsTTYDescriptor = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  const originalColumnsDescriptor = Object.getOwnPropertyDescriptor(process.stdout, 'columns');
  let chdirSpy: jest.SpyInstance;

  beforeEach(() => {
    promptAnswers = {};
    // `printBox` wraps to the terminal, and under jest there is no terminal — it would
    // fall back to 80 columns and break long box lines mid-URL. Pin a wide window so
    // these assertions read box CONTENT; the wrapping itself is covered in
    // `__tests__/lib/ui.test.ts`, which is the only place that should care about width.
    Object.defineProperty(process.stdout, 'columns', {
      configurable: true,
      writable: true,
      value: 200,
    });
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    chdirSpy = jest.spyOn(process, 'chdir').mockImplementation(() => undefined);
    Object.defineProperty(process.stdin, 'isTTY', {
      configurable: true,
      writable: true,
      value: true,
    });
    jest.clearAllMocks();
    // jest.clearAllMocks() only clears mock.calls/instances/results — it does
    // NOT reset a persistent implementation set via mockReturnValue in an
    // earlier test (that requires mockReset/resetAllMocks, which this repo's
    // jest.config.js doesn't enable). Re-assert the defaults from the
    // `../../../lib/config` mock factory here so tests are isolated from
    // whatever the previous test left behind in these two mocks.
    (hasLocalApp as jest.Mock).mockReturnValue(false);
    (isAuthenticated as jest.Mock).mockReturnValue(true);
    (readProjectConfig as jest.Mock).mockReturnValue(null);
    (fs.existsSync as jest.Mock).mockReturnValue(false);
    (fetchAppContext as jest.Mock).mockResolvedValue({
      appDetails: null,
      clientId: '',
      clientSecret: '',
      redirectUris: [],
      redirectUri: '',
    });
    (runBaseScaffold as jest.Mock).mockReturnValue({
      written: 0,
      legacyAllSubstituted: false,
      scopes: [],
      files: [],
    });
    (runFeatureScaffold as jest.Mock).mockReturnValue({
      written: 0,
      files: [],
    });
    (resolveProjectDirectory as jest.Mock).mockResolvedValue({
      targetDir: '/cwd/test-app',
      mergeOnly: false,
      chooseAgain: false,
    });
    (promptFeatureType as jest.Mock).mockResolvedValue('oauth');
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
    chdirSpy.mockRestore();
    if (originalIsTTYDescriptor) {
      Object.defineProperty(process.stdin, 'isTTY', originalIsTTYDescriptor);
    } else {
      Reflect.deleteProperty(process.stdin, 'isTTY');
    }
    if (originalColumnsDescriptor) {
      Object.defineProperty(process.stdout, 'columns', originalColumnsDescriptor);
    } else {
      Reflect.deleteProperty(process.stdout, 'columns');
    }
  });

  it('should create an app, write base files, then scaffold the feature on consent', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 1,
      name: 'Test App',
      client_id: 'cli-123',
      client_secret: 'secret-456',
      redirect_uris: ['http://localhost:3009/auth/callback'],
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
    });

    answerPrompts({
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback', // redirect URL
      another: false, // no more URLs
      scaffoldRaw: 'y',
    }); // scaffold a feature?

    await createCommand({ name: 'Test App', distribution: 'private' });

    expect(appService.createApp).toHaveBeenCalledWith({
      name: 'Test App',
      distribution_type: 'private',
      app_type: 'oauth.consent',
      auth: {
        scopes: ['contacts:read', 'contacts:write', 'crm:read', 'crm:write'],
        redirect_uris: ['http://localhost:3009/auth/callback'],
      },
    });
    expect(saveAppCredentials).toHaveBeenCalledWith(1, {
      clientId: 'cli-123',
      clientSecret: 'secret-456',
    });
    expect(runBaseScaffold).toHaveBeenCalledWith(1, expect.anything(), '/cwd/test-app', false);
    expect(runFeatureScaffold).toHaveBeenCalledWith(
      'oauth',
      1,
      expect.anything(),
      '/cwd/test-app',
      false,
    );
  });

  // The create response is handed to `fetchAppContext` as its read-back fallback so
  // a server that can't resolve the ID it just issued (observed on UI apps, BEX-290)
  // can no longer abort a create that already succeeded, leaving an orphan app.
  it('passes the create response to fetchAppContext as the read-back fallback', async () => {
    const created = {
      app_id: 1,
      name: 'Test App',
      client_id: 'cli-123',
      client_secret: 'secret-456',
      redirect_uris: ['http://localhost:3009/auth/callback'],
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
    };
    (appService.createApp as jest.Mock).mockResolvedValue(created);

    answerPrompts({
      appType: 'oauth',
      redirectUrl: 'http://localhost:3009/auth/callback',
      another: false,
      scaffoldRaw: 'n',
    });

    await createCommand({ name: 'Test App', distribution: 'private' });

    expect(fetchAppContext).toHaveBeenCalledWith(1, false, undefined, created);
  });

  // The whole opening of the flow, pinned in one place: name and distribution both
  // describe the app record and are asked of every app, then "What type of app are you
  // building?" — the branch point — then whatever that branch asks for.
  //
  // Answered by question *name*, so the assertion is about the order the prompts fire
  // in and not about the order this test queues its answers.
  it('asks name → distribution → app type, before any type-specific prompt', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 2,
      name: 'Order App',
      client_id: 'cli-order',
      client_secret: 'secret-order',
      redirect_uris: ['http://localhost:3009/auth/callback'],
    });
    const answers: Record<string, unknown> = {
      name: 'Order App',
      appType: 'oauth',
      distribution: 'private',
      redirectUrl: 'http://localhost:3009/auth/callback',
      anotherRaw: 'n',
      scaffoldRaw: 'n',
    };
    const asked: string[] = [];
    mockPrompt.mockImplementation((questions: Array<Record<string, unknown>>) => {
      const name = String(questions[0]?.name ?? '');
      asked.push(name);
      return Promise.resolve(name in answers ? { [name]: answers[name] } : {});
    });

    // No flags at all — every one of these questions has to actually be asked.
    await createCommand({});

    expect(asked.slice(0, 3)).toEqual(['name', 'distribution', 'appType']);
    // …and the branch's own prompts come after all three, not interleaved with them.
    expect(asked.indexOf('redirectUrl')).toBeGreaterThan(asked.indexOf('appType'));
  });

  // The inverse of the two published-build assertions further down: a preview build
  // offers the gated choice on both questions. Without this, gating everything to a
  // one-item list would pass the public-build tests and ship a preview build that
  // cannot reach the features it exists to exercise.
  it('offers both choices on each gated question in a preview build', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 3,
      name: 'Preview App',
      client_id: 'cli-preview',
      client_secret: 'secret-preview',
      redirect_uris: ['http://localhost:3009/auth/callback'],
    });
    mockPrompt.mockResolvedValue({
      name: 'Preview App',
      distribution: 'private',
      appType: 'oauth',
      redirectUrl: 'http://localhost:3009/auth/callback',
      anotherRaw: 'n',
      scaffoldRaw: 'n',
    });

    await createCommand({});

    const questionNamed = (name: string) =>
      mockPrompt.mock.calls.flatMap((call) => call[0]).find((q) => q?.name === name);
    const valuesOf = (name: string) =>
      questionNamed(name).choices.map((choice: { value: string }) => choice.value);

    expect(valuesOf('distribution')).toEqual(['private', 'public']);
    expect(valuesOf('appType')).toEqual(['oauth', 'ui', 'function']);
  });

  describe('feature scaffolding', () => {
    it('prompts to scaffold a feature (default yes) and scaffolds oauth when accepted', async () => {
      mockOAuthCreateResponse({
        app_id: 8,
        name: 'Feature App',
        client_id: 'cli-feat',
        client_secret: 'secret-feat',
      });
      answerPrompts({
        appType: 'oauth',
        redirectUrl: 'http://localhost:3009/auth/callback',
        another: false,
        scaffoldRaw: 'y',
      });

      await createCommand({ name: 'Feature App', distribution: 'private' });

      // The scaffold-feature prompt fires (name: 'scaffoldRaw'), then the
      // feature type is chosen and the oauth feature is written.
      expect(mockPrompt).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ name: 'scaffoldRaw' })]),
      );
      expect(promptFeatureType).toHaveBeenCalled();
      expect(runBaseScaffold).toHaveBeenCalledWith(8, expect.anything(), '/cwd/test-app', false);
      expect(runFeatureScaffold).toHaveBeenCalledWith(
        'oauth',
        8,
        expect.anything(),
        '/cwd/test-app',
        false,
      );
      expect(reportScaffoldSuccess).toHaveBeenCalled();
    });

    it('renders the created-app box + base files before prompting to scaffold a feature', async () => {
      mockOAuthCreateResponse({
        app_id: 30,
        name: 'Order App',
        client_id: 'cli-order',
        client_secret: 'secret-order',
        version: '0.0.1',
      });
      answerPrompts({
        appType: 'oauth',
        redirectUrl: 'http://localhost:3009/auth/callback',
        another: false,
        scaffoldRaw: 'n',
      });

      await createCommand({ name: 'Order App', distribution: 'private' });

      // The base-files report (which prints right after the created-app box)
      // must run before the "scaffold a feature?" prompt fires.
      expect(reportBaseScaffoldSuccess).toHaveBeenCalled();
      const baseOrder = (reportBaseScaffoldSuccess as jest.Mock).mock.invocationCallOrder[0]!;
      const scaffoldPromptIdx = mockPrompt.mock.calls.findIndex(
        ([q]) => Array.isArray(q) && q[0]?.name === 'scaffoldRaw',
      );
      expect(scaffoldPromptIdx).toBeGreaterThanOrEqual(0);
      const scaffoldPromptOrder = mockPrompt.mock.invocationCallOrder[scaffoldPromptIdx]!;
      expect(baseOrder).toBeLessThan(scaffoldPromptOrder);
    });

    it('writes only base files when the user declines the feature prompt', async () => {
      mockOAuthCreateResponse({
        app_id: 8,
        name: 'Base Only App',
        client_id: 'cli-base',
        client_secret: 'secret-base',
      });
      answerPrompts({
        appType: 'oauth',
        redirectUrl: 'http://localhost:3009/auth/callback',
        another: false,
        scaffoldRaw: 'n',
      });

      await createCommand({ name: 'Base Only App', distribution: 'private' });

      expect(runBaseScaffold).toHaveBeenCalledWith(8, expect.anything(), '/cwd/test-app', false);
      expect(runFeatureScaffold).not.toHaveBeenCalled();
      expect(promptFeatureType).not.toHaveBeenCalled();
      expect(reportScaffoldSuccess).not.toHaveBeenCalled();
      // Points the user at `brevo app scaffold` to add a feature later.
      const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
      expect(output).toContain('brevo app scaffold');
    });

    it('writes base files only under --json (no feature) and reports the base count', async () => {
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 9,
        name: 'JSON Scaffold App',
        client_id: 'cli-json-scaffold',
        client_secret: 'secret-json-scaffold',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });
      (runBaseScaffold as jest.Mock).mockReturnValue({
        written: 5,
        legacyAllSubstituted: false,
        scopes: [],
        files: [],
      });

      await createCommand({
        name: 'JSON Scaffold App',
        distribution: 'private',
        redirectUri: ['http://localhost:3009/auth/callback'],
        json: true,
      });

      // --json can't prompt, so it stays base-only — oauth is added later via
      // `brevo app scaffold`.
      expect(mockPrompt).not.toHaveBeenCalled();
      expect(runBaseScaffold).toHaveBeenCalledWith(9, expect.anything(), expect.any(String), false);
      expect(runFeatureScaffold).not.toHaveBeenCalled();
      const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
      const parsed = JSON.parse(output);
      expect(parsed.scaffolded).toBe(5);
      expect(typeof parsed.directory).toBe('string');
      expect(parsed.scaffoldSkipped).toBeUndefined();
    });

    it('writes base files only for a piped (non-TTY) non-json create', async () => {
      Object.defineProperty(process.stdin, 'isTTY', {
        configurable: true,
        writable: true,
        value: false,
      });
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 15,
        name: 'Piped App',
        client_id: 'cli-piped',
        client_secret: 'secret-piped',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });

      await createCommand({
        name: 'Piped App',
        distribution: 'private',
        redirectUri: ['http://localhost:3009/auth/callback'],
      });

      expect(runBaseScaffold).toHaveBeenCalled();
      expect(runFeatureScaffold).not.toHaveBeenCalled();
    });

    it('skips scaffolding under --json when the default directory already exists', async () => {
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 10,
        name: 'Existing Dir App',
        client_id: 'cli-existing-dir',
        client_secret: 'secret-existing-dir',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });
      (fs.existsSync as jest.Mock).mockReturnValue(true);

      await createCommand({
        name: 'Existing Dir App',
        distribution: 'private',
        redirectUri: ['http://localhost:3009/auth/callback'],
        json: true,
      });

      expect(runBaseScaffold).not.toHaveBeenCalled();
      expect(runFeatureScaffold).not.toHaveBeenCalled();
      const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
      const parsed = JSON.parse(output);
      expect(parsed.scaffolded).toBeUndefined();
      expect(typeof parsed.scaffoldSkipped).toBe('string');
      expect(parsed.scaffoldSkipped).toContain('already exists');
    });
  });

  describe('linked-directory guard', () => {
    it('throws immediately when app-config.json is already linked in cwd, without calling the API', async () => {
      (hasLocalApp as jest.Mock).mockReturnValue(true);
      (readProjectConfig as jest.Mock).mockReturnValue({ app_id: '5', app_name: 'Existing App' });

      await expect(createCommand({ name: 'New App', distribution: 'private' })).rejects.toThrow(
        /already linked/i,
      );

      expect(appService.createApp).not.toHaveBeenCalled();
      expect(mockPrompt).not.toHaveBeenCalled();
    });

    it('includes the linked app name in the error message', async () => {
      (hasLocalApp as jest.Mock).mockReturnValue(true);
      (readProjectConfig as jest.Mock).mockReturnValue({ app_id: '5', app_name: 'Existing App' });

      await expect(createCommand({ name: 'New App', distribution: 'private' })).rejects.toThrow(
        'Existing App',
      );
    });
  });

  describe('directory setup', () => {
    it('resolves the directory before the create API call, interactively', async () => {
      const createCallOrder: string[] = [];
      (resolveProjectDirectory as jest.Mock).mockImplementation(async () => {
        createCallOrder.push('directory');
        return { targetDir: '/cwd/dir-app', mergeOnly: false, chooseAgain: false };
      });
      (appService.createApp as jest.Mock).mockImplementation(async () => {
        createCallOrder.push('create');
        return {
          app_id: 20,
          name: 'Dir App',
          client_id: 'cli-dir',
          client_secret: 'secret-dir',
          redirect_uris: ['http://localhost:3009/auth/callback'],
        };
      });
      answerPrompts({
        appType: 'oauth',
        redirectUrl: 'http://localhost:3009/auth/callback',
        another: false,
        scaffoldRaw: 'y',
      });

      await createCommand({ name: 'Dir App', distribution: 'private' });

      expect(createCallOrder).toEqual(['directory', 'create']);
      expect(runBaseScaffold).toHaveBeenCalledWith(20, expect.anything(), '/cwd/dir-app', false);
      expect(runFeatureScaffold).toHaveBeenCalledWith(
        'oauth',
        20,
        expect.anything(),
        '/cwd/dir-app',
        false,
      );
    });

    // The directory decision (prompts) must stay BEFORE the create so a Ctrl-C at
    // the prompt cannot orphan an app on the server. The directory *mutation* must
    // land AFTER it, so a failed create leaves no stray directory and no moved cwd.
    // The two halves pull in opposite directions, which is why they are separate
    // calls rather than one.
    it('applies the directory only after the create succeeds', async () => {
      const order: string[] = [];
      (resolveProjectDirectory as jest.Mock).mockImplementation(async () => {
        order.push('decide');
        return {
          targetDir: '/cwd/ordered-app',
          mergeOnly: false,
          chooseAgain: false,
          existed: false,
        };
      });
      (appService.createApp as jest.Mock).mockImplementation(async () => {
        order.push('create');
        return {
          app_id: 21,
          name: 'Ordered App',
          client_id: 'cli-ord',
          client_secret: 'secret-ord',
          redirect_uris: ['http://localhost:3009/auth/callback'],
        };
      });
      (applyProjectDirectory as jest.Mock).mockImplementation(() => {
        order.push('apply');
      });
      answerPrompts({
        appType: 'oauth',
        redirectUrl: 'http://localhost:3009/auth/callback',
        another: false,
        scaffoldRaw: 'y',
      });

      await createCommand({ name: 'Ordered App', distribution: 'private' });

      expect(order).toEqual(['decide', 'create', 'apply']);
    });

    it('leaves no directory behind when the create fails', async () => {
      (resolveProjectDirectory as jest.Mock).mockResolvedValue({
        targetDir: '/cwd/doomed-app',
        mergeOnly: false,
        chooseAgain: false,
        existed: false,
      });
      (appService.createApp as jest.Mock).mockRejectedValue(new Error('quota exceeded'));
      answerPrompts({
        appType: 'oauth',
        redirectUrl: 'http://localhost:3009/auth/callback',
        another: false,
      });

      await expect(createCommand({ name: 'Doomed App', distribution: 'private' })).rejects.toThrow(
        /quota exceeded/,
      );

      // The whole point: nothing was created and the process never moved.
      expect(applyProjectDirectory).not.toHaveBeenCalled();
    });

    it('computes the cd hint from the cwd at command start and forwards it to reportScaffoldSuccess', async () => {
      const originalCwd = process.cwd();
      (resolveProjectDirectory as jest.Mock).mockResolvedValue({
        targetDir: '/cwd/cd-hint-app',
        mergeOnly: false,
        chooseAgain: false,
      });
      (computeCdHint as jest.Mock).mockReturnValue('cd-hint-app');
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 23,
        name: 'Cd Hint App',
        client_id: 'cli-cd-hint',
        client_secret: 'secret-cd-hint',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });
      answerPrompts({
        appType: 'oauth',
        redirectUrl: 'http://localhost:3009/auth/callback',
        another: false,
        scaffoldRaw: 'y',
      });

      await createCommand({ name: 'Cd Hint App', distribution: 'private' });

      expect(computeCdHint).toHaveBeenCalledWith(originalCwd, '/cwd/cd-hint-app');
      expect(reportScaffoldSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ cdDir: 'cd-hint-app' }),
      );
    });

    it('does not prompt for a directory under --json (non-interactive resolution)', async () => {
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 21,
        name: 'JSON Dir App',
        client_id: 'cli-json-dir',
        client_secret: 'secret-json-dir',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });

      await createCommand({
        name: 'JSON Dir App',
        distribution: 'private',
        redirectUri: ['http://localhost:3009/auth/callback'],
        json: true,
      });

      expect(resolveProjectDirectory).not.toHaveBeenCalled();
      // The non-interactive path skips the prompt but still lands in the directory —
      // asserted on the apply call, since that is what now owns the mkdir/chdir.
      expect(applyProjectDirectory).toHaveBeenCalledWith(
        expect.objectContaining({ existed: false }),
        true,
      );
    });

    it('shows the feature-type prompt after app creation, not before', async () => {
      const order: string[] = [];
      (appService.createApp as jest.Mock).mockImplementation(async () => {
        order.push('create');
        return {
          app_id: 22,
          name: 'Ordered App',
          client_id: 'cli-ordered',
          client_secret: 'secret-ordered',
          redirect_uris: ['http://localhost:3009/auth/callback'],
        };
      });
      (promptFeatureType as jest.Mock).mockImplementation(async () => {
        order.push('featureType');
        return 'oauth';
      });
      answerPrompts({
        appType: 'oauth',
        redirectUrl: 'http://localhost:3009/auth/callback',
        another: false,
        scaffoldRaw: 'y',
      });

      await createCommand({ name: 'Ordered App', distribution: 'private' });

      expect(order).toEqual(['create', 'featureType']);
    });
  });

  it('should output JSON when --json flag is used', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 2,
      name: 'JSON App',
      client_id: 'cli-abc',
      client_secret: 'secret-xyz',
      redirect_uris: ['http://localhost:3009/auth/callback'],
    });

    await createCommand({
      name: 'JSON App',
      distribution: 'private',
      redirectUri: ['http://localhost:3009/auth/callback'],
      json: true,
    });

    const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
    const parsed = JSON.parse(output);
    expect(parsed.appId).toBe(2);
    expect(parsed.clientId).toBe('cli-abc');
    expect(parsed.clientSecret).toContain('[hidden');
  });

  it('should show the server-assigned version in the created-app box', async () => {
    mockOAuthCreateResponse({
      app_id: 3,
      name: 'Versioned App',
      client_id: 'cli-v',
      client_secret: 'secret-v',
      version: '0.0.1',
    });

    answerPrompts({
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback',
      another: false,
      scaffoldRaw: 'y',
    });

    await createCommand({ name: 'Versioned App', distribution: 'private' });

    const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
    expect(output).toContain('App version:    0.0.1');
  });

  it('should include version in --json output when the API returns one', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 6,
      name: 'JSON Versioned App',
      client_id: 'cli-jv',
      client_secret: 'secret-jv',
      redirect_uris: ['http://localhost:3009/auth/callback'],
      version: '0.0.1',
    });

    await createCommand({
      name: 'JSON Versioned App',
      distribution: 'private',
      redirectUri: ['http://localhost:3009/auth/callback'],
      json: true,
    });

    const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
    const parsed = JSON.parse(output);
    expect(parsed.version).toBe('0.0.1');
  });

  it('should omit version from output when the API does not return one', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 7,
      name: 'No Version App',
      client_id: 'cli-nv',
      client_secret: 'secret-nv',
      redirect_uris: ['http://localhost:3009/auth/callback'],
    });

    await createCommand({
      name: 'No Version App',
      distribution: 'private',
      redirectUri: ['http://localhost:3009/auth/callback'],
      json: true,
    });

    const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
    const parsed = JSON.parse(output);
    expect(parsed.version).toBeUndefined();
  });

  it('should print the test-flow hint above the redirect prompt in interactive mode', async () => {
    mockOAuthCreateResponse({
      app_id: 4,
      name: 'Hint App',
      client_id: 'cli-hint',
      client_secret: 'secret-hint',
    });

    answerPrompts({
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback',
      another: false,
      scaffoldRaw: 'y',
    });

    await createCommand({ name: 'Hint App', distribution: 'private' });

    const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
    expect(output).toContain('brevo app start oauth');
    expect(output).toMatch(/local test-server callback url/i);
  });

  it('should suppress the test-flow hint under --json', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 5,
      name: 'JSON Hint App',
      client_id: 'cli-jh',
      client_secret: 'secret-jh',
      redirect_uris: ['http://localhost:3009/auth/callback'],
    });

    await createCommand({
      name: 'JSON Hint App',
      distribution: 'private',
      redirectUri: ['http://localhost:3009/auth/callback'],
      json: true,
    });

    const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
    expect(output).not.toMatch(/local test-server callback url/i);
    expect(() => JSON.parse(output)).not.toThrow();
  });

  it('should not print the test-flow hint when --redirect-uri is provided', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 6,
      name: 'Flag App',
      client_id: 'cli-flag',
      client_secret: 'secret-flag',
      redirect_uris: ['https://example.com/cb'],
    });

    answerPrompts({
      appType: 'oauth',
      scaffoldRaw: 'y',
    });

    await createCommand({
      name: 'Flag App',
      distribution: 'private',
      redirectUri: ['https://example.com/cb'],
    });

    const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
    expect(output).not.toMatch(/local test-server callback url/i);
  });

  it('should throw CliError on APP_LIMIT_REACHED', async () => {
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    (appService.createApp as jest.Mock).mockRejectedValue(
      new ApiError('Limit reached', 403, ErrorCode.APP_LIMIT_REACHED, 'APP_LIMIT_REACHED'),
    );

    answerPrompts({
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback',
      another: false,
    });

    await expect(createCommand({ name: 'Test', distribution: 'private' })).rejects.toThrow(
      'maximum number of OAuth apps',
    );
  });

  describe("the platform's refusal to create a public app from the CLI", () => {
    // The server keys this on the caller it derives from the User-Agent, so the
    // CLI cannot satisfy it by changing the body — it can only explain it. See
    // the comment on this branch in `createAppWithRetry`.
    const rejection = (): ApiError =>
      new ApiError(
        'public apps cannot be created with source "cli"; use distribution_type "private"',
        400,
        undefined,
        'invalid_parameter',
      );

    it('explains the refusal and names the --distribution private fix', async () => {
      jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      (appService.createApp as jest.Mock).mockRejectedValue(rejection());

      answerPrompts({
        termsAccepted: 'y',
        appType: 'oauth',
        redirectUrl: 'https://example.com/cb',
        another: false,
      });

      // One invocation, both assertions — a second call would exhaust the
      // `mockResolvedValueOnce` prompt chain above and fail before the API call.
      const err: Error = await createCommand({ name: 'Test', distribution: 'public' }).then(
        () => {
          throw new Error('expected the create to be refused');
        },
        (e: Error) => e,
      );
      expect(err.message).toMatch(/public apps can't be created from the CLI yet/i);
      expect(err.message).toMatch(/--distribution private/);
    });

    it("quotes the server's own sentence so a different 400 cannot hide behind it", async () => {
      jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      (appService.createApp as jest.Mock).mockRejectedValue(rejection());

      answerPrompts({
        termsAccepted: 'y',
        appType: 'oauth',
        redirectUrl: 'https://example.com/cb',
        another: false,
      });

      await expect(createCommand({ name: 'Test', distribution: 'public' })).rejects.toThrow(
        /use distribution_type "private"/,
      );
    });

    // Guard against the CLI growing a local mirror of the platform's rule. This is
    // not a hypothetical: the server lifts the restriction per account (Unleash flag
    // `app-store-bo-be-public-apps`, BEX-333), so an allow-listed account creates a
    // public app successfully today. A local refusal would break that account rather
    // than merely lag the platform — the create must always reach the server.
    it('does not pre-empt the server — a public create is still attempted', async () => {
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 42,
        name: 'Test',
        client_id: 'cli-public',
        client_secret: 'secret-public',
        redirect_uris: ['https://example.com/cb'],
      });

      answerPrompts({
        termsAccepted: 'y',
        appType: 'oauth',
        redirectUrl: 'https://example.com/cb',
        another: false,
        scaffoldRaw: 'n',
      });

      await createCommand({ name: 'Test', distribution: 'public' });

      expect(appService.createApp).toHaveBeenCalledWith(
        expect.objectContaining({ distribution_type: 'public' }),
      );
    });

    // A 400 that is not the distribution rule keeps the server's text and does
    // not get relabelled as the pre-GA restriction.
    it('leaves an unrelated 400 on a public create alone', async () => {
      jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      (appService.createApp as jest.Mock).mockRejectedValue(
        new ApiError('redirect_uris must be valid https URLs', 400, undefined, 'invalid_parameter'),
      );

      answerPrompts({
        termsAccepted: 'y',
        appType: 'oauth',
        redirectUrl: 'https://example.com/cb',
        another: false,
      });

      await expect(createCommand({ name: 'Test', distribution: 'public' })).rejects.toThrow(
        'redirect_uris must be valid https URLs',
      );
    });
  });

  it('should handle 409 conflict and retry with new name', async () => {
    (appService.createApp as jest.Mock)
      .mockRejectedValueOnce(new ApiError('Conflict', 409))
      .mockResolvedValueOnce({
        app_id: 3,
        name: 'New Name',
        client_id: 'cli-new',
        client_secret: 'secret-new',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });

    answerPrompts({
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback', // redirect URL
      another: false, // no more URLs
      name: 'New Name', // retry name prompt
      scaffoldRaw: 'y',
    }); // scaffold a feature?

    await createCommand({ name: 'Taken Name', distribution: 'private' });

    expect(appService.createApp).toHaveBeenCalledTimes(2);
    expect(appService.createApp).toHaveBeenLastCalledWith({
      name: 'New Name',
      distribution_type: 'private',
      app_type: 'oauth.consent',
      auth: {
        scopes: ['contacts:read', 'contacts:write', 'crm:read', 'crm:write'],
        redirect_uris: ['http://localhost:3009/auth/callback'],
      },
    });
    // Cache must use the retried name, not the original (rejected) one
    expect(saveAppName).toHaveBeenCalledWith(3, 'New Name');
    expect(saveAppName).not.toHaveBeenCalledWith(3, 'Taken Name');
  });

  it('should cache and display the retried name after 409 conflict (JSON)', async () => {
    (appService.createApp as jest.Mock)
      .mockRejectedValueOnce(new ApiError('Conflict', 409))
      .mockResolvedValueOnce({
        app_id: 99,
        name: 'Resolved Name',
        client_id: 'cli-99',
        client_secret: 'secret-99',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });

    answerPrompts({
      name: 'Resolved Name',
    });

    await createCommand({
      name: 'Taken Name',
      distribution: 'private',
      redirectUri: ['http://localhost:3009/auth/callback'],
      json: true,
    });

    expect(saveAppName).toHaveBeenCalledWith(99, 'Resolved Name');
    const output = stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');
    const parsed = JSON.parse(output);
    expect(parsed.appName).toBe('Resolved Name');
  });

  // `app create` touches the network only once every prompt is answered, so a
  // session that dies in between costs the user the whole flow. The answers are
  // already in hand — re-send them rather than exiting.
  describe('a session that expires during the prompts', () => {
    const created = {
      app_id: 7,
      name: 'Test App',
      client_id: 'cli-7',
      client_secret: 'secret-7',
      redirect_uris: ['http://localhost:3009/auth/callback'],
    };

    /** The five answers a plain OAuth create asks for before it calls the API. */
    function answerCreatePrompts(): void {
      answerPrompts({
        appType: 'oauth',
        redirectUrl: 'http://localhost:3009/auth/callback',
        another: false,
      });
    }

    it('should log in again and re-send the same answers', async () => {
      (appService.createApp as jest.Mock)
        .mockRejectedValueOnce(new AuthExpiredError())
        .mockResolvedValueOnce(created);
      (isAuthenticated as jest.Mock).mockReturnValue(true);

      answerCreatePrompts();
      answerPrompts({
        relogin: true, // log in again?
        scaffoldRaw: 'n',
      });

      await createCommand({ name: 'Test App', distribution: 'private' });

      expect(loginCommand).toHaveBeenCalledWith({ suppressNextSteps: true });
      expect(appService.createApp).toHaveBeenCalledTimes(2);
      // Byte-for-byte the first payload: nothing the user typed was re-asked.
      const [first, second] = (appService.createApp as jest.Mock).mock.calls;
      expect(second[0]).toEqual(first[0]);
      expect(saveAppName).toHaveBeenCalledWith(7, 'Test App');
    });

    it('should surface the expiry unchanged when the user declines', async () => {
      (appService.createApp as jest.Mock).mockRejectedValue(new AuthExpiredError());

      answerCreatePrompts();
      answerPrompts({
        relogin: false,
      });

      await expect(
        createCommand({ name: 'Test App', distribution: 'private' }),
      ).rejects.toBeInstanceOf(AuthExpiredError);
      expect(loginCommand).not.toHaveBeenCalled();
      expect(appService.createApp).toHaveBeenCalledTimes(1);
    });

    it('should surface the expiry when the login does not take', async () => {
      (appService.createApp as jest.Mock).mockRejectedValue(new AuthExpiredError());
      (isAuthenticated as jest.Mock).mockReturnValue(false);

      answerCreatePrompts();
      answerPrompts({
        relogin: true,
      });

      await expect(
        createCommand({ name: 'Test App', distribution: 'private' }),
      ).rejects.toBeInstanceOf(AuthExpiredError);
      expect(appService.createApp).toHaveBeenCalledTimes(1);
    });

    // Nobody is there to complete a browser login, so scripts keep the exit code
    // they have always had rather than hanging on a confirm.
    it('should not offer a re-login under --json', async () => {
      (appService.createApp as jest.Mock).mockRejectedValue(new AuthExpiredError());

      await expect(
        createCommand({
          name: 'Test App',
          distribution: 'private',
          redirectUri: ['http://localhost:3009/auth/callback'],
          json: true,
        }),
      ).rejects.toBeInstanceOf(AuthExpiredError);
      expect(loginCommand).not.toHaveBeenCalled();
    });
  });

  it('should prompt for name when not provided', async () => {
    answerPrompts({
      name: 'Prompted App', // name prompt
      distribution: 'private', // distribution prompt
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback', // redirect URL
      another: false, // no more URLs
      scaffoldRaw: 'y',
    });

    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 4,
      name: 'Prompted App',
      client_id: 'cli-prompted',
      client_secret: 'secret',
      redirect_uris: ['http://localhost:3009/auth/callback'],
    });

    await createCommand({});

    expect(appService.createApp).toHaveBeenCalledWith({
      name: 'Prompted App',
      distribution_type: 'private',
      app_type: 'oauth.consent',
      auth: {
        scopes: ['contacts:read', 'contacts:write', 'crm:read', 'crm:write'],
        redirect_uris: ['http://localhost:3009/auth/callback'],
      },
    });
  });

  it('should throw on invalid distribution', async () => {
    // Distribution is resolved (and its flag validated) before the app-type
    // prompt, so no prompt answers are needed — queueing one here would leak
    // an unconsumed value into the next test.
    await expect(createCommand({ name: 'Test', distribution: 'invalid' })).rejects.toThrow(
      'Invalid --distribution',
    );
  });

  it('should create a public app when --distribution public is passed', async () => {
    mockOAuthCreateResponse({
      app_id: 7,
      name: 'Public App',
      client_id: 'cli-public',
      client_secret: 'secret-public',
    });

    answerPrompts({
      termsAccepted: 'y', // Developer Terms consent, asked of every public app
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback',
      another: false,
      scaffoldRaw: 'y',
    });

    await createCommand({ name: 'Public App', distribution: 'public' });

    expect(appService.createApp).toHaveBeenCalledWith({
      name: 'Public App',
      distribution_type: 'public',
      app_type: 'oauth.consent',
      auth: {
        scopes: ['contacts:read', 'contacts:write', 'crm:read', 'crm:write'],
        redirect_uris: ['http://localhost:3009/auth/callback'],
      },
    });
  });

  // ──────────── Developer Terms consent (public distribution only) ────────────
  //
  // A public app may not be created without agreement to the Brevo Developer Terms.
  // Interactively that is the y/N question (legal's wording, verbatim — pinned in
  // `__tests__/lang/en.test.ts`); non-interactively it is the `--accept-developer-terms`
  // flag, and a run with neither is refused before any prompt or network call.
  describe('Developer Terms consent for public apps', () => {
    beforeEach(() => {
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 7,
        name: 'Public App',
        client_id: 'cli-public',
        client_secret: 'secret-public',
        redirect_uris: ['https://example.com/cb'],
      });
    });

    it('asks for consent directly after the distribution is known, then proceeds on yes', async () => {
      const asked: string[] = [];
      answerPrompts(
        {
          distribution: 'public',
          termsAccepted: 'y',
          appType: 'oauth',
          redirectUrl: 'https://example.com/cb',
          another: false,
          scaffoldRaw: 'n',
        },
        asked,
      );

      await createCommand({ name: 'Public App' });

      // Directly after the distribution question — before the app type, so a decline
      // costs the caller nothing further.
      expect(asked.indexOf('termsAccepted')).toBe(asked.indexOf('distribution') + 1);

      const question = mockPrompt.mock.calls
        .flatMap((call) => call[0])
        .find((q) => q?.name === 'termsAccepted');
      expect(question.message).toBe(messages.APP_CREATE_TERMS_PROMPT + ' (y/N)');
      expect(question.default).toBe('n');

      const output = stdoutSpy.mock.calls.map((call) => String(call[0])).join('');
      expect(output).toContain(messages.APP_CREATE_TERMS_NOTICE);
      expect(output).toContain(messages.APP_CREATE_TERMS_OPENING);
      // The terms are opened automatically — reading them must cost nothing.
      expect(openBrowser).toHaveBeenCalledWith(
        'https://developers.brevo.com/docs/apps-developer-terms',
        expect.any(Function),
      );
      expect(appService.createApp).toHaveBeenCalled();
    });

    it('a failed browser open falls back to the printed link and still asks', async () => {
      // The real openBrowser can only fail asynchronously, via its error callback —
      // a synchronous throw is an implementation it cannot have (`src/lib/browser.ts`).
      (openBrowser as jest.Mock).mockImplementationOnce(
        (_url: string, onError: (err: Error) => void) => {
          onError(new Error('no browser on this box'));
        },
      );
      answerPrompts({ termsAccepted: 'n' });

      await expect(
        createCommand({ name: 'Public App', distribution: 'public' }),
      ).resolves.toBeUndefined();

      const output = stdoutSpy.mock.calls.map((call) => String(call[0])).join('');
      expect(output).toContain(messages.APP_CREATE_TERMS_OPEN_FAILED);
      expect(output).toContain(messages.APP_CREATE_TERMS_DECLINED);
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    it('never opens a browser for a private app or under --accept-developer-terms', async () => {
      answerPrompts({
        appType: 'oauth',
        redirectUrl: 'https://example.com/cb',
        another: false,
        scaffoldRaw: 'n',
      });

      await createCommand({ name: 'Private App', distribution: 'private' });
      await createCommand({
        name: 'Public App',
        distribution: 'public',
        acceptDeveloperTerms: true,
      });

      expect(openBrowser).not.toHaveBeenCalled();
    });

    it('declining cancels the create — no API call, no error, the cancel line printed', async () => {
      answerPrompts({ termsAccepted: 'n' });

      await expect(
        createCommand({ name: 'Public App', distribution: 'public' }),
      ).resolves.toBeUndefined();

      expect(appService.createApp).not.toHaveBeenCalled();
      const output = stdoutSpy.mock.calls.map((call) => String(call[0])).join('');
      expect(output).toContain(messages.APP_CREATE_TERMS_DECLINED);
    });

    it('never asks for a private app', async () => {
      const asked: string[] = [];
      answerPrompts(
        {
          appType: 'oauth',
          redirectUrl: 'https://example.com/cb',
          another: false,
          scaffoldRaw: 'n',
        },
        asked,
      );

      await createCommand({ name: 'Private App', distribution: 'private' });

      expect(asked).not.toContain('termsAccepted');
    });

    it('--accept-developer-terms is explicit consent — no question even interactively', async () => {
      const asked: string[] = [];
      answerPrompts(
        {
          appType: 'oauth',
          redirectUrl: 'https://example.com/cb',
          another: false,
          scaffoldRaw: 'n',
        },
        asked,
      );

      await createCommand({
        name: 'Public App',
        distribution: 'public',
        acceptDeveloperTerms: true,
      });

      expect(asked).not.toContain('termsAccepted');
      expect(appService.createApp).toHaveBeenCalled();
    });

    it('refuses a non-interactive public create without the flag, before any prompt or API call', async () => {
      await expect(
        createCommand({ name: 'Public App', distribution: 'public', json: true }),
      ).rejects.toThrow(/--accept-developer-terms/);

      expect(mockPrompt).not.toHaveBeenCalled();
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    it('allows a non-interactive public create with the flag, asking nothing', async () => {
      // A genuinely piped run: off a TTY the redirect URL falls back to its default
      // instead of prompting, so "asking nothing" is provable.
      Object.defineProperty(process.stdin, 'isTTY', {
        configurable: true,
        writable: true,
        value: false,
      });

      await createCommand({
        name: 'Public App',
        distribution: 'public',
        acceptDeveloperTerms: true,
        json: true,
      });

      expect(mockPrompt).not.toHaveBeenCalled();
      expect(appService.createApp).toHaveBeenCalledWith(
        expect.objectContaining({ distribution_type: 'public' }),
      );
    });
  });

  it('should reject app name with emojis via --name flag', async () => {
    await expect(createCommand({ name: 'My App 🚀', distribution: 'private' })).rejects.toThrow(
      'can only contain',
    );
  });

  it('should reject app name exceeding 48 characters via --name flag', async () => {
    const longName = 'a'.repeat(49);
    await expect(createCommand({ name: longName, distribution: 'private' })).rejects.toThrow(
      'at most 48 characters',
    );
  });

  it('should reject app name with non-Latin scripts via --name flag', async () => {
    await expect(createCommand({ name: 'アプリ名', distribution: 'private' })).rejects.toThrow(
      'can only contain',
    );
  });

  it('should accept app name with accented characters via --name flag', async () => {
    mockOAuthCreateResponse({
      app_id: 5,
      name: 'Café Résumé',
      client_id: 'cli-accent',
      client_secret: 'secret',
    });

    answerPrompts({
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback',
      another: false,
      scaffoldRaw: 'y',
    });

    await createCommand({ name: 'Café Résumé', distribution: 'private' });

    expect(appService.createApp).toHaveBeenCalledWith({
      name: 'Café Résumé',
      distribution_type: 'private',
      app_type: 'oauth.consent',
      auth: {
        scopes: ['contacts:read', 'contacts:write', 'crm:read', 'crm:write'],
        redirect_uris: ['http://localhost:3009/auth/callback'],
      },
    });
  });

  it('should collect multiple redirect URLs via interactive prompt', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 6,
      name: 'Multi URL App',
      client_id: 'cli-multi',
      client_secret: 'secret',
      redirect_uris: ['http://localhost:3009/auth/callback', 'https://myapp.com/callback'],
    });

    // The one question asked twice with different answers, hence `inOrder`.
    answerPrompts({
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback', // first URL
      anotherRaw: inOrder('y', 'n'), // add another, then stop
      nextUrl: 'https://myapp.com/callback', // second URL
      scaffoldRaw: 'y',
    });

    await createCommand({ name: 'Multi URL App', distribution: 'private' });

    expect(appService.createApp).toHaveBeenCalledWith({
      name: 'Multi URL App',
      distribution_type: 'private',
      app_type: 'oauth.consent',
      auth: {
        scopes: ['contacts:read', 'contacts:write', 'crm:read', 'crm:write'],
        redirect_uris: ['http://localhost:3009/auth/callback', 'https://myapp.com/callback'],
      },
    });
  });

  it('should skip redirect URL prompt when --redirect-uri flag is provided', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 7,
      name: 'Flag App',
      client_id: 'cli-flag',
      client_secret: 'secret',
      redirect_uris: ['https://myapp.com/callback'],
    });

    const asked: string[] = [];
    answerPrompts(
      {
        appType: 'oauth',
        oauthFlow: 'consent',
        scaffoldRaw: 'y',
      },
      asked,
    );

    await createCommand({
      name: 'Flag App',
      distribution: 'private',
      redirectUri: ['https://myapp.com/callback'],
    });

    expect(appService.createApp).toHaveBeenCalledWith({
      name: 'Flag App',
      distribution_type: 'private',
      app_type: 'oauth.consent',
      auth: {
        scopes: ['contacts:read', 'contacts:write', 'crm:read', 'crm:write'],
        redirect_uris: ['https://myapp.com/callback'],
      },
    });
    // Named rather than counted: this test is about the redirect prompts being SKIPPED,
    // and a total-call count restates that as a number that changes every time an
    // unrelated question is added to the flow (it did, when `oauthFlow` arrived).
    expect(asked).not.toContain('redirectUrl');
    expect(asked).not.toContain('anotherRaw');
  });

  it('should pass multiple --redirect-uri flags to the API', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 8,
      name: 'Multi Flag App',
      client_id: 'cli-multi-flag',
      client_secret: 'secret',
      redirect_uris: ['http://localhost:3000/cb', 'https://prod.example.com/cb'],
    });

    await createCommand({
      name: 'Multi Flag App',
      distribution: 'private',
      redirectUri: ['http://localhost:3000/cb', 'https://prod.example.com/cb'],
      json: true,
    });

    expect(appService.createApp).toHaveBeenCalledWith({
      name: 'Multi Flag App',
      distribution_type: 'private',
      app_type: 'oauth.consent',
      auth: {
        scopes: ['contacts:read', 'contacts:write', 'crm:read', 'crm:write'],
        redirect_uris: ['http://localhost:3000/cb', 'https://prod.example.com/cb'],
      },
    });
    // No prompts at all in JSON mode with all flags provided
    expect(mockPrompt).not.toHaveBeenCalled();
  });

  it('sends DEFAULT_SCOPES on create (not the legacy "all")', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 1,
      name: 'Test App',
      client_id: 'cli-123',
      client_secret: 'secret-456',
      redirect_uris: ['http://localhost:3009/auth/callback'],
    });
    answerPrompts({
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback',
      anotherRaw: 'n',
      scaffoldRaw: 'y',
    });

    await createCommand({ name: 'Test App', distribution: 'private' });

    expect(appService.createApp).toHaveBeenCalledWith(
      expect.objectContaining({
        auth: expect.objectContaining({
          scopes: ['contacts:read', 'contacts:write', 'crm:read', 'crm:write'],
        }),
      }),
    );
  });

  it('prints the scope info line in text mode', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 1,
      name: 'Test App',
      client_id: 'cli-123',
      client_secret: 'secret-456',
      redirect_uris: ['http://localhost:3009/auth/callback'],
    });
    answerPrompts({
      appType: 'oauth', // app type
      redirectUrl: 'http://localhost:3009/auth/callback',
      anotherRaw: 'n',
      scaffoldRaw: 'y',
    });

    await createCommand({ name: 'Test App', distribution: 'private' });

    const stdoutCalls = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(stdoutCalls).toContain('Default scopes');
    expect(stdoutCalls).toContain('contacts:read');
    expect(stdoutCalls).toContain('brevo app upload');
  });

  it('suppresses the scope info line under --json', async () => {
    (appService.createApp as jest.Mock).mockResolvedValue({
      app_id: 1,
      name: 'Test App',
      client_id: 'cli-123',
      client_secret: 'secret-456',
      redirect_uris: ['http://localhost:3009/auth/callback'],
    });

    await createCommand({
      name: 'Test App',
      distribution: 'private',
      redirectUri: ['http://localhost:3009/auth/callback'],
      json: true,
    });

    const stdoutCalls = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(stdoutCalls).not.toContain('Default scopes');
  });

  // ──────────────── UI apps (BEX-290) ────────────────
  // A UI app is authored entirely through the prompts — there is no `--type` or
  // per-field flag — so every test here drives inquirer.
  describe('UI apps', () => {
    const CLI_OPTIONS = { name: 'Invoice Manager', distribution: 'private' };

    /** Every question inquirer was asked, in order. */
    let askedQuestions: Array<Record<string, unknown>>;

    /**
     * The location a placement slug belongs to, e.g. `contact-details-header-menu` →
     * `contactDetails`. Every registry location is `<record>Details`, so the first two
     * slug segments are the page — which is all the test harness needs to route a
     * `placements` answer to its per-page question.
     */
    const locationOfSlug = (slug: string) => {
      const [record, details] = slug.split('-');
      return `${record}${(details ?? '').replace(/^./, (c) => c.toUpperCase())}`;
    };

    /** The question name the placement prompt for one page is asked under. */
    const placementQuestion = (location: string) => `placement:${location}`;

    /**
     * Answer the create prompts by question *name* rather than by call order, so
     * that adding or reordering a prompt can't silently shift an answer onto the
     * wrong field.
     *
     * `placement` is a harness convenience, not a question: the placement question is
     * named for its page (`placement:contactDetails`), so the slug given here is routed
     * onto that page's question. Answering a page question directly still works and
     * takes precedence.
     */
    const answerPrompts = (overrides: Record<string, unknown> = {}) => {
      const { placement, ...rest } = overrides as { placement?: string } & Record<string, unknown>;
      // A slug, not a dotted slot name: a placement is authored (and answered) by the
      // row's `surface_point_name`. See REGISTRY_ROW.
      const pickedPlacement = placement ?? 'contact-details-header-menu';
      const answers: Record<string, unknown> = {
        distribution: 'private',
        appType: 'ui',
        // The flow asks the integration type FIRST, then the page, then the placement
        // prompt on that page (single-select throughout — BEX-426).
        integrationType: 'actionLink',
        surface: locationOfSlug(pickedPlacement),
        [placementQuestion(locationOfSlug(pickedPlacement))]: pickedPlacement,
        label: 'View in CRM',
        more_info: '',
        url: 'https://example.com/brevo',
        // Only reached when a test forces the OAuth path (non-TTY / --json), but
        // kept here so those tests don't need their own mock wiring.
        redirectUrl: 'http://localhost:3009/auth/callback',
        another: false,
        scaffoldRaw: 'n',
        ...rest,
      };
      mockPrompt.mockImplementation((questions: Array<Record<string, unknown>>) => {
        const question = questions[0] ?? {};
        askedQuestions.push(question);
        const name = String(question.name ?? '');
        return Promise.resolve(name in answers ? { [name]: answers[name] } : {});
      });
    };

    const questionNamed = (name: string) => askedQuestions.find((q) => q.name === name);
    /** Every placement prompt asked, in the order the pages were prompted for. */
    const placementQuestions = () =>
      askedQuestions.filter((q) => String(q.name).startsWith('placement:'));

    // The context field names the platform's registry actually allows. Nothing else is a
    // real name, so nothing else appears in a fixture.
    const DEFAULT_CONTEXT = ['recordId', 'recordName', 'accountId', 'locale'];

    /** camelCase → kebab-case, mirroring how the registry's slugs are seeded. */
    const kebab = (value: string) => value.replaceAll(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

    /**
     * One registry row in the BEX-361 wire shape, using the registry's own column names.
     * `default_context_field` is present by default because every seeded production row
     * carries it — it is what each authored entry's `context` is seeded from.
     *
     * The two identities are deliberately DIFFERENT strings, as they are in the seeded
     * registry: `extension_point_name` is the dotted `extension_point_name`
     * (`contactDetails.headerMenu.action`), `surface_point_name` the kebab-case slug
     * (`contact-details-header-menu`). Only the slug is authorable — a fixture that made
     * them equal would pass whichever one the code picked.
     *
     * Note the row's slug column and the authored entry key are now the SAME word
     * (`surface_point_name`), which is the point of that rename — but the row's OTHER
     * field is still called `extension_point_name`, so the two spellings remain live here and
     * an assertion that reads the wrong one still passes for the wrong reason.
     */
    const REGISTRY_ROW = (
      location: string,
      section: string,
      component: string,
      extra: Record<string, unknown> = {},
    ) => ({
      extension_point_name: `${location}.${section}.${component}`,
      location_name: location,
      section_name: section,
      component_type: component,
      surface_point_name: `${kebab(location)}-${kebab(section)}`,
      extension_type_list: ['actionLink', 'iframeExtension'],
      default_context_field: DEFAULT_CONTEXT,
      allowed_context_field: [...DEFAULT_CONTEXT, 'userId'],
      status: 'active',
      ...extra,
    });

    const FULL_REGISTRY = ['contactDetails', 'companyDetails', 'dealDetails'].flatMap(
      (location) => [
        REGISTRY_ROW(location, 'headerMenu', 'action'),
        REGISTRY_ROW(location, 'overviewMain', 'widget'),
        REGISTRY_ROW(location, 'overviewSidebar', 'widget'),
        REGISTRY_ROW(location, 'overviewAttributes', 'widget'),
      ],
    );

    /**
     * Point BOTH registry reads at one set of rows: the record pages come from
     * `surface-points/locations` and the placements from `surface-points?location=<csv>`, so
     * a test that stubbed only the rows would leave the page prompt with nothing to offer.
     *
     * `locations` is passed explicitly only where the rows can't imply it — a row with no
     * `location_name` column (the backfill cases) still belongs to a page the real endpoint
     * would have listed.
     */
    const registryHas = (
      rows: Array<Record<string, unknown>>,
      locations?: readonly string[],
    ): void => {
      (appService.fetchSurfacePoints as jest.Mock).mockResolvedValue(rows);
      (appService.fetchSurfacePointLocations as jest.Mock).mockResolvedValue(
        locations ?? [
          ...new Set(rows.map((row) => String(row.location_name ?? '')).filter(Boolean)),
        ],
      );
    };

    beforeEach(() => {
      askedQuestions = [];
      registryHas(FULL_REGISTRY);
      // No credential fields: a UI app sends no `auth` block on create and the
      // server returns none. The fixture used to carry an OAuth client ID and
      // secret, which made every assertion below run against a response shape the
      // platform never produces for this app type.
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 42,
        name: 'Invoice Manager',
      });
      answerPrompts();
    });

    const collectedUiApp = () => (fetchAppContext as jest.Mock).mock.calls[0][2];
    /** Just the slot names of the collected block, for the placement assertions. */
    const surfacePointNames = () =>
      collectedUiApp().surface_point_list.map(
        (entry: { surface_point_name: string }) => entry.surface_point_name,
      );
    /** Values of a checkbox/list question's choices, skipping inquirer Separators. */
    const choiceValuesOf = (name: string) =>
      ((questionNamed(name)?.choices ?? []) as Array<{ value?: string; type?: string }>)
        .filter((choice) => choice.type !== 'separator' && choice.value !== undefined)
        .map((choice) => choice.value);

    // Labels, not values — `indentChoices` pads them, so callers trim.
    const choiceNamesOf = (name: string) =>
      ((questionNamed(name)?.choices ?? []) as Array<{ name?: string; type?: string }>)
        .filter((choice) => choice.type !== 'separator' && choice.name !== undefined)
        .map((choice) => String(choice.name));

    // A UI app has no OAuth block (`auth: {}` in its config) — the whole
    // auth key is omitted from the wire entirely, not sent empty.
    it('omits the auth block from the create payload', async () => {
      await createCommand(CLI_OPTIONS);

      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(payload).not.toHaveProperty('auth');
    });

    // The regression this guards: resolveRedirectUrls falls back to
    // http://localhost:3009/auth/callback, which would silently register an OAuth
    // redirect URL on an app that has no OAuth flow.
    it('never prompts for or defaults a redirect URL', async () => {
      await createCommand(CLI_OPTIONS);

      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(JSON.stringify(payload)).not.toContain('localhost:3009');
      expect(questionNamed('redirectUrl')).toBeUndefined();
    });

    // The block travels on create as well as on upload, under the same `ui_app`
    // key. It is what tells the create endpoint the absent `auth` block is
    // deliberate — without it the endpoint reads a UI app as an OAuth app that
    // forgot its callbacks and answers 400 `redirect_uris is required`.
    it('sends the ui_app block to POST /apps, under the ui_app key', async () => {
      await createCommand(CLI_OPTIONS);

      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      // Never the earlier `snapshot` spelling — the platform rejected that key.
      expect(payload).not.toHaveProperty('snapshot');
      expect(payload.ui_app).toEqual({
        extension_type: 'actionLink',
        surface_point_list: [
          {
            surface_point_name: 'contact-details-header-menu',
            context: DEFAULT_CONTEXT,
            label: 'View in CRM',
            redirect_link: 'https://example.com/brevo',
          },
        ],
      });
    });

    // The create body and the block written to app-config.json are the same
    // object, so a partner's file can never disagree with what the app was
    // registered as.
    it('sends the same block it collected and writes to app-config.json', async () => {
      await createCommand(CLI_OPTIONS);

      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(payload.ui_app).toEqual(collectedUiApp());
    });

    // Field names and casing must match the platform's stored app snapshot exactly — keys
    // are snake_case, `extension_type` VALUES stay camelCase per BEX-350 — and each
    // placement carries its own seeded context AND its own CTA fields (BEX-426): the
    // label and destination live on the entry, not at the block root.
    it('builds the ui_app shape the platform consumes', async () => {
      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp()).toEqual({
        extension_type: 'actionLink',
        surface_point_list: [
          {
            surface_point_name: 'contact-details-header-menu',
            context: DEFAULT_CONTEXT,
            label: 'View in CRM',
            redirect_link: 'https://example.com/brevo',
          },
        ],
      });
    });

    // ──────── Prompt order (the BEX-290 reorder) ────────

    it('asks the integration type first, before any placement prompt', async () => {
      await createCommand(CLI_OPTIONS);

      const order = askedQuestions.map((q) => String(q.name));
      expect(order.indexOf('integrationType')).toBeLessThan(order.indexOf('surface'));
      expect(order.indexOf('surface')).toBeLessThan(order.indexOf('placement:contactDetails'));
      expect(order.indexOf('placement:contactDetails')).toBeLessThan(order.indexOf('label'));
      expect(order.indexOf('label')).toBeLessThan(order.indexOf('more_info'));
      expect(order.indexOf('more_info')).toBeLessThan(order.indexOf('url'));
    });

    // Kind is a property of a slot, not a question — a partner picking "Header menu" has
    // already said they want a menu entry. Asking it up front also made cards and menu
    // entries mutually exclusive within one app, which the platform does not require.
    // Record context is seeded from the registry, so it is not asked either.
    it.each([['kind'], ['places'], ['context']])('no longer asks the %s question', async (name) => {
      await createCommand(CLI_OPTIONS);

      expect(questionNamed(name)).toBeUndefined();
    });

    // The iframe-extension launch: Iframe is back in the prompt (it was removed
    // 2026-08-19 while authoring wasn't ready), enabled rather than shown as a disabled
    // "coming soon" entry — on a PRIVATE app.
    it('offers Link and Iframe, both enabled, on a private app', async () => {
      await createCommand(CLI_OPTIONS);

      const question = questionNamed('integrationType');
      expect(question).toBeDefined();
      const choices = (question?.choices ?? []) as Array<{ value?: string; disabled?: unknown }>;
      const link = choices.find((c) => c.value === 'actionLink');
      const iframe = choices.find((c) => c.value === 'iframeExtension');
      expect(link).toBeDefined();
      expect(link?.disabled).toBeUndefined();
      expect(iframe).toBeDefined();
      expect(iframe?.disabled).toBeUndefined();
      expect(collectedUiApp().extension_type).toBe('actionLink');
    });

    // Iframe extensions are private-only (v1). The choice is HIDDEN on a public app, not
    // disabled: a disabled entry would advertise a combination the CLI validator and the
    // platform both refuse. (Public distribution is itself preview-gated, which jest's
    // setup enables — see jest.setup.js.)
    it('hides the Iframe choice on a public app', async () => {
      await createCommand({
        name: 'Invoice Manager',
        distribution: 'public',
        acceptDeveloperTerms: true,
      });

      const question = questionNamed('integrationType');
      expect(question).toBeDefined();
      const choices = (question?.choices ?? []) as Array<{ value?: string }>;
      expect(choices.find((c) => c.value === 'actionLink')).toBeDefined();
      expect(choices.find((c) => c.value === 'iframeExtension')).toBeUndefined();
    });

    // Iframe extensions are preview-gated (BEX-459) — bo-be gates authoring per account
    // and the flag is off for most partners, so a published build must not offer
    // the choice at all. jest runs as a PREVIEW build (jest.setup.js), so this is the one
    // place that flips the global to prove the published build hides it. The prompt is
    // still asked, with Link alone: the user is told what they are getting, same as every
    // other gated choice.
    it('hides the Iframe choice on a published build, even on a private app', async () => {
      globalThis.__BREVO_PREVIEW__ = false;
      try {
        await createCommand(CLI_OPTIONS);
      } finally {
        globalThis.__BREVO_PREVIEW__ = true;
      }

      const question = questionNamed('integrationType');
      expect(question).toBeDefined();
      const choices = (question?.choices ?? []) as Array<{ value?: string }>;
      expect(choices.find((c) => c.value === 'actionLink')).toBeDefined();
      expect(choices.find((c) => c.value === 'iframeExtension')).toBeUndefined();
      expect(collectedUiApp().extension_type).toBe('actionLink');
    });

    // The Iframe branch: same five questions, but the URL answer lands in
    // `iframe_href` — never `redirect_link`, which the platform refuses on an
    // iframeExtension entry — and both registry reads narrow by the chosen type.
    it('authors iframe_href, not redirect_link, when Iframe is chosen', async () => {
      answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });

      await createCommand(CLI_OPTIONS);

      expect(appService.fetchSurfacePointLocations).toHaveBeenCalledWith('iframeExtension');
      expect(appService.fetchSurfacePoints).toHaveBeenCalledWith(
        ['contactDetails'],
        'iframeExtension',
      );
      const uiApp = collectedUiApp();
      expect(uiApp.extension_type).toBe('iframeExtension');
      expect(uiApp.surface_point_list).toHaveLength(1);
      const entry = uiApp.surface_point_list[0];
      expect(entry.iframe_href).toBe('https://example.com/embed');
      expect(entry).not.toHaveProperty('redirect_link');
      expect(entry).not.toHaveProperty('link_target');
    });

    // The kit appends record context to a redirect_link only; an iframe page gets it from
    // the embed token (UI kit BEX-709). So the box prints no example URL for an iframe
    // entry even though the slot seeds a context, and the checklist points at the token.
    it('prints no example context URL for an iframe entry, and points at the embed token', async () => {
      answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });

      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list[0].context?.length).toBeGreaterThan(0);
      const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(output).not.toContain('https://example.com/embed?');
      expect(output).not.toContain(messages.APP_CREATE_UI_BOX_EXAMPLE_URL_LABEL);
      expect(output).toContain('Brevo puts no record context in the iframe URL');
      expect(output).not.toMatch(/query param/i);
    });

    // ──────── Iframe permissions (BEX-498) ────────
    // The registry row carries `metadata.sandbox = { default, allowed }`; the CLI only
    // offers what the row lists and composes `<default> <chosen>`. None chosen writes
    // nothing, and a row with no metadata (an older bo-be) never produces the question.
    describe('iframe sandbox question', () => {
      const SANDBOX_META = {
        sandbox: {
          default: 'allow-scripts allow-same-origin',
          allowed: [
            'allow-scripts',
            'allow-same-origin',
            'allow-forms',
            'allow-popups',
            'allow-downloads',
          ],
        },
      };
      const IFRAME_ANSWERS = {
        integrationType: 'iframeExtension',
        url: 'https://example.com/embed',
      } as const;
      const withSandboxRow = () =>
        registryHas([
          REGISTRY_ROW('contactDetails', 'headerMenu', 'action', { metadata: SANDBOX_META }),
        ]);

      const checkedState = () =>
        (
          (questionNamed('sandbox')?.choices ?? []) as Array<{ value?: string; checked?: boolean }>
        ).map((c) => [c.value, Boolean(c.checked)]);

      it('offers every allowed token, with the platform default pre-ticked', async () => {
        withSandboxRow();
        answerPrompts({ ...IFRAME_ANSWERS, sandbox: [] });

        await createCommand(CLI_OPTIONS);

        const question = questionNamed('sandbox');
        expect(question?.type).toBe('checkbox');
        expect(question?.message).toBe('Does your page need extra iframe permissions?');
        expect(checkedState()).toEqual([
          ['allow-scripts', true],
          ['allow-same-origin', true],
          ['allow-forms', false],
          ['allow-popups', false],
          ['allow-downloads', false],
        ]);
      });

      it('also pre-ticks allow-same-origin for a private app when it is not in the default', async () => {
        registryHas([
          REGISTRY_ROW('contactDetails', 'headerMenu', 'action', {
            metadata: {
              sandbox: {
                default: 'allow-scripts allow-forms allow-popups',
                allowed: ['allow-same-origin', 'allow-downloads', 'allow-modals'],
              },
            },
          }),
        ]);
        answerPrompts({
          ...IFRAME_ANSWERS,
          sandbox: ['allow-scripts', 'allow-forms', 'allow-popups', 'allow-same-origin'],
        });

        await createCommand(CLI_OPTIONS);

        expect(checkedState()).toEqual([
          ['allow-scripts', true],
          ['allow-forms', true],
          ['allow-popups', true],
          ['allow-same-origin', true],
          ['allow-downloads', false],
          ['allow-modals', false],
        ]);
        expect(collectedUiApp().surface_point_list[0].sandbox).toBe(
          'allow-scripts allow-forms allow-popups allow-same-origin',
        );
      });

      it('writes sandbox "" (a locked frame) when every box is unticked', async () => {
        withSandboxRow();
        answerPrompts({ ...IFRAME_ANSWERS, sandbox: [] });

        await createCommand(CLI_OPTIONS);

        expect(collectedUiApp().surface_point_list[0].sandbox).toBe('');
        expect(collectedUiApp()).not.toHaveProperty('sandbox');
      });

      it('writes no sandbox when the selection is exactly the platform default', async () => {
        withSandboxRow();
        answerPrompts({ ...IFRAME_ANSWERS, sandbox: ['allow-scripts', 'allow-same-origin'] });

        await createCommand(CLI_OPTIONS);

        expect(collectedUiApp().surface_point_list[0]).not.toHaveProperty('sandbox');
      });

      it('writes the chosen tokens in menu order', async () => {
        withSandboxRow();
        answerPrompts({
          ...IFRAME_ANSWERS,
          sandbox: ['allow-downloads', 'allow-forms', 'allow-scripts', 'allow-same-origin'],
        });

        await createCommand(CLI_OPTIONS);

        expect(collectedUiApp().surface_point_list[0].sandbox).toBe(
          'allow-scripts allow-same-origin allow-forms allow-downloads',
        );
      });

      it('sends the chosen sandbox on the create payload', async () => {
        withSandboxRow();
        answerPrompts({
          ...IFRAME_ANSWERS,
          sandbox: ['allow-scripts', 'allow-same-origin', 'allow-popups'],
        });

        await createCommand(CLI_OPTIONS);

        const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
        expect(payload.ui_app.surface_point_list[0].sandbox).toBe(
          'allow-scripts allow-same-origin allow-popups',
        );
        expect(payload.ui_app).not.toHaveProperty('sandbox');
      });

      it('drops a chosen token the registry did not offer (leaving nothing ticked: "")', async () => {
        withSandboxRow();
        answerPrompts({ ...IFRAME_ANSWERS, sandbox: ['allow-top-navigation'] });

        await createCommand(CLI_OPTIONS);

        expect(collectedUiApp().surface_point_list[0].sandbox).toBe('');
      });

      it('does not ask when the row carries no sandbox metadata (an older bo-be)', async () => {
        registryHas([REGISTRY_ROW('contactDetails', 'headerMenu', 'action')]);
        answerPrompts(IFRAME_ANSWERS);

        await createCommand(CLI_OPTIONS);

        expect(questionNamed('sandbox')).toBeUndefined();
        expect(collectedUiApp().surface_point_list[0]).not.toHaveProperty('sandbox');
      });

      it.each([
        ['allowed is not a list', { default: 'allow-scripts', allowed: 'allow-forms' }],
        ['the default is malformed', { default: 'scripts', allowed: ['allow-forms'] }],
        [
          'the allowed list adds nothing to the default',
          {
            default: 'allow-scripts',
            allowed: ['allow-scripts'],
          },
        ],
        [
          'allowed holds only malformed tokens',
          { default: 'allow-scripts', allowed: ['Forms', 7] },
        ],
      ])('does not ask when %s', async (_label, sandbox) => {
        registryHas([
          REGISTRY_ROW('contactDetails', 'headerMenu', 'action', { metadata: { sandbox } }),
        ]);
        answerPrompts(IFRAME_ANSWERS);

        await createCommand(CLI_OPTIONS);

        expect(questionNamed('sandbox')).toBeUndefined();
      });

      it('never asks for a Link, even when the row offers a policy', async () => {
        withSandboxRow();

        await createCommand(CLI_OPTIONS);

        expect(questionNamed('sandbox')).toBeUndefined();
        expect(collectedUiApp().surface_point_list[0]).not.toHaveProperty('sandbox');
      });

      it('never asks on a public app', async () => {
        withSandboxRow();
        answerPrompts({ ...IFRAME_ANSWERS, distribution: 'public' });

        await createCommand({
          name: 'Invoice Manager',
          distribution: 'public',
          acceptDeveloperTerms: true,
        }).catch(() => undefined);

        expect(questionNamed('sandbox')).toBeUndefined();
      });

      it('never asks on a published build', async () => {
        withSandboxRow();
        answerPrompts(IFRAME_ANSWERS);

        globalThis.__BREVO_PREVIEW__ = false;
        try {
          await createCommand(CLI_OPTIONS);
        } finally {
          globalThis.__BREVO_PREVIEW__ = true;
        }

        expect(questionNamed('sandbox')).toBeUndefined();
      });

      it('never prompts under --json (a UI app cannot be authored there)', async () => {
        withSandboxRow();

        await createCommand({ ...CLI_OPTIONS, json: true });

        expect(questionNamed('sandbox')).toBeUndefined();
        const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
        expect(payload).not.toHaveProperty('ui_app');
      });
    });

    // Framing/CSP checklist (BEX-498): a second box after the created-app box, iframe only.
    describe('framing checklist', () => {
      const printed = () => stdoutSpy.mock.calls.map((c: [string]) => c[0]).join('');

      it('prints the checklist after creating an iframe app in text mode', async () => {
        answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });

        await createCommand(CLI_OPTIONS);

        const out = printed();
        expect(out).toContain(messages.APP_IFRAME_CHECKLIST_TITLE);
        expect(out).toContain('X-Frame-Options: DENY or SAMEORIGIN');
        expect(out).toContain('frame-ancestors');
        expect(out).toContain('absolute https:// URL');
        expect(out).toContain('third-party cookies');
        expect(out).toContain('iframe sandbox');
      });

      it('does not print the checklist for an action link', async () => {
        await createCommand(CLI_OPTIONS);

        expect(printed()).not.toContain(messages.APP_IFRAME_CHECKLIST_TITLE);
      });

      it('does not print the checklist under --json', async () => {
        await createCommand({ ...CLI_OPTIONS, json: true });

        expect(printed()).not.toContain(messages.APP_IFRAME_CHECKLIST_TITLE);
      });

      it('does not print the checklist on a published build', async () => {
        answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });
        globalThis.__BREVO_PREVIEW__ = false;
        try {
          await createCommand(CLI_OPTIONS);
        } finally {
          globalThis.__BREVO_PREVIEW__ = true;
        }

        expect(printed()).not.toContain('Before your iframe renders');
      });
    });

    // Inline cards: the layout question is asked only for an Iframe on a WIDGET slot, and
    // BOTH answers are written — the entry states how it presents rather than leaving a
    // reader of app-config.json to know what an absent `layout` falls back to.
    it('asks the layout question for an iframe widget placement and writes inline', async () => {
      answerPrompts({
        integrationType: 'iframeExtension',
        placement: 'contact-details-overview-main',
        url: 'https://example.com/embed',
        layout: 'inline',
      });

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('layout')).toBeDefined();
      expect(collectedUiApp().surface_point_list[0].layout).toBe('inline');
    });

    // An action slot's menu entry takes no layout AT ALL — the platform refuses the field
    // there — so this is the one case that still writes nothing, and it is absence for a
    // different reason than a default answer.
    it('skips the layout question on an action slot, which takes no layout', async () => {
      answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('layout')).toBeUndefined();
      expect(collectedUiApp().surface_point_list[0]).not.toHaveProperty('layout');
    });

    it('writes layout "modal" when the widget answer is modal (the default)', async () => {
      answerPrompts({
        integrationType: 'iframeExtension',
        placement: 'contact-details-overview-main',
        url: 'https://example.com/embed',
        layout: 'modal',
      });

      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list[0].layout).toBe('modal');
    });

    // Modal size is gated DIFFERENTLY from layout, and the difference is the point: layout
    // is widget-only (an action slot's menu entry has one presentation), while a modal
    // size applies to every iframe entry that actually opens a modal — which includes that
    // menu entry, and excludes a widget card answered `inline`.
    it('asks the modal size on an action slot, which opens a modal by definition', async () => {
      answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('layout')).toBeUndefined();
      expect(questionNamed('modalSize')).toBeDefined();
    });

    it('asks the modal size on a widget slot answered modal', async () => {
      answerPrompts({
        integrationType: 'iframeExtension',
        placement: 'contact-details-overview-main',
        url: 'https://example.com/embed',
        layout: 'modal',
        modalSize: 'small',
      });

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('modalSize')).toBeDefined();
      expect(collectedUiApp().surface_point_list[0].modal_size).toBe('small');
    });

    // An inline card embeds the page and opens nothing, so a size here would size nothing.
    it('skips the modal size when the widget layout answer is inline', async () => {
      answerPrompts({
        integrationType: 'iframeExtension',
        placement: 'contact-details-overview-main',
        url: 'https://example.com/embed',
        layout: 'inline',
      });

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('modalSize')).toBeUndefined();
      expect(collectedUiApp().surface_point_list[0]).not.toHaveProperty('modal_size');
    });

    it('never asks the modal size for a Link', async () => {
      await createCommand(CLI_OPTIONS);

      expect(questionNamed('modalSize')).toBeUndefined();
      expect(collectedUiApp().surface_point_list[0]).not.toHaveProperty('modal_size');
    });

    // Large is the default and IS written, the same contract the layout question has: the
    // entry records the size it opens at rather than implying it by omission. The prompt
    // pre-SELECTS it rather than listing it first, so a bare Enter still lands there.
    it('writes the default modal size, which is pre-selected', async () => {
      answerPrompts({
        integrationType: 'iframeExtension',
        url: 'https://example.com/embed',
        modalSize: 'large',
      });

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('modalSize')?.default).toBe('large');
      expect(collectedUiApp().surface_point_list[0].modal_size).toBe('large');
    });

    // ──────── The inline card height (BEX-461) ────────
    // The narrowest of the three presentation questions: asked for an `inline` iframe and
    // nothing else, because that is the one card that IS the embedded page. Its pre-fill
    // comes from the registry row, never from a constant here — the slot owns its default
    // card size the same way it owns its context allow-list.

    const INLINE = {
      integrationType: 'iframeExtension',
      placement: 'contact-details-overview-main',
      layout: 'inline',
      url: 'https://example.com/embed',
    } as const;

    const WIDGET_ROW = (extra: Record<string, unknown> = {}) => [
      REGISTRY_ROW('contactDetails', 'overviewMain', 'widget', extra),
    ];

    it('asks for the card height on an inline iframe and writes the answer', async () => {
      registryHas(WIDGET_ROW({ default_size: { height: '100px' } }));
      answerPrompts({ ...INLINE, cardHeight: '300px' });

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('cardHeight')).toBeDefined();
      expect(collectedUiApp().surface_point_list[0].size).toEqual({ height: '300px' });
    });

    // The pre-fill is the SLOT's answer, served by the surface-points read. A CLI-side
    // default would be a second source of truth for a value the registry already declares
    // per slot — the same mistake a local copy of the slot names would be.
    it('pre-fills the height from the row default_size, not from a local constant', async () => {
      registryHas(WIDGET_ROW({ default_size: { height: '100px' } }));
      answerPrompts(INLINE);

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('cardHeight')?.default).toBe('100px');
    });

    // Blank is a real answer, not an omission: the registry seed is the platform's own
    // height, so an Enter through the question writes exactly what an unprompted flow
    // would have written.
    it('keeps the registry seed when the answer is blank', async () => {
      registryHas(WIDGET_ROW({ default_size: { height: '100px' } }));
      answerPrompts({ ...INLINE, cardHeight: '   ' });

      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list[0].size).toEqual({ height: '100px' });
    });

    // One axis was asked about, so one axis is overridden. A width the slot declared is
    // column geometry the partner never answered a question about.
    it('overrides only the height, keeping a seeded width', async () => {
      registryHas(WIDGET_ROW({ default_size: { width: '280px', height: '100px' } }));
      answerPrompts({ ...INLINE, cardHeight: '300px' });

      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list[0].size).toEqual({
        width: '280px',
        height: '300px',
      });
    });

    // A slot with no declared default still gets the question — the prompt's own example
    // carries the grammar — and an answer is the entry's whole size.
    it('asks with no pre-fill when the row declares no default size', async () => {
      registryHas(WIDGET_ROW());
      answerPrompts({ ...INLINE, cardHeight: '300px' });

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('cardHeight')?.default).toBeUndefined();
      expect(collectedUiApp().surface_point_list[0].size).toEqual({ height: '300px' });
    });

    // A server predating the field, or echoing an unexpected shape, must not seat a value
    // in the answer box that this prompt's own validator then refuses — a dead end the
    // partner can only escape by retyping the field.
    it('does not pre-fill — or seed — a default_size the grammar refuses', async () => {
      registryHas(WIDGET_ROW({ default_size: { height: '100' } }));
      answerPrompts(INLINE);

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('cardHeight')?.default).toBeUndefined();
      // And it must not reach the entry either: a unit-less seed authored a block
      // `validateUiApp` refuses one call later, in the flow that wrote it.
      expect(collectedUiApp().surface_point_list[0]).not.toHaveProperty('size');
    });

    // The prompt judges an answer with the validator `app upload` runs on the file, so an
    // accepted answer is one the block it lands in survives.
    it('validates the answer with the authored-size grammar', async () => {
      registryHas(WIDGET_ROW());
      answerPrompts(INLINE);

      await createCommand(CLI_OPTIONS);

      const validate = questionNamed('cardHeight')?.validate as (v: string) => true | string;
      expect(validate('300px')).toBe(true);
      expect(validate('50%')).toBe(true);
      expect(validate('')).toBe(true);
      expect(validate('300')).toMatch(/px or % unit/);
      expect(validate('150%')).toMatch(/between 1% and 100%/);
    });

    // The three questions gate on three different sets, and this is the tightest: a modal
    // is sized by `modal_size`, an action slot renders no card, and a Link's card shows a
    // CTA rather than a page. Only the inline card is the page itself.
    it('is not asked for a modal layout, an action slot or a Link', async () => {
      registryHas(WIDGET_ROW({ default_size: { height: '100px' } }));
      answerPrompts({ ...INLINE, layout: 'modal' });
      await createCommand(CLI_OPTIONS);
      expect(questionNamed('cardHeight')).toBeUndefined();

      askedQuestions = [];
      registryHas(FULL_REGISTRY);
      answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });
      await createCommand(CLI_OPTIONS);
      expect(questionNamed('cardHeight')).toBeUndefined();

      askedQuestions = [];
      answerPrompts({ placement: 'contact-details-overview-main' });
      await createCommand(CLI_OPTIONS);
      expect(questionNamed('cardHeight')).toBeUndefined();
    });

    // One URL question either way, but the wording must say what actually happens to the
    // page: a Link opens in a new tab, an Iframe is embedded in a modal inside Brevo.
    it('asks the iframe-specific URL question on the Iframe branch', async () => {
      answerPrompts({ integrationType: 'iframeExtension' });

      await createCommand(CLI_OPTIONS);

      const question = questionNamed('url');
      expect(String(question?.message)).toContain('Iframe URL');
    });

    // The platform's per-account Unleash rollout gate on iframe-extension authoring
    // (`app-store-bo-be-iframe-extension`). The prompt offers Iframe on every private
    // app — it has no way to know the flag's state — so a client without it enabled
    // only finds out here, from the server's own 400.
    describe('iframe extensions disabled by the platform feature flag', () => {
      const SERVER_MESSAGE =
        'ui_app.extension_type "iframeExtension" is not enabled for this client (feature flag "app-store-bo-be-iframe-extension")';
      const rejection = (): ApiError =>
        new ApiError(SERVER_MESSAGE, 400, undefined, 'invalid_parameter');

      it('explains the refusal and suggests Link or asking Brevo to enable it', async () => {
        answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });
        (appService.createApp as jest.Mock).mockRejectedValue(rejection());

        const err: Error = await createCommand(CLI_OPTIONS).then(
          () => {
            throw new Error('expected the create to be refused');
          },
          (e: Error) => e,
        );
        expect(err.message).toMatch(/can't create iframe extensions yet/i);
        expect(err.message).toMatch(/choose Link instead/i);
      });

      it("quotes the server's own sentence so a different 400 cannot hide behind it", async () => {
        answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });
        (appService.createApp as jest.Mock).mockRejectedValue(rejection());

        await expect(createCommand(CLI_OPTIONS)).rejects.toThrow(
          /app-store-bo-be-iframe-extension/,
        );
      });

      // Guard against the CLI growing a local mirror of the flag — the same reasoning
      // as the public-apps refusal test of the same name: the flag is per-account, so
      // a local guard would be wrong rather than merely stale, and the create must
      // always reach the server.
      it('does not pre-empt the server — an Iframe create is still attempted', async () => {
        answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });

        await createCommand(CLI_OPTIONS);

        expect(appService.createApp).toHaveBeenCalled();
      });

      it('leaves an unrelated 400 on an Iframe create alone', async () => {
        answerPrompts({ integrationType: 'iframeExtension', url: 'https://example.com/embed' });
        (appService.createApp as jest.Mock).mockRejectedValue(
          new ApiError('logo_uri must be a valid https URL', 400, undefined, 'invalid_parameter'),
        );

        await expect(createCommand(CLI_OPTIONS)).rejects.toThrow(
          'logo_uri must be a valid https URL',
        );
      });
    });

    // ──────── The two registry reads ────────
    // Different questions, not the same call twice: the pages come from the registry's own
    // location list, so no run pulls every row just to learn that three pages exist.

    it('reads the pages from the locations endpoint, then the picked page by location', async () => {
      answerPrompts({ placement: 'deal-details-header-menu' });

      await createCommand(CLI_OPTIONS);

      expect(appService.fetchSurfacePointLocations).toHaveBeenCalledTimes(1);
      // Both reads narrow by the chosen extension type (BEX-422): the pages offered and the
      // rows fetched are only the ones enabled for it.
      expect(appService.fetchSurfacePointLocations).toHaveBeenCalledWith('actionLink');
      expect(appService.fetchSurfacePoints).toHaveBeenCalledTimes(1);
      expect(appService.fetchSurfacePoints).toHaveBeenCalledWith(['dealDetails'], 'actionLink');
    });

    // The page choices are the locations endpoint's answer, not a reduction of the rows:
    // here the row fixture covers three pages and only the two listed ones are offered.
    // They are also offered VERBATIM — no friendly renaming, so what's on screen is what
    // the API said and what the row read is narrowed by.
    it('offers exactly the pages the locations endpoint lists, verbatim', async () => {
      (appService.fetchSurfacePointLocations as jest.Mock).mockResolvedValue([
        'contactDetails',
        'dealDetails',
      ]);

      await createCommand(CLI_OPTIONS);

      expect(choiceValuesOf('surface')).toEqual(['contactDetails', 'dealDetails']);
      expect(choiceNamesOf('surface').map((name) => name.trim())).toEqual([
        'contactDetails',
        'dealDetails',
      ]);
    });

    // Single-select (BEX-426): the flow authors one placement, so the page question is a
    // `list`, not the old checkbox. More placements are hand-authored in app-config.json.
    it('asks for ONE record page, as a single-select list', async () => {
      await createCommand(CLI_OPTIONS);

      const surface = questionNamed('surface');
      expect(surface).toBeDefined();
      expect(surface?.type).toBe('list');
      // No page is pre-selected: the pages are the registry's answer, so the CLI
      // nominating one of them would put a choice on screen that nothing on the
      // platform made.
      expect(surface?.default).toBeUndefined();
    });

    // The narrowed read is now the only row read, so a filter an early build doesn't
    // implement must not be fatal: it is retried unfiltered and narrowed locally. Aborting
    // would throw away the page answer the partner just gave and cannot be re-asked for.
    it('retries unfiltered when the narrowed row read fails', async () => {
      (appService.fetchSurfacePoints as jest.Mock)
        .mockRejectedValueOnce(new ApiError('no location filter here', 400))
        .mockResolvedValueOnce(FULL_REGISTRY);

      await createCommand(CLI_OPTIONS);

      expect(appService.fetchSurfacePoints).toHaveBeenNthCalledWith(
        1,
        ['contactDetails'],
        'actionLink',
      );
      // The retry drops BOTH filters — location and extension_type — so a build that 400s
      // on either parameter is absorbed the same way; the rows are re-narrowed locally.
      expect(appService.fetchSurfacePoints).toHaveBeenNthCalledWith(2, undefined, undefined);
      expect(surfacePointNames()).toEqual(['contact-details-header-menu']);
    });

    it('retries unfiltered when the narrowed row read comes back empty', async () => {
      (appService.fetchSurfacePoints as jest.Mock)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(FULL_REGISTRY);

      await createCommand(CLI_OPTIONS);

      expect(surfacePointNames()).toEqual(['contact-details-header-menu']);
    });

    // A real early-build behaviour: the endpoint mis-handles the `location` filter and
    // answers rows for a different page. The unfiltered retry recovers the picked page,
    // so the partner gets the placement they asked for instead of an error on a page
    // they can see exists.
    it('retries unfiltered when the narrowed read misses the picked page', async () => {
      answerPrompts({ placement: 'deal-details-header-menu' });
      (appService.fetchSurfacePoints as jest.Mock)
        .mockResolvedValueOnce([REGISTRY_ROW('contactDetails', 'headerMenu', 'action')])
        .mockResolvedValueOnce(FULL_REGISTRY);

      await createCommand(CLI_OPTIONS);

      expect(appService.fetchSurfacePoints).toHaveBeenCalledTimes(2);
      expect(surfacePointNames()).toEqual(['deal-details-header-menu']);
    });

    it('aborts when both the narrowed and the unfiltered row read fail', async () => {
      (appService.fetchSurfacePoints as jest.Mock).mockRejectedValue(new ApiError('down', 500));

      await expect(createCommand(CLI_OPTIONS)).rejects.toThrow(
        /could not load the available placements/i,
      );
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    // ──────── The placement prompt on the picked page ────────

    it('asks one placement prompt, listing only the picked page', async () => {
      answerPrompts({ placement: 'deal-details-overview-main' });

      await createCommand(CLI_OPTIONS);

      expect(placementQuestions().map((q) => q.name)).toEqual(['placement:dealDetails']);
      // Four placements on the page, and the prompt offers no other page's rows.
      expect(choiceValuesOf('placement:dealDetails')).toEqual([
        'deal-details-header-menu',
        'deal-details-overview-main',
        'deal-details-overview-sidebar',
        'deal-details-overview-attributes',
      ]);
    });

    // One spot per page is the authoring model, and a single-select prompt is what makes
    // it structural: there is no answer that puts two placements on one page.
    it('offers the page placements as a single-select list', async () => {
      await createCommand(CLI_OPTIONS);

      const question = questionNamed('placement:contactDetails');
      expect(question?.type).toBe('list');
      expect(surfacePointNames()).toEqual(['contact-details-header-menu']);
    });

    // ──────── The registry default card size (BEX-461) ────────
    // A SEED like `default_context_field`: the picked row's `default_size` lands in the
    // entry's `size` explicitly, where the partner can see and edit it. Never prompted (D2).

    it('seeds the entry size from the picked row default_size', async () => {
      registryHas([
        REGISTRY_ROW('contactDetails', 'overviewMain', 'widget', {
          default_size: { height: '200px' },
        }),
      ]);
      answerPrompts({ placement: 'contact-details-overview-main' });

      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list[0].size).toEqual({ height: '200px' });
    });

    it('writes no size key when the row declares no default', async () => {
      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list[0]).not.toHaveProperty('size');
    });

    // A server predating the field, or echoing an unexpected shape, degrades to "no seed"
    // rather than writing a key validateUiApp then refuses in the flow that authored it.
    it('drops a blank or malformed default_size instead of seeding it', async () => {
      registryHas([
        REGISTRY_ROW('contactDetails', 'overviewMain', 'widget', {
          default_size: { height: '   ', width: '' },
        }),
      ]);
      answerPrompts({ placement: 'contact-details-overview-main' });

      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list[0]).not.toHaveProperty('size');
    });

    // A lone choice is still shown rather than picked silently: it is one keypress either
    // way, and the partner sees where the app lands.
    it('still asks on a page that offers only one placement', async () => {
      registryHas([REGISTRY_ROW('contactDetails', 'headerMenu', 'action')]);

      await createCommand(CLI_OPTIONS);

      expect(choiceValuesOf('placement:contactDetails')).toEqual(['contact-details-header-menu']);
      expect(surfacePointNames()).toEqual(['contact-details-header-menu']);
    });

    // The flow authors exactly one placement (BEX-426): the CTA fields live per entry, so
    // more placements would mean re-asking three questions each. They are hand-authored in
    // app-config.json instead — the created-app box's hint says so.
    it('authors exactly one placement, and the box points at app-config.json for more', async () => {
      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list).toHaveLength(1);
      const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(output).toMatch(/add more placements as extra `surface_point_list` entries/i);
    });

    // A picked page whose placements cannot host the chosen type dead-ends with the
    // precise error — the locations endpoint carries no extension type to check against,
    // so the page was offerable and the surprise surfaces at the row read. The registry
    // rows exist (an unfiltered retry would find nothing more), so the message must say
    // "wrong type", not "empty registry".
    it('aborts when the picked page has no placement for the chosen type', async () => {
      answerPrompts({ placement: 'deal-details-header-menu' });
      // The deal page is listed and has a placement, but not one an actionLink can use.
      registryHas(
        [
          REGISTRY_ROW('contactDetails', 'headerMenu', 'action'),
          REGISTRY_ROW('dealDetails', 'headerMenu', 'action', {
            extension_type_list: ['legacyComponent'],
          }),
        ],
        ['contactDetails', 'dealDetails'],
      );

      await expect(createCommand(CLI_OPTIONS)).rejects.toThrow(
        /none of the available placements can host a "actionLink"/i,
      );
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    // Labels are the registry's own `section_name` and `component_type`, joined and
    // otherwise untouched — there is no local prettifying map (see the note in
    // `lib/constants.ts`). `surface_point_name` is a kebab-case authoring SLUG
    // (`contactdetails-headermenu` in these fixtures) and is the choice's VALUE, so it
    // must never reach the label.
    it('labels placements section_name — component_type, never from surface_point_name', async () => {
      await createCommand(CLI_OPTIONS);

      const names = (
        (questionNamed('placement:contactDetails')?.choices ?? []) as Array<{
          name?: string;
          value?: string;
        }>
      )
        .filter((choice) => choice.value !== undefined)
        // Trimmed: `indentChoices` pads every label into the CLI's output gutter, which
        // is presentation. This test is about the label's *content*.
        .map((choice) => String(choice.name).trim());
      expect(names).toEqual([
        'headerMenu — action',
        'overviewMain — widget',
        'overviewSidebar — widget',
        'overviewAttributes — widget',
      ]);
      expect(names.join(' ')).not.toContain('contactdetails-headermenu');
    });

    // ──────── Client-side filtering of un-hostable rows ────────
    // The row read carries no extension-type filter, deliberately — a server-side one would
    // hide authorable placements — so the CLI checks each row itself. Without this, a partner
    // authors a slot that cannot serve their type, upload 200s, and the slot renders
    // nothing: exactly the silent failure this flow exists to prevent.

    it('hides rows whose extension_type_list cannot host the chosen type', async () => {
      registryHas([
        REGISTRY_ROW('contactDetails', 'headerMenu', 'action'),
        REGISTRY_ROW('contactDetails', 'overviewMain', 'widget', {
          extension_type_list: ['legacyComponent'],
        }),
      ]);

      await createCommand(CLI_OPTIONS);

      expect(choiceValuesOf('placement:contactDetails')).toEqual(['contact-details-header-menu']);
    });

    it('hides rows that are not active', async () => {
      registryHas([
        REGISTRY_ROW('contactDetails', 'headerMenu', 'action'),
        REGISTRY_ROW('contactDetails', 'overviewMain', 'widget', { status: 'deprecated' }),
      ]);

      await createCommand(CLI_OPTIONS);

      expect(choiceValuesOf('placement:contactDetails')).toEqual(['contact-details-header-menu']);
    });

    // A registry seeded before either column existed must stay usable — treating a missing
    // column as a rejection would empty the prompt against every older environment.
    it('keeps rows that declare neither extension_type_list nor status', async () => {
      registryHas([
        {
          extension_point_name: 'contactDetails.headerMenu.action',
          surface_point_name: 'contact-details-header-menu',
          location_name: 'contactDetails',
          section_name: 'headerMenu',
          component_type: 'action',
        },
      ]);

      await createCommand(CLI_OPTIONS);

      expect(surfacePointNames()).toEqual(['contact-details-header-menu']);
    });

    // Distinct from the empty-registry case: the fix is a different integration type, not
    // waiting for a seed, so the message says so. Raised after the page prompt now — the
    // locations endpoint carries no extension type to check against.
    it('aborts when no placement can host the chosen type', async () => {
      registryHas([
        REGISTRY_ROW('contactDetails', 'headerMenu', 'action', {
          extension_type_list: ['legacyComponent'],
        }),
      ]);

      await expect(createCommand(CLI_OPTIONS)).rejects.toThrow(
        /none of the available placements can host a "actionLink"/i,
      );
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    // ──────── Registry read path ────────

    it('aborts with an actionable error when the locations fetch fails', async () => {
      (appService.fetchSurfacePointLocations as jest.Mock).mockRejectedValue(
        new ApiError('boom', 500),
      );

      await expect(createCommand(CLI_OPTIONS)).rejects.toThrow(
        /could not load the available placements/i,
      );
      // Nothing is asked, and no row read is attempted, once the pages can't be listed.
      expect(questionNamed('surfaces')).toBeUndefined();
      expect(appService.fetchSurfacePoints).not.toHaveBeenCalled();
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    it('aborts when the registry lists no pages', async () => {
      (appService.fetchSurfacePointLocations as jest.Mock).mockResolvedValue([]);

      await expect(createCommand(CLI_OPTIONS)).rejects.toThrow(/no available placements/i);
      expect(questionNamed('surfaces')).toBeUndefined();
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    it('aborts when the registry has no usable rows on the picked pages', async () => {
      registryHas(
        [{ extension_point_name: 'not-a-slot' }], // no decomposed columns, name not 3 segments
        ['contactDetails'],
      );

      await expect(createCommand(CLI_OPTIONS)).rejects.toThrow(/no available placements/i);
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    it('offers a page the CLI has never heard of, unchanged, and accepts it', async () => {
      registryHas([REGISTRY_ROW('orderDetails', 'headerMenu', 'action')]);
      answerPrompts({ placement: 'order-details-header-menu' });

      await createCommand(CLI_OPTIONS);

      // A page the CLI carries no knowledge of at all needs no code change to be
      // authorable — which is the point of showing the registry's token rather than a
      // name of the CLI's own.
      expect(choiceValuesOf('surface')).toEqual(['orderDetails']);
      expect(surfacePointNames()).toEqual(['order-details-header-menu']);
    });

    it('backfills the slot segments from the name when the server omits them', async () => {
      registryHas(
        [
          {
            extension_point_name: 'contactDetails.headerMenu.action',
            surface_point_name: 'contact-details-header-menu',
          },
        ],
        ['contactDetails'],
      );

      await createCommand(CLI_OPTIONS);

      expect(surfacePointNames()).toEqual(['contact-details-header-menu']);
    });

    // The regression this guards, and the reason every fixture keeps the two identities
    // distinct: authoring the row's DOTTED name instead of its slug matches no registry row.
    // The platform resolves an entry by `surface_point_name`, so `app upload` answers
    // "contains unregistered extension point(s)" and the read path drops the slot silently.
    it('authors the surface_point_name slug, never the dotted extension-point name', async () => {
      await createCommand(CLI_OPTIONS);

      const authored = surfacePointNames();
      expect(authored).toEqual(['contact-details-header-menu']);
      expect(authored).not.toContain('contactDetails.headerMenu.action');
    });

    // A nullable column server-side, and the platform's own lookup skips a NULL — so a row
    // without it can only ever produce a placement its upload rejects. Offering it would
    // reintroduce the silent-drop failure the registry read exists to prevent.
    it('drops a row the registry gave no surface_point_name', async () => {
      registryHas(
        [
          {
            extension_point_name: 'contactDetails.headerMenu.action',
            location_name: 'contactDetails',
            section_name: 'headerMenu',
            component_type: 'action',
          },
        ],
        ['contactDetails'],
      );

      await expect(createCommand(CLI_OPTIONS)).rejects.toThrow(/no available placements/i);
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    // ──────── Record context is seeded per placement, not prompted ────────

    it('seeds the entry from that row own default_context_field', async () => {
      registryHas([
        REGISTRY_ROW('dealDetails', 'headerMenu', 'action', {
          default_context_field: ['recordId', 'recordName'],
        }),
      ]);
      answerPrompts({ placement: 'deal-details-header-menu' });

      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list).toEqual([
        {
          surface_point_name: 'deal-details-header-menu',
          context: ['recordId', 'recordName'],
          label: 'View in CRM',
          redirect_link: 'https://example.com/brevo',
        },
      ]);
    });

    // No context key rather than an empty array: `[]` would read as "narrow to nothing"
    // where absent means "no narrowing".
    it('omits context for a row that declares no default', async () => {
      registryHas([
        REGISTRY_ROW('contactDetails', 'headerMenu', 'action', {
          default_context_field: undefined,
        }),
      ]);

      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list).toEqual([
        {
          surface_point_name: 'contact-details-header-menu',
          label: 'View in CRM',
          redirect_link: 'https://example.com/brevo',
        },
      ]);
    });

    // ──────── The rest of the block ────────

    it('omits more_info when left blank rather than writing an empty string', async () => {
      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list[0]).not.toHaveProperty('more_info');
    });

    it('includes more_info on the entry when entered', async () => {
      answerPrompts({ more_info: 'Review invoice history' });

      await createCommand(CLI_OPTIONS);

      expect(collectedUiApp().surface_point_list[0].more_info).toBe('Review invoice history');
    });

    // link_target is neither asked nor authored: `brevo app upload` injects `_blank` onto
    // each entry. The server refuses `_self`, so a field in the file would only invite a
    // partner to edit it into a value that 400s. Checked at BOTH depths since BEX-426 moved
    // the field onto the entry — the root is where it used to live, the entry is where the
    // injection lands, and create writes it in neither place.
    it('never prompts for or writes a link target', async () => {
      await createCommand(CLI_OPTIONS);

      expect(questionNamed('link_target')).toBeUndefined();
      expect(collectedUiApp()).not.toHaveProperty('link_target');
      for (const entry of collectedUiApp().surface_point_list) {
        expect(entry).not.toHaveProperty('link_target');
      }
    });

    // The per-field flags are gone, so these prompt `validate` callbacks are now
    // the only thing standing between a typo and a silently unrenderable action
    // link. Assert they're still wired up.
    it('validates the label, more_info and URL answers at the prompt', async () => {
      await createCommand(CLI_OPTIONS);

      const label = questionNamed('label');
      expect(typeof label?.validate).toBe('function');
      expect((label?.validate as (v: string) => unknown)('  ')).toMatch(/cannot be empty/i);
      expect((label?.validate as (v: string) => unknown)('x'.repeat(49))).toMatch(/at most 48/);

      const moreInfo = questionNamed('more_info');
      expect((moreInfo?.validate as (v: string) => unknown)('')).toBe(true);
      expect((moreInfo?.validate as (v: string) => unknown)('x'.repeat(256))).toMatch(
        /at most 255/,
      );

      const url = questionNamed('url');
      expect(typeof url?.validate).toBe('function');
      expect((url?.validate as (v: string) => unknown)('http://example.com')).toMatch(
        /must use https/i,
      );
    });

    it('never offers the OAuth feature scaffold', async () => {
      await createCommand(CLI_OPTIONS);

      expect(promptFeatureType).not.toHaveBeenCalled();
      expect(runFeatureScaffold).not.toHaveBeenCalled();
    });

    it('renders the UI-app box with the placement, not redirect URLs', async () => {
      await createCommand(CLI_OPTIONS);

      const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(output).toContain('UI app created');
      expect(output).toContain('contact-details-header-menu');
      expect(output).toContain('https://example.com/brevo');
      expect(output).not.toContain('Redirect URL');
    });

    // A UI app sends no `auth` block and gets none back, so there is no client ID
    // and no secret to show. The box used to render both rows regardless, printing
    // `Client ID: undefined` beside a hidden-secret placeholder for a secret that
    // never existed.
    it('omits the credential rows from the UI-app box', async () => {
      await createCommand(CLI_OPTIONS);

      const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(output).not.toContain('Client ID');
      expect(output).not.toContain('Client secret');
      expect(output).not.toContain('undefined');
    });

    // Same reason: caching `{clientId: undefined, clientSecret: undefined}` under the
    // app's ID writes an entry that can only mislead a later read.
    it('caches no credentials for a UI app', async () => {
      await createCommand(CLI_OPTIONS);

      expect(saveAppCredentials).not.toHaveBeenCalled();
    });

    // `label` labels the menu entry (BEX-290). The one piece of rendered text with no
    // field is a CARD's title, which is the app name — so the box says that instead.
    it('explains where the label renders and that a card title is the app name', async () => {
      await createCommand(CLI_OPTIONS);

      const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(output).toMatch(/the menu entry is labelled "View in CRM"/i);
      expect(output).toMatch(/card's title is the app name \("Invoice Manager"\)/i);
    });

    // Record context reaches the partner's endpoint as query parameters and nothing else —
    // no path templating — so the box prints the exact URL shape to build against.
    it('prints an example URL carrying the seeded context as query parameters', async () => {
      await createCommand(CLI_OPTIONS);

      const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(output).toContain(
        'https://example.com/brevo?recordId=RECORD_ID&recordName=RECORD_NAME&accountId=ACCOUNT_ID&locale=LOCALE',
      );
    });

    // Built with URL semantics rather than string concatenation: redirect_link may
    // already carry a query string and a fragment, and params must merge into the
    // existing `?` and land BEFORE the `#`. A hand-rolled `url + '?' + params` gets
    // both wrong, and a wrong example is worse than none.
    it('merges the example params into an existing query string, before any fragment', async () => {
      registryHas([
        REGISTRY_ROW('contactDetails', 'headerMenu', 'action', {
          default_context_field: ['recordId'],
        }),
      ]);
      answerPrompts({ url: 'https://example.com/brevo?tenant=acme#section' });

      await createCommand(CLI_OPTIONS);

      const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(output).toContain('https://example.com/brevo?tenant=acme&recordId=RECORD_ID#section');
    });

    it('prints no example URL when no placement declares a record context', async () => {
      registryHas([
        REGISTRY_ROW('contactDetails', 'headerMenu', 'action', {
          default_context_field: undefined,
        }),
      ]);

      await createCommand(CLI_OPTIONS);

      const output = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(output).not.toContain('Brevo will open, for example');
    });

    // ──────── A UI app needs an interactive terminal ────────
    // Both of these keep pre-BEX-290 behaviour for scripted callers: without the
    // app-type prompt there is no way to ask for a UI app, so they get an OAuth
    // app rather than an error.
    it('creates an OAuth app in a non-TTY run, without prompting for the app type', async () => {
      Object.defineProperty(process.stdin, 'isTTY', {
        configurable: true,
        writable: true,
        value: false,
      });

      await createCommand(CLI_OPTIONS);

      expect(questionNamed('appType')).toBeUndefined();
      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(payload).toHaveProperty('auth.redirect_uris');
      // The two keys are mutually exclusive: `ui_app` is the discriminator, so an
      // OAuth create carrying it would register the wrong app type.
      expect(payload).not.toHaveProperty('ui_app');
      expect(collectedUiApp()).toBeUndefined();
    });

    it('creates an OAuth app under --json even on a TTY', async () => {
      // This one takes the OAuth branch, so it needs an OAuth-shaped response —
      // the surrounding suite's fixture is a UI app's, which carries no `auth`.
      // `createApp` has already flattened the block by the time the command sees
      // it, so these fields are top-level here whichever shape the wire used.
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 42,
        name: 'Invoice Manager',
        client_id: 'cli-123',
        client_secret: 'secret-456',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });

      await createCommand({ ...CLI_OPTIONS, json: true });

      expect(questionNamed('appType')).toBeUndefined();
      const parsed = JSON.parse(stdoutSpy.mock.calls.map((c) => String(c[0])).join(''));
      expect(parsed.appType).toBe('oauth');
      // Both were silently dropped when the server started nesting them under
      // `auth` — JSON.stringify omits undefined, so `--json` lost two documented
      // fields with no error anywhere. Assert them, not just their container.
      expect(parsed.clientId).toBe('cli-123');
      expect(parsed.redirectUri).toEqual(['http://localhost:3009/auth/callback']);
      expect(parsed).not.toHaveProperty('uiApp');
    });

    // ──────── Non-interactive UI app creation (--ui-config / --ui-app) ────────
    // Both routes bypass resolveAppType's TTY check entirely and build an actionLink
    // placement via resolveUiAppNonInteractive, reusing the same registry rows the
    // interactive suite above stubs through `registryHas`.
    describe('non-interactive (--ui-config / --ui-app)', () => {
      const FLAG_OPTIONS = {
        ...CLI_OPTIONS,
        json: true,
        uiApp: true,
        recordPage: 'contactDetails',
        placement: 'contact-details-header-menu',
        label: 'Open in Acme',
        url: 'https://example.com/open',
      };

      beforeEach(() => {
        Object.defineProperty(process.stdin, 'isTTY', {
          configurable: true,
          writable: true,
          value: false,
        });
      });

      it('creates a UI app from --ui-app flags without a TTY', async () => {
        await createCommand(FLAG_OPTIONS as never);

        expect(questionNamed('appType')).toBeUndefined();
        const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
        expect(payload.ui_app).toEqual({
          extension_type: 'actionLink',
          surface_point_list: [
            {
              surface_point_name: 'contact-details-header-menu',
              context: DEFAULT_CONTEXT,
              label: 'Open in Acme',
              redirect_link: 'https://example.com/open',
            },
          ],
        });
        expect(payload).not.toHaveProperty('auth');
      });

      // The label is DERIVED from the block, not written alongside it: it is built from
      // the block's own `extension_type`, so the day `iframeExtension` becomes authorable
      // there is no second place to update and no way for the two to disagree.
      it('states app_type as ui_app.<extension_type>, taken from the block itself', async () => {
        await createCommand(FLAG_OPTIONS as never);

        const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
        expect(payload.app_type).toBe('ui_app.actionLink');
        expect(payload.app_type).toBe(`ui_app.${payload.ui_app.extension_type}`);
      });

      it('creates a UI app from --ui-config without a TTY', async () => {
        (fs.readFileSync as jest.Mock).mockReturnValue(
          JSON.stringify({
            extension_type: 'actionLink',
            record_page: 'contactDetails',
            surface_point_name: 'contact-details-header-menu',
            label: 'Open in Acme',
            redirect_link: 'https://example.com/open',
          }),
        );

        await createCommand({
          ...CLI_OPTIONS,
          json: true,
          uiConfig: './ui-app.json',
        } as never);

        const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
        expect(payload.ui_app.surface_point_list[0].surface_point_name).toBe(
          'contact-details-header-menu',
        );
      });

      it('rejects a non-actionLink extension_type in --ui-config before any network call', async () => {
        (fs.readFileSync as jest.Mock).mockReturnValue(
          JSON.stringify({
            extension_type: 'iframeExtension',
            record_page: 'contactDetails',
            surface_point_name: 'contact-details-header-menu',
            label: 'Open in Acme',
            redirect_link: 'https://example.com/open',
          }),
        );

        await expect(
          createCommand({ ...CLI_OPTIONS, json: true, uiConfig: './ui-app.json' } as never),
        ).rejects.toThrow(/only supports "actionLink"/);
        expect(appService.fetchSurfacePointLocations).not.toHaveBeenCalled();
        expect(appService.createApp).not.toHaveBeenCalled();
      });

      // Shared by both refusal classes below: a base actionLink --ui-config file with one
      // extra key injected, asserted to reject before any registry read or create call —
      // only the expected-message template differs between the two classes.
      const expectUiConfigKeyRejected = async (
        key: string,
        value: string,
        messageTemplate: string,
      ) => {
        (fs.readFileSync as jest.Mock).mockReturnValue(
          JSON.stringify({
            extension_type: 'actionLink',
            record_page: 'contactDetails',
            surface_point_name: 'contact-details-header-menu',
            label: 'Open in Acme',
            redirect_link: 'https://example.com/open',
            [key]: value,
          }),
        );

        await expect(
          createCommand({ ...CLI_OPTIONS, json: true, uiConfig: './ui-app.json' } as never),
        ).rejects.toThrow(new RegExp(messageTemplate));
        expect(appService.fetchSurfacePointLocations).not.toHaveBeenCalled();
        expect(appService.createApp).not.toHaveBeenCalled();
      };

      // The file's key set is fixed and everything else is DROPPED, so an iframe-only
      // field has to be refused by name: silently ignoring it would create an app that
      // renders differently from the file that asked for it, with nothing said.
      // `iframe_href` is the destination itself, so dropping it is the worst of the three
      // — the app would be created pointing at the `redirect_link` the file may not even
      // carry, on the wrong extension type.
      it.each([
        ['iframe_href', 'https://example.com/embed'],
        ['layout', 'inline'],
        ['modal_size', 'small'],
        ['modal_height', '600px'],
        // Authorable on a private iframe entry (BEX-498), so refused here as iframe-only
        // with advice that is true for it, not as a platform-owned key.
        ['sandbox', 'allow-scripts allow-forms'],
      ])('rejects an iframe-only %s key in --ui-config before any network call', (key, value) =>
        expectUiConfigKeyRejected(
          key,
          value,
          `"${key}" is not supported by --ui-config: it applies to "iframeExtension"`,
        ),
      );

      // The second silent-drop class: keys the PLATFORM owns and stamps onto the stored
      // snapshot. Not authorable anywhere, so the refusal says "remove it" rather than
      // "put it in app-config.json". (`sandbox` is not in this class: a private app's iframe
      // entry may author one, so it is refused above as an iframe-only key.)
      it.each([
        ['link_target', '_blank'],
        ['version', '3'],
        ['extension_point_name', 'contactDetails.headerMenu.action'],
      ])('rejects the server-owned %s key in --ui-config before any network call', (key, value) =>
        expectUiConfigKeyRejected(
          key,
          value,
          `"${key}" is not supported by --ui-config: the Brevo platform owns it`,
        ),
      );

      // The server-owned refusal is DERIVED from `uiAppType.wireOnlyKeys`, so this asserts
      // the derivation rather than a hand-copied list: a fifth platform-stamped key must
      // become a `--ui-config` refusal without anyone editing create.ts. Fails loudly if
      // someone re-lists the keys literally and the two then drift.
      it('refuses every wire-only key the ui app type declares', async () => {
        for (const key of uiAppType.wireOnlyKeys) {
          (fs.readFileSync as jest.Mock).mockReturnValue(
            JSON.stringify({
              extension_type: 'actionLink',
              record_page: 'contactDetails',
              surface_point_name: 'contact-details-header-menu',
              label: 'Open in Acme',
              redirect_link: 'https://example.com/open',
              [key]: 'anything',
            }),
          );

          await expect(
            createCommand({ ...CLI_OPTIONS, json: true, uiConfig: './ui-app.json' } as never),
          ).rejects.toThrow(new RegExp(`"${key}" is not supported by --ui-config`));
          expect(appService.createApp).not.toHaveBeenCalled();
        }
      });

      it('rejects --ui-config and --ui-app together', async () => {
        await expect(
          createCommand({ ...FLAG_OPTIONS, uiConfig: './ui-app.json' } as never),
        ).rejects.toThrow(/cannot be used together/);
        expect(appService.createApp).not.toHaveBeenCalled();
      });

      it('rejects --ui-app missing required companion flags', async () => {
        await expect(
          createCommand({
            ...CLI_OPTIONS,
            json: true,
            uiApp: true,
            label: 'Open in Acme',
          } as never),
        ).rejects.toThrow(/Missing required flag/);
        expect(appService.createApp).not.toHaveBeenCalled();
      });

      it('rejects --ui-app combined with --redirect-uri', async () => {
        await expect(
          createCommand({
            ...FLAG_OPTIONS,
            redirectUri: ['http://localhost:3000/callback'],
          } as never),
        ).rejects.toThrow(/--redirect-uri/);
        expect(appService.createApp).not.toHaveBeenCalled();
      });

      it('rejects an unknown --record-page and lists the valid ones', async () => {
        await expect(
          createCommand({ ...FLAG_OPTIONS, recordPage: 'bogusPage' } as never),
        ).rejects.toThrow(/Unknown --record-page "bogusPage"/);
        expect(appService.createApp).not.toHaveBeenCalled();
      });

      it('rejects an unknown --placement and lists the valid ones for that page', async () => {
        await expect(
          createCommand({ ...FLAG_OPTIONS, placement: 'bogus-placement' } as never),
        ).rejects.toThrow(/Unknown --placement "bogus-placement"/);
        expect(appService.createApp).not.toHaveBeenCalled();
      });
    });
  });

  // ──────── The pre-GA gate inside `app create` (BEX-405) ────────
  // Two of the four gated features were never commands, so `command-registry`'s
  // interceptor could not reach them: the *UI app* choice is a prompt option and
  // `public` is a flag VALUE. They were gated inside the flow instead, with different
  // refusal shapes — a prompt choice withheld, a flag value refused.
  //
  // **Both have shipped**: `ui-app-type` at BEX-290, `public-distribution` at BEX-405.
  // So these tests now assert the published artifact offers the full surface. They are
  // kept pointed at a public build rather than deleted, because a published build is the
  // artifact users get and "the gate is off" is worth asserting there specifically —
  // `preview.test.ts` covers the refusal mechanism against a simulated gated row.
  describe('in a published (public) build', () => {
    beforeEach(() => {
      // jest.setup.js runs the suite as a preview build so the feature tests above
      // exercise the features rather than the gate. These want the public artifact.
      // `create.ts` reads the flag per call, so flipping the global is enough — no
      // module re-import needed, unlike the definitions/help tests.
      globalThis.__BREVO_PREVIEW__ = false;
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 42,
        name: 'Test App',
        client_id: 'cli-123',
        client_secret: 'secret-456',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });
    });

    afterEach(() => {
      globalThis.__BREVO_PREVIEW__ = true;
    });

    // Was a refusal carrying `PREVIEW_FEATURE_UNAVAILABLE` until public-apps GA. The
    // published build is the one that changed — a preview build always accepted it.
    it('accepts --distribution public and sends it on the wire', async () => {
      await createCommand({
        name: 'Test App',
        distribution: 'public',
        acceptDeveloperTerms: true,
        json: true,
      });

      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(payload.distribution_type).toBe('public');
    });

    it('does not mention the unreleased-feature message for a public create', async () => {
      await expect(
        createCommand({
          name: 'Test App',
          distribution: 'public',
          acceptDeveloperTerms: true,
          json: true,
        }),
      ).resolves.not.toThrow();
    });

    // A genuine typo must still read as a typo. Routing every bad value through the
    // unreleased-feature message would send the user hunting for a feature flag.
    it('still rejects an invalid distribution as an invalid value', async () => {
      await expect(
        createCommand({ name: 'Test App', distribution: 'privte', json: true }),
      ).rejects.toThrow(/--distribution/);
      await expect(
        createCommand({ name: 'Test App', distribution: 'privte', json: true }),
      ).rejects.not.toThrow(messages.PREVIEW_FEATURE_UNAVAILABLE);
    });

    // Nothing is withheld from the question any more: UI apps (BEX-290), public
    // distribution (BEX-405) and Brevo Functions have all shipped, so there is one
    // build and it offers all three app types.
    it('asks for the app type, offering OAuth, UI app, and Brevo Function', async () => {
      mockPrompt.mockResolvedValue({ appType: 'oauth', redirectUrl: '' });

      await createCommand({ name: 'Test App', distribution: 'private' });

      const appTypeQuestion = mockPrompt.mock.calls
        .flatMap((call) => call[0])
        .find((question) => question?.name === 'appType');
      expect(appTypeQuestion).toBeDefined();
      // Labels are trimmed before comparing — `indentChoices` pads them into the CLI's
      // output gutter.
      const labels = appTypeQuestion.choices.map((choice: { name: string }) => choice.name.trim());
      expect(labels).toEqual([
        messages.APP_CREATE_APP_TYPE_OAUTH,
        messages.APP_CREATE_APP_TYPE_UI,
        messages.APP_CREATE_APP_TYPE_FUNCTION,
      ]);
      expect(appTypeQuestion.choices.map((choice: { value: string }) => choice.value)).toEqual([
        'oauth',
        'ui',
        'function',
      ]);

      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(payload).not.toHaveProperty('ui_app');
    });

    // Same story for the distribution question, whose gated choice was `public`: the
    // published build offered `Private` only until BEX-405 and offers both now. The
    // ORDER matters and is asserted — `private` stays first so it remains what a bare
    // Enter selects, which is the conservative default a developer should land on.
    it('asks for the distribution, offering both values, and defaults to private', async () => {
      mockPrompt.mockResolvedValue({
        appType: 'oauth',
        distribution: 'private',
        redirectUrl: '',
      });

      await createCommand({ name: 'Test App' });

      const distributionQuestion = mockPrompt.mock.calls
        .flatMap((call) => call[0])
        .find((question) => question?.name === 'distribution');
      expect(distributionQuestion).toBeDefined();
      expect(distributionQuestion.choices).toHaveLength(2);
      expect(distributionQuestion.choices.map((choice: { value: string }) => choice.value)).toEqual(
        ['private', 'public'],
      );

      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(payload.distribution_type).toBe('private');
    });

    // The prompts are interactive-only in every build. This is what the removed
    // `!isFeatureAvailable(...) → 'private'` early return used to guarantee by
    // accident: without it, a `--json` run would block on a question it can't answer.
    it('asks neither question under --json, and still defaults to private + OAuth', async () => {
      await createCommand({ name: 'Test App', json: true });

      const asked = mockPrompt.mock.calls.flatMap((call) => call[0]).map((q) => q?.name);
      expect(asked).not.toContain('distribution');
      expect(asked).not.toContain('appType');
      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(payload.distribution_type).toBe('private');
      expect(payload).not.toHaveProperty('ui_app');
    });

    // A preview build is a superset, never a replacement — `PREVIEW=1 yarn link:dev`
    // must not be the only artifact that accepts a public create now that it is GA.
    it('allows --distribution public in a preview build too', async () => {
      globalThis.__BREVO_PREVIEW__ = true;

      await createCommand({
        name: 'Test App',
        distribution: 'public',
        acceptDeveloperTerms: true,
        json: true,
      });

      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(payload.distribution_type).toBe('public');
    });
  });

  // ──────────────── M2M (machine-to-machine) OAuth apps ────────────────
  //
  // The defining property, and what most of these assert: an M2M create is CREATE-ONLY.
  // It writes no directory and no app-config.json, so `runBaseScaffold`,
  // `applyProjectDirectory` and `fetchAppContext` must never be reached — a regression
  // there would silently start writing a project for an app type that has nowhere to put
  // one, and `app upload` from that directory would push a config the endpoint refuses.
  describe('M2M apps', () => {
    const m2mCreated = {
      app_id: 'm2m-app-1',
      name: 'Ledger Sync',
      client_id: 'cli-m2m',
      client_secret: 'secret-m2m',
      version: '0.0.1',
    };

    // Shaped like the real catalog: two categories, one of them labelled and one not, so
    // the heading fallback is exercised alongside the labelled case.
    const CATALOG = [
      {
        name: 'contacts:read',
        category: 'contacts_crm',
        apiEndpoints: ['/contacts'],
        description: 'Read contacts, lists and attributes',
        categoryLabel: 'Contacts & CRM',
      },
      {
        name: 'crm:read',
        category: 'contacts_crm',
        apiEndpoints: ['/crm'],
        description: 'Read CRM deals, tasks and companies',
        categoryLabel: 'Contacts & CRM',
      },
      { name: 'events:write', category: 'events', apiEndpoints: ['/events'] },
    ];

    beforeEach(() => {
      (appService.createApp as jest.Mock).mockResolvedValue(m2mCreated);
      (fetchSupportedScopes as jest.Mock).mockResolvedValue(CATALOG);
    });

    it('asks the OAuth flow after the app type and before any callback URL', async () => {
      const asked: string[] = [];
      answerPrompts(
        {
          name: 'Ledger Sync',
          distribution: 'private',
          appType: 'oauth',
          oauthFlow: 'm2m',
          scopes: ['contacts:read', 'crm:read'],
        },
        asked,
      );

      await createCommand({});

      expect(asked.slice(0, 4)).toEqual(['name', 'distribution', 'appType', 'oauthFlow']);
      // The whole point of asking it here: choosing M2M means the callback question is
      // never reached at all, rather than asked and discarded.
      expect(asked).not.toContain('redirectUrl');
      expect(asked).toContain('scopes');
    });

    it('offers both flow choices for a private OAuth app', async () => {
      answerPrompts({
        appType: 'oauth',
        oauthFlow: 'consent',
        redirectUrl: 'http://localhost:3009/auth/callback',
        anotherRaw: 'n',
        scaffoldRaw: 'n',
      });
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 1,
        name: 'Consent App',
        client_id: 'cli-1',
        client_secret: 'secret-1',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });

      await createCommand({ name: 'Consent App', distribution: 'private' });

      const question = mockPrompt.mock.calls
        .flatMap((call) => call[0])
        .find((q) => q?.name === 'oauthFlow');
      expect(question.choices.map((choice: { value: string }) => choice.value)).toEqual([
        'consent',
        'm2m',
      ]);
    });

    it('sends auth.type m2m with the chosen scopes and no redirect_uris', async () => {
      answerPrompts({
        appType: 'oauth',
        oauthFlow: 'm2m',
        scopes: ['contacts:read', 'crm:read'],
      });

      await createCommand({ name: 'Ledger Sync', distribution: 'private' });

      expect(appService.createApp).toHaveBeenCalledWith({
        name: 'Ledger Sync',
        distribution_type: 'private',
        app_type: 'oauth.m2m',
        auth: { type: 'm2m', scopes: ['contacts:read', 'crm:read'] },
      });
      // Not `redirect_uris: []` — the key is absent, which is what says "no callback by
      // construction" rather than "none registered yet".
      const [payload] = (appService.createApp as jest.Mock).mock.calls[0];
      expect(payload.auth).not.toHaveProperty('redirect_uris');
    });

    it('picks the scopes from the live IdP catalog instead of asking for a typed list', async () => {
      const asked: string[] = [];
      answerPrompts(
        {
          appType: 'oauth',
          oauthFlow: 'm2m',
          scopes: ['contacts:read', 'events:write'],
        },
        asked,
      );

      await createCommand({ name: 'Ledger Sync', distribution: 'private' });

      expect(fetchSupportedScopes).toHaveBeenCalled();
      const question = mockPrompt.mock.calls
        .flatMap((call) => call[0])
        .find((q) => q?.name === 'scopes');
      // A checkbox, and specifically the cascading one, so a whole category can be taken
      // by selecting its heading.
      expect(question.type).toBe(SECTION_CHECKBOX_PROMPT);
      // The typed prompt is the fallback and must not also fire — being asked twice for the
      // same thing is how a partner ends up with a list they did not mean.
      expect(asked).not.toContain('scopesRaw');
      expect(appService.createApp).toHaveBeenCalledWith(
        expect.objectContaining({
          auth: { type: 'm2m', scopes: ['contacts:read', 'events:write'] },
        }),
      );
    });

    it('falls back to the typed prompt when the catalog cannot be read, and still creates', async () => {
      (fetchSupportedScopes as jest.Mock).mockRejectedValue(new ApiError('idp down', 503));
      const asked: string[] = [];
      answerPrompts(
        {
          appType: 'oauth',
          oauthFlow: 'm2m',
          scopesRaw: 'contacts:read, crm:read',
        },
        asked,
      );

      await createCommand({ name: 'Ledger Sync', distribution: 'private' });

      expect(asked).toContain('scopesRaw');
      expect(appService.createApp).toHaveBeenCalledWith(
        expect.objectContaining({
          auth: { type: 'm2m', scopes: ['contacts:read', 'crm:read'] },
        }),
      );
      const output = stdoutSpy.mock.calls.map((call) => String(call[0])).join('');
      expect(output).toContain('Could not load the scope catalog');
    });

    it('never reads the catalog when --scopes named the list', async () => {
      // Fully non-interactive: `--m2m --scopes` is the whole answer, so neither the picker
      // nor the round trip behind it has anything to add.

      await createCommand({
        name: 'Ledger Sync',
        distribution: 'private',
        m2m: true,
        scopes: 'contacts:read',
        json: true,
      });

      expect(fetchSupportedScopes).not.toHaveBeenCalled();
      expect(mockPrompt).not.toHaveBeenCalled();
      expect(appService.createApp).toHaveBeenCalledWith(
        expect.objectContaining({ auth: { type: 'm2m', scopes: ['contacts:read'] } }),
      );
    });

    it('writes nothing to disk — no directory, no app-config.json, no scaffold', async () => {
      answerPrompts({
        appType: 'oauth',
        oauthFlow: 'm2m',
        scopes: ['contacts:read'],
      });

      await createCommand({ name: 'Ledger Sync', distribution: 'private' });

      expect(runBaseScaffold).not.toHaveBeenCalled();
      expect(runFeatureScaffold).not.toHaveBeenCalled();
      expect(applyProjectDirectory).not.toHaveBeenCalled();
      expect(fetchAppContext).not.toHaveBeenCalled();
      // …and no directory question was ever asked, so nothing was resolved either.
      const namesAsked = mockPrompt.mock.calls.flatMap((call) => call[0]).map((q) => q?.name);
      expect(namesAsked).not.toContain('scaffoldRaw');
    });

    it('still caches the credentials, the only local trace an M2M app leaves', async () => {
      answerPrompts({
        appType: 'oauth',
        oauthFlow: 'm2m',
        scopes: ['contacts:read'],
      });

      await createCommand({ name: 'Ledger Sync', distribution: 'private' });

      expect(saveAppCredentials).toHaveBeenCalledWith('m2m-app-1', {
        clientId: 'cli-m2m',
        clientSecret: 'secret-m2m',
      });
      expect(saveAppName).toHaveBeenCalledWith('m2m-app-1', 'Ledger Sync');
    });

    it('prints the scopes and no redirect URL row in the created-app box', async () => {
      answerPrompts({
        appType: 'oauth',
        oauthFlow: 'm2m',
        scopes: ['contacts:read', 'crm:read'],
      });

      await createCommand({ name: 'Ledger Sync', distribution: 'private' });

      const out = stdoutSpy.mock.calls.map((call) => String(call[0])).join('');
      expect(out).toContain('contacts:read, crm:read');
      expect(out).not.toContain('Redirect URL');
      // The OAuth box's hint points at `auth.scopes` in app-config.json — a file this
      // flow never writes, so it must not appear.
      expect(out).not.toContain(messages.APP_CREATE_BOX_SCOPE_HINT);
    });

    // ── the flag path ──

    it('creates an M2M app non-interactively from --m2m --scopes', async () => {
      await createCommand({
        name: 'Ledger Sync',
        distribution: 'private',
        m2m: true,
        scopes: 'contacts:read,crm:read',
        json: true,
      });

      expect(appService.createApp).toHaveBeenCalledWith({
        name: 'Ledger Sync',
        distribution_type: 'private',
        app_type: 'oauth.m2m',
        auth: { type: 'm2m', scopes: ['contacts:read', 'crm:read'] },
      });
      // No prompt was needed at all — this is the path a pipeline takes.
      expect(mockPrompt).not.toHaveBeenCalled();
    });

    it('emits authType and scopes under --json, and no redirectUri key', async () => {
      await createCommand({
        name: 'Ledger Sync',
        distribution: 'private',
        m2m: true,
        scopes: 'contacts:read',
        json: true,
      });

      const out = stdoutSpy.mock.calls.map((call) => String(call[0])).join('');
      const parsed = JSON.parse(out);
      expect(parsed).toMatchObject({
        appId: 'm2m-app-1',
        appName: 'Ledger Sync',
        clientId: 'cli-m2m',
        appType: 'oauth',
        authType: 'm2m',
        scopes: ['contacts:read'],
      });
      expect(parsed).not.toHaveProperty('redirectUri');
      expect(parsed).not.toHaveProperty('directory');
      expect(parsed).not.toHaveProperty('scaffolded');
      expect(parsed.clientSecret).toBe(messages.CLIENT_SECRET_HIDDEN_JSON);
    });

    it('splits --scopes on commas and whitespace, and de-duplicates', async () => {
      await createCommand({
        name: 'Ledger Sync',
        distribution: 'private',
        m2m: true,
        scopes: 'contacts:read, crm:read  contacts:read',
        json: true,
      });

      const [payload] = (appService.createApp as jest.Mock).mock.calls[0];
      expect(payload.auth.scopes).toEqual(['contacts:read', 'crm:read']);
    });

    // ── refusals, all of which must fire before the first prompt and before any request ──

    it.each([
      ['--m2m with no --scopes', { m2m: true }, messages.APP_CREATE_M2M_SCOPES_REQUIRED],
      [
        '--scopes without --m2m',
        { scopes: 'contacts:read' },
        messages.APP_CREATE_M2M_SCOPES_WITHOUT_M2M,
      ],
      [
        '--m2m with --redirect-uri',
        { m2m: true, scopes: 'contacts:read', redirectUri: ['https://a.example.com/cb'] },
        messages.APP_CREATE_M2M_REDIRECT_URI,
      ],
      [
        '--m2m with --ui-app',
        { m2m: true, scopes: 'contacts:read', uiApp: true },
        messages.APP_CREATE_M2M_UI_FLAG('--ui-app'),
      ],
      [
        '--m2m with --ui-config',
        { m2m: true, scopes: 'contacts:read', uiConfig: './ui.json' },
        messages.APP_CREATE_M2M_UI_FLAG('--ui-config'),
      ],
    ])('refuses %s', async (_label, options, expected) => {
      await expect(createCommand({ name: 'X', ...options })).rejects.toThrow(expected);
      expect(appService.createApp).not.toHaveBeenCalled();
      expect(mockPrompt).not.toHaveBeenCalled();
    });

    it('refuses --m2m --distribution public', async () => {
      await expect(
        createCommand({
          name: 'X',
          distribution: 'public',
          m2m: true,
          scopes: 'contacts:read',
        }),
        // In a published build `--distribution public` is refused as a pre-GA feature
        // before this check is reached, so either message is a correct refusal — what
        // matters is that the combination never creates an app.
      ).rejects.toThrow();
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    it('refuses a malformed scope in --scopes', async () => {
      await expect(
        createCommand({ name: 'X', distribution: 'private', m2m: true, scopes: 'bad scope!' }),
      ).rejects.toThrow(/Invalid scope/);
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    it('refuses the legacy `all` scope, which app upload would also refuse', async () => {
      await expect(
        createCommand({ name: 'X', distribution: 'private', m2m: true, scopes: 'all' }),
      ).rejects.toThrow(messages.LEGACY_ALL_SCOPE_DEPRECATED_BLOCK);
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    it('refuses an empty --scopes value', async () => {
      await expect(
        createCommand({ name: 'X', distribution: 'private', m2m: true, scopes: '  ,  ' }),
      ).rejects.toThrow(messages.APP_CREATE_M2M_SCOPES_EMPTY);
      expect(appService.createApp).not.toHaveBeenCalled();
    });

    // ── when the question is NOT asked ──

    it('does not ask the flow question for a UI app', async () => {
      const asked: string[] = [];
      answerPrompts(
        {
          appType: 'ui',
        },
        asked,
      );

      await createCommand({ name: 'X', distribution: 'private' }).catch(() => {
        // The UI-app path needs registry reads this test does not stub; only the
        // question order up to the branch matters here.
      });

      expect(asked).not.toContain('oauthFlow');
    });

    it('creates a consent-based app non-interactively when --m2m is absent', async () => {
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 9,
        name: 'Script App',
        client_id: 'cli-9',
        client_secret: 'secret-9',
        redirect_uris: ['http://localhost:3009/auth/callback'],
      });

      await createCommand({
        name: 'Script App',
        distribution: 'private',
        redirectUri: ['http://localhost:3009/auth/callback'],
        json: true,
      });

      // The `auth` block is byte-identical to what every pre-M2M version sent: no `type`
      // key at all. The body as a whole is not — every create now names its `app_type`.
      expect(appService.createApp).toHaveBeenCalledWith({
        name: 'Script App',
        distribution_type: 'private',
        app_type: 'oauth.consent',
        auth: {
          scopes: ['contacts:read', 'contacts:write', 'crm:read', 'crm:write'],
          redirect_uris: ['http://localhost:3009/auth/callback'],
        },
      });
    });
  });

  // The wire `app_type` — what kind of app the request ASKS FOR, stated rather than left
  // to be inferred from which discriminator block is present. Unrelated to the `app_type`
  // key in app-config.json, which is a one-word local label and still never travels
  // (pinned by `upload.test.ts`). The oauth.consent, oauth.m2m and ui_app.actionLink
  // values are asserted in place above, next to the bodies they belong to; a Function
  // app's create payload had no assertion anywhere before this.
  describe('wire app_type', () => {
    it('sends brevo_function for a Brevo Function app', async () => {
      answerPrompts({ appType: 'function', scaffoldRaw: 'n' });
      (appService.createApp as jest.Mock).mockResolvedValue({
        app_id: 'fn-1',
        name: 'Nightly Sync',
      });

      await createCommand({ name: 'Nightly Sync', distribution: 'private' });

      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(payload.app_type).toBe('brevo_function');
      // The empty block is still the discriminator; the label is read off it, never
      // instead of it.
      expect(payload.brevo_function).toEqual({});
      expect(payload).not.toHaveProperty('auth');
    });

    it('names the M2M flow at the top level, not just inside auth', async () => {
      await createCommand({
        name: 'Ledger Sync',
        distribution: 'private',
        m2m: true,
        scopes: 'contacts:read',
        json: true,
      });

      const payload = (appService.createApp as jest.Mock).mock.calls[0][0];
      expect(payload.app_type).toBe('oauth.m2m');
      expect(payload.auth.type).toBe('m2m');
    });
  });
});
