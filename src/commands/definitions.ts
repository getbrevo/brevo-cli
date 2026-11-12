import { CommandDefinition, SubcommandGroupDefinition } from '../lib/command-registry';
import { parseAppId, parsePositiveInt, collectUrls, parseAppListType } from '../lib/validators';
import {
  EXAMPLE_APP_ID,
  LIST_FILTER_APP_TYPE_VALUES,
  type ListFilterAppType,
} from '../lib/constants';
import { isFeatureAvailable } from '../lib/preview';
import { createDescription, distributionValues } from '../lib/help';
// Gated groups are referenced only through this binding, and only from behind
// `__BREVO_PREVIEW__`. That is what lets esbuild drop them — and every handler module
// only they import — from a published build. See ./preview-definitions.ts.
import { previewCommandGroups } from './preview-definitions';

import { initCommand } from './init';
import { loginCommand } from './login';
import { logoutCommand } from './logout';
import { whoamiCommand } from './whoami';
import { createCommand } from './app/create';
import { listCommand } from './app/list';
import { credentialsCommand } from './app/credentials';
import { tokenCommand } from './app/token';
import { secretRotateCommand } from './app/secret-rotate';
import { uploadCommand } from './app/upload';
import { deleteCommand } from './app/delete';
import { scaffoldCommand } from './app/scaffold';
import { scopesCommand } from './app/scopes';
import { updateScopesCommand } from './app/scopes-update';
import { startCommand } from './app/start';
import { appInstallCommand } from './app/install';
import { appUninstallCommand } from './app/uninstall';
import { submitCommand } from './app/submit';
import { statusCommand } from './app/status';
import { withdrawCommand } from './app/withdraw';
import { installCommand as skillInstallCommand } from './skill/install';
import { updateCommand as skillUpdateCommand } from './skill/update';
import { uninstallCommand as skillUninstallCommand } from './skill/uninstall';
import { listCommand as skillListCommand } from './skill/list';
import { checkCommand as skillCheckCommand } from './skill/check';
import { listFunctionCommand } from './function/list';
import { getFunctionCommand } from './function/get';
import { activateFunctionCommand } from './function/activate';
import { deactivateFunctionCommand } from './function/deactivate';
import { deleteFunctionCommand } from './function/delete';
import { initFunctionCommand } from './function/init';
import { deployFunctionCommand } from './function/deploy';

export const topLevelCommands: CommandDefinition[] = [
  {
    name: 'login',
    description: 'Authenticate with your Brevo account',
    options: [
      { flags: '--browser', description: 'Force browser-based login' },
      { flags: '--json', description: 'Output as JSON' },
    ],
    examples: ['brevo login', 'brevo login --browser', 'BREVO_API_KEY=xkeysib-... brevo login'],
    handler: (opts) =>
      loginCommand({
        browser: Boolean(opts.browser),
        json: Boolean(opts.json),
      }),
  },
  {
    name: 'logout',
    description: 'Clear stored credentials',
    options: [
      { flags: '--force', description: 'Skip confirmation (for CI)' },
      { flags: '--json', description: 'Output as JSON' },
    ],
    handler: (opts) => logoutCommand({ force: Boolean(opts.force), json: Boolean(opts.json) }),
  },
  {
    name: 'whoami',
    description: 'Show current authenticated user',
    options: [{ flags: '--json', description: 'Output as JSON' }],
    handler: (opts) => whoamiCommand({ json: Boolean(opts.json) }),
  },
];

export const appCommandGroup: SubcommandGroupDefinition = {
  name: 'app',
  description: 'Manage OAuth applications',
  commands: [
    {
      name: 'init',
      description: 'Quick setup — login, create app, and scaffold in one go',
      examples: ['brevo app init'],
      handler: () => initCommand({}),
    },
    {
      name: 'create',
      description: createDescription(),
      // The `--distribution public` example is filtered out while public distribution
      // is pre-GA (BEX-405) — `brevo app create --help` must not advertise a value the
      // command will refuse. Filtered from the same table the refusal reads, so GA
      // restores it without an edit here.
      examples: [
        'brevo app create',
        'brevo app create --name "My App" --distribution private',
        ...(isFeatureAvailable('public-distribution')
          ? [
              'brevo app create --name "My App" --distribution public',
              'brevo app create --name "My App" --distribution public --redirect-uri https://myapp.com/callback --accept-developer-terms --json',
            ]
          : []),
        'brevo app create --name "My App" --distribution private --redirect-uri http://localhost:3009/auth/callback',
        'brevo app create --name "My App" --distribution private --redirect-uri http://localhost:3009/auth/callback --redirect-uri https://myapp.com/callback --json',
        'brevo app create --name "My App" --ui-app --record-page contactDetails --placement contactDetails.header.menu --label "Open in Acme" --url https://example.com/open --json',
        'brevo app create --name "My App" --ui-config ./ui-app.json --json',
        'brevo app create --name "My App" --distribution private --m2m --scopes "contacts:read,crm:read" --json',
      ],
      // A UI app is authored either through the interactive prompts (BEX-290), or
      // non-interactively via --ui-config or the --ui-app flag set — both build an
      // actionLink placement the same way the wizard does (see
      // resolveUiAppNonInteractive in app-types/ui/authoring.ts). Every other flag
      // below applies to an OAuth app.
      options: [
        { flags: '--name <name>', description: 'App name' },
        {
          flags: '--distribution <type>',
          description: `Distribution type (${distributionValues()})`,
        },
        {
          flags: '--accept-developer-terms',
          description:
            'Confirm you have read and agree to the Brevo Developer Terms (required to create a public app non-interactively)',
        },
        {
          flags: '--redirect-uri <url>',
          description: 'Redirect URI (repeatable, OAuth apps only)',
          parser: collectUrls,
        },
        {
          flags: '--ui-config <file>',
          description: 'Create an actionLink UI app from a JSON file (non-interactive; see --help)',
        },
        { flags: '--ui-app', description: 'Create an actionLink UI app from flags below' },
        { flags: '--record-page <slug>', description: 'UI app record page (with --ui-app)' },
        {
          flags: '--placement <surface_point_name>',
          description: 'UI app placement slot (with --ui-app)',
        },
        {
          flags: '--label <text>',
          description: 'UI app menu/card label, max 48 chars (with --ui-app)',
        },
        {
          flags: '--more-info <text>',
          description: 'UI app supporting text, max 255 chars, optional (with --ui-app)',
        },
        { flags: '--url <url>', description: 'UI app destination URL (with --ui-app)' },
        {
          flags: '--m2m',
          description: 'Create a machine-to-machine OAuth app (private only; needs --scopes)',
        },
        {
          flags: '--scopes <list>',
          description: 'Comma-separated scopes for the M2M app (with --m2m)',
        },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        createCommand({
          name: opts.name as string | undefined,
          distribution: opts.distribution as string | undefined,
          acceptDeveloperTerms: Boolean(opts.acceptDeveloperTerms),
          redirectUri: opts.redirectUri as string[] | undefined,
          uiConfig: opts.uiConfig as string | undefined,
          uiApp: Boolean(opts.uiApp),
          recordPage: opts.recordPage as string | undefined,
          placement: opts.placement as string | undefined,
          label: opts.label as string | undefined,
          moreInfo: opts.moreInfo as string | undefined,
          url: opts.url as string | undefined,
          m2m: Boolean(opts.m2m),
          // Deliberately NOT parsed here. Commander parsers throw before the command's
          // own pre-flight runs, so `--scopes` without `--m2m` would fail on the scope
          // charset instead of naming the real problem. `resolveM2mScopes` splits and
          // validates it, after `assertM2mFlags` has ruled out the combination errors.
          scopes: opts.scopes as string | undefined,
          json: Boolean(opts.json),
        }),
    },
    {
      name: 'list',
      description: 'List all apps in your account',
      examples: ['brevo app list', 'brevo app list --type function', 'brevo app list --json'],
      options: [
        {
          flags: '--type <type>',
          description: `Show only apps of one type (${LIST_FILTER_APP_TYPE_VALUES.join('|')})`,
          // Parsed rather than checked in the handler: unlike `--scopes` below,
          // there is no pre-flight whose error this could mask, and a parser is
          // what puts the refusal ahead of the network call.
          parser: (v) => parseAppListType(v),
        },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        listCommand({
          json: Boolean(opts.json),
          type: opts.type as ListFilterAppType | undefined,
        }),
    },
    {
      name: 'credentials',
      description: 'Show client ID and secret for an app',
      examples: [
        `brevo app credentials --app-id ${EXAMPLE_APP_ID}`,
        `brevo app credentials --app-id ${EXAMPLE_APP_ID} --reveal-secret --json`,
      ],
      options: [
        {
          flags: '--app-id <id>',
          description: 'App ID',
          parser: (v) => parseAppId(v),
        },
        { flags: '--reveal-secret', description: 'Show the client secret' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        credentialsCommand({
          appId: opts.appId as string | undefined,
          revealSecret: Boolean(opts.revealSecret),
          json: Boolean(opts.json),
        }),
    },
    {
      name: 'token',
      description: 'Mint a short-lived M2M access token for an app',
      examples: [
        `brevo app token --app-id ${EXAMPLE_APP_ID}`,
        `brevo app token --app-id ${EXAMPLE_APP_ID} --scope contacts:read,crm:read`,
        `brevo app token --app-id ${EXAMPLE_APP_ID} --json`,
      ],
      options: [
        {
          flags: '--app-id <id>',
          description: 'App ID',
          parser: (v) => parseAppId(v),
        },
        {
          flags: '--scope <list>',
          description: 'Comma-separated scopes to request (default: full granted set)',
        },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        tokenCommand({
          appId: opts.appId as string | undefined,
          scope: opts.scope as string | undefined,
          json: Boolean(opts.json),
        }),
    },
    {
      name: 'upload',
      description: 'Push app-config.json to Brevo, validated and synced with the server',
      examples: ['brevo app upload', 'brevo app upload --yes', 'brevo app upload --json'],
      options: [
        { flags: '--yes', description: 'Skip confirmation prompt' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        uploadCommand({
          yes: Boolean(opts.yes),
          json: Boolean(opts.json),
        }),
    },
    {
      name: 'delete',
      description: 'Delete an app',
      examples: [
        `brevo app delete --app-id ${EXAMPLE_APP_ID}`,
        `brevo app delete --app-id ${EXAMPLE_APP_ID} --force`,
      ],
      options: [
        {
          flags: '--app-id <id>',
          description: 'App ID',
          parser: (v) => parseAppId(v),
        },
        { flags: '--force', description: 'Skip confirmation (for CI)' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        deleteCommand({
          appId: opts.appId as string | undefined,
          force: Boolean(opts.force),
          json: Boolean(opts.json),
        }),
    },
    {
      name: 'scaffold',
      // Two modes, selected by whether cwd holds an app-config.json: inside a project it
      // adds a feature to the linked app; in a directory with none it sets that directory
      // up for an app that already exists — picked interactively, or named by --app-id
      // when there is no terminal to prompt on.
      description:
        'Add a feature to the app in this directory, or set an empty directory up for an existing app',
      examples: [
        'brevo app scaffold',
        `brevo app scaffold --app-id ${EXAMPLE_APP_ID}`,
        'brevo app scaffold --overwrite',
        'brevo app scaffold --json',
        `brevo app scaffold --app-id ${EXAMPLE_APP_ID} --json`,
      ],
      options: [
        {
          flags: '--app-id <id>',
          description: 'Set an empty directory up for an app you already have',
          parser: (v) => parseAppId(v),
        },
        {
          flags: '--overwrite',
          description: 'Overwrite existing feature files instead of merging (skips the prompt)',
        },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        scaffoldCommand({
          appId: opts.appId as string | undefined,
          json: Boolean(opts.json),
          overwrite: Boolean(opts.overwrite),
        }),
    },
    {
      name: 'available-scopes',
      description: 'List OAuth scopes supported by the IdP',
      examples: [
        'brevo app available-scopes',
        'brevo app available-scopes --web',
        'brevo app available-scopes --json',
      ],
      options: [
        { flags: '--json', description: 'Output as JSON' },
        { flags: '--web', description: 'Open the scope catalog in a local browser page' },
      ],
      handler: (opts) => scopesCommand({ json: Boolean(opts.json), web: Boolean(opts.web) }),
    },
    {
      name: 'start',
      description: 'Run a scaffolded feature locally',
      arguments: [{ name: '[feature]', description: 'Feature to start (e.g. oauth)' }],
      examples: ['brevo app start oauth', 'brevo app start oauth --port 3000'],
      options: [
        {
          flags: '--port <port>',
          description: 'Server port (default: 3009)',
          parser: (v) => parsePositiveInt(v, '--port'),
        },
      ],
      handler: (opts, feature) =>
        startCommand({
          feature: feature as string | undefined,
          port: opts.port as number | undefined,
        }),
    },
    // Moved here from ./preview-definitions.ts when UI apps went GA. `requires` stays:
    // it is the capability the command applies to (UI apps only — see
    // `src/app-types/capabilities.ts`), and with its `FEATURE_STAGE` row at 'ga' it no
    // longer hides or refuses anything.
    {
      name: 'install',
      requires: 'account-install',
      description: 'Install an app into a Brevo account',
      arguments: [
        {
          name: '[account-id]',
          description: 'Brevo account (tenant) ID (defaults to your own account)',
        },
      ],
      examples: [
        'brevo app install',
        'brevo app install 99999',
        `brevo app install 99999 --app-id ${EXAMPLE_APP_ID}`,
        'brevo app install 99999 --force --json',
      ],
      options: [
        {
          flags: '--app-id <id>',
          description: 'App ID (uses app-config.json if omitted)',
          parser: (v) => parseAppId(v),
        },
        { flags: '--force', description: 'Skip confirmation (for CI)' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts, accountId) =>
        appInstallCommand({
          accountId: accountId as string | undefined,
          appId: opts.appId as string | undefined,
          force: Boolean(opts.force),
          json: Boolean(opts.json),
        }),
    },
    {
      name: 'uninstall',
      requires: 'account-install',
      description: 'Uninstall an app from a Brevo account',
      arguments: [
        {
          name: '[account-id]',
          description: 'Brevo account (tenant) ID (defaults to your own account)',
        },
      ],
      examples: [
        'brevo app uninstall',
        'brevo app uninstall 99999',
        `brevo app uninstall 99999 --app-id ${EXAMPLE_APP_ID}`,
        'brevo app uninstall 99999 --force --json',
      ],
      options: [
        {
          flags: '--app-id <id>',
          description: 'App ID (uses app-config.json if omitted)',
          parser: (v) => parseAppId(v),
        },
        { flags: '--force', description: 'Skip confirmation (for CI)' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts, accountId) =>
        appUninstallCommand({
          accountId: accountId as string | undefined,
          appId: opts.appId as string | undefined,
          force: Boolean(opts.force),
          json: Boolean(opts.json),
        }),
    },
    // Moved here from ./preview-definitions.ts when public apps went GA, exactly as the
    // two `account-install` commands above were at UI-apps GA. `requires` stays: it is
    // the capability the command applies to (public apps only — see
    // `src/app-types/capabilities.ts`), and with its `FEATURE_STAGE` row at 'ga' it no
    // longer hides or refuses anything.
    //
    // Listed in lifecycle order — submit, status, withdraw — matching the App-review
    // block in `formatRootHelp` so the two help renderers read the same way.
    {
      name: 'submit',
      requires: 'review-lifecycle',
      description: 'Submit a public app for review',
      examples: [
        'brevo app submit',
        `brevo app submit --app-id ${EXAMPLE_APP_ID}`,
        `brevo app submit --app-id ${EXAMPLE_APP_ID} --json --accept-submission-terms`,
      ],
      options: [
        {
          flags: '--app-id <id>',
          description: 'App ID (uses app-config.json if omitted)',
          parser: (v) => parseAppId(v),
        },
        {
          flags: '--json',
          description: 'Print the submission form URL as JSON instead of opening a browser',
        },
        {
          flags: '--accept-submission-terms',
          description:
            'Confirm the submission statement explicitly (required for --json / piped runs)',
        },
      ],
      handler: (opts) =>
        submitCommand({
          appId: opts.appId as string | undefined,
          json: Boolean(opts.json),
          acceptSubmissionTerms: Boolean(opts.acceptSubmissionTerms),
        }),
    },
    {
      name: 'status',
      requires: 'review-lifecycle',
      description: "Show an app's review status",
      examples: [
        'brevo app status',
        `brevo app status --app-id ${EXAMPLE_APP_ID}`,
        `brevo app status --app-id ${EXAMPLE_APP_ID} --json`,
      ],
      options: [
        {
          flags: '--app-id <id>',
          description: 'App ID (uses app-config.json if omitted)',
          parser: (v) => parseAppId(v),
        },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        statusCommand({ appId: opts.appId as string | undefined, json: Boolean(opts.json) }),
    },
    {
      name: 'withdraw',
      requires: 'review-lifecycle',
      description: 'Withdraw an app from submission',
      examples: [
        'brevo app withdraw',
        `brevo app withdraw --app-id ${EXAMPLE_APP_ID}`,
        `brevo app withdraw --app-id ${EXAMPLE_APP_ID} --force`,
        `brevo app withdraw --app-id ${EXAMPLE_APP_ID} --json`,
      ],
      options: [
        {
          flags: '--app-id <id>',
          description: 'App ID (uses app-config.json if omitted)',
          parser: (v) => parseAppId(v),
        },
        { flags: '--force', description: 'Skip confirmation (for CI)' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        withdrawCommand({
          appId: opts.appId as string | undefined,
          force: Boolean(opts.force),
          json: Boolean(opts.json),
        }),
    },
  ],
  // One level of nesting (`app scopes update`) — see `groups` on
  // `SubcommandGroupDefinition` in command-registry.ts. GA immediately: M2M app creation
  // and `available-scopes` are both already GA with no capability/preview gate, and this
  // command is a natural extension of that already-GA M2M lifecycle surface.
  groups: [
    {
      name: 'scopes',
      description: 'Manage OAuth scopes on an existing M2M app',
      commands: [
        {
          name: 'update',
          description: "Update an M2M app's granted OAuth scopes",
          examples: [
            `brevo app scopes update --app-id ${EXAMPLE_APP_ID} --scopes contacts:read,crm:read`,
            `brevo app scopes update --app-id ${EXAMPLE_APP_ID} --scopes contacts:read --yes`,
            `brevo app scopes update --app-id ${EXAMPLE_APP_ID} --scopes contacts:read --json`,
          ],
          options: [
            { flags: '--app-id <id>', description: 'App ID', parser: (v) => parseAppId(v) },
            {
              flags: '--scopes <list>',
              description: 'Comma-separated scope list — the full desired set of scopes',
            },
            { flags: '--yes', description: 'Skip confirmation (for CI)' },
            { flags: '--json', description: 'Output as JSON' },
          ],
          handler: (opts) =>
            updateScopesCommand({
              appId: opts.appId as string | undefined,
              scopes: opts.scopes as string | undefined,
              yes: Boolean(opts.yes),
              json: Boolean(opts.json),
            }),
        },
      ],
    },
    {
      name: 'secret',
      description: "Manage an M2M app's client secret",
      commands: [
        {
          name: 'rotate',
          description: "Rotate an M2M app's client secret",
          examples: [
            `brevo app secret rotate --app-id ${EXAMPLE_APP_ID}`,
            `brevo app secret rotate --app-id ${EXAMPLE_APP_ID} --yes`,
            `brevo app secret rotate --app-id ${EXAMPLE_APP_ID} --json`,
          ],
          options: [
            { flags: '--app-id <id>', description: 'App ID', parser: (v) => parseAppId(v) },
            { flags: '--yes', description: 'Skip confirmation (for CI)' },
            { flags: '--json', description: 'Output as JSON' },
          ],
          handler: (opts) =>
            secretRotateCommand({
              appId: opts.appId as string | undefined,
              yes: Boolean(opts.yes),
              json: Boolean(opts.json),
            }),
        },
      ],
    },
  ],
};

const SKILL_AGENT_OPTION = {
  flags: '--agent <agents>',
  description:
    'Agents to install for: claude, codex, gemini (comma-separated), or all. Default: claude',
};
const SKILL_JSON_OPTION = { flags: '--json', description: 'Output as JSON' };
const SKILL_INSTALL_OPTIONS = [
  SKILL_AGENT_OPTION,
  {
    flags: '--pin <release>',
    description:
      'Install from this brevo-skills release instead of the latest, and stay on it; `latest` clears a pin',
  },
  {
    flags: '--mcp',
    description:
      'Register the Brevo MCP server with each agent whose CLI is on the PATH (otherwise the command is printed)',
  },
  { flags: '--force', description: 'Reinstall even when the installed version matches' },
  {
    flags: '--dry-run',
    description: 'Print what would change, per agent directory, and write nothing',
  },
  SKILL_JSON_OPTION,
];

function installLikeOptions(opts: Record<string, unknown>) {
  return {
    json: Boolean(opts.json),
    agent: opts.agent as string | undefined,
    pin: opts.pin as string | undefined,
    mcp: Boolean(opts.mcp),
    force: Boolean(opts.force),
    dryRun: Boolean(opts.dryRun),
  };
}

export const skillCommandGroup: SubcommandGroupDefinition = {
  name: 'skill',
  description: 'Install and update Brevo agent skills (Claude Code, Codex, Gemini CLI)',
  commands: [
    {
      name: 'install',
      description:
        'Install skills from the Brevo skills catalog (all of them when none is named): ~/.claude/skills/ for Claude Code (default), ~/.agents/skills/ for Codex and Gemini CLI',
      arguments: [{ name: '[names...]', description: 'Skill names (default: every skill)' }],
      examples: [
        'brevo skill install',
        'brevo skill install brevo-cli --agent codex,gemini',
        'brevo skill install --agent all --mcp',
        'brevo skill install --pin 0.1.0 --dry-run',
      ],
      options: SKILL_INSTALL_OPTIONS,
      handler: (opts, names) =>
        skillInstallCommand({ ...installLikeOptions(opts), names: (names as string[]) ?? [] }),
    },
    {
      name: 'update',
      description:
        'Reinstall installed skills whose version is behind the catalog (all of them when none is named)',
      arguments: [
        { name: '[names...]', description: 'Skill names (default: every installed skill)' },
      ],
      examples: [
        'brevo skill update',
        'brevo skill update --agent all --dry-run',
        'brevo skill update brevo-cli --pin latest',
      ],
      options: SKILL_INSTALL_OPTIONS,
      handler: (opts, names) =>
        skillUpdateCommand({ ...installLikeOptions(opts), names: (names as string[]) ?? [] }),
    },
    {
      name: 'uninstall',
      description:
        'Remove skills the CLI installed (all of them when none is named), from every agent or only those given with --agent',
      arguments: [
        { name: '[names...]', description: 'Skill names (default: every installed skill)' },
      ],
      examples: [
        'brevo skill uninstall',
        'brevo skill uninstall brevo-cli --agent codex',
        'brevo skill uninstall --json',
      ],
      options: [
        {
          flags: '--agent <agents>',
          description:
            'Agents to remove them for: claude, codex, gemini (comma-separated), or all. Default: every agent',
        },
        SKILL_JSON_OPTION,
      ],
      handler: (opts, names) =>
        skillUninstallCommand({
          json: Boolean(opts.json),
          agent: opts.agent as string | undefined,
          names: (names as string[]) ?? [],
        }),
    },
    {
      name: 'list',
      description: 'Installed skills per agent, and the skills the catalog offers',
      examples: ['brevo skill list', 'brevo skill list --json'],
      options: [SKILL_JSON_OPTION],
      handler: (opts) => skillListCommand({ json: Boolean(opts.json) }),
    },
    {
      name: 'check',
      description:
        'Report outdated or modified skills without changing anything (exit code 1 when something is off)',
      examples: ['brevo skill check', 'brevo skill check --json'],
      options: [SKILL_JSON_OPTION],
      handler: (opts) => skillCheckCommand({ json: Boolean(opts.json) }),
    },
  ],
};

/**
 * `brevo skill:cli install|uninstall`, the one-skill group the catalog installer
 * replaced. Kept as hidden aliases of `brevo skill install brevo-cli` and
 * `brevo skill uninstall brevo-cli`, so documented commands keep working.
 */
export const skillCliCommandGroup: SubcommandGroupDefinition = {
  name: 'skill:cli',
  hidden: true,
  description: 'Alias of `brevo skill install brevo-cli` / `brevo skill uninstall brevo-cli`',
  commands: [
    {
      name: 'install',
      description: 'Alias of `brevo skill install brevo-cli`',
      options: [SKILL_AGENT_OPTION, SKILL_JSON_OPTION],
      handler: (opts) =>
        skillInstallCommand({
          json: Boolean(opts.json),
          agent: opts.agent as string | undefined,
          names: ['brevo-cli'],
        }),
    },
    {
      name: 'uninstall',
      description: 'Alias of `brevo skill uninstall brevo-cli`',
      options: [
        {
          flags: '--agent <agents>',
          description:
            'Agents to remove it for: claude, codex, gemini (comma-separated), or all. Default: every agent',
        },
        SKILL_JSON_OPTION,
      ],
      handler: (opts) =>
        skillUninstallCommand({
          json: Boolean(opts.json),
          agent: opts.agent as string | undefined,
          names: ['brevo-cli'],
        }),
    },
  ],
};

// Moved here from ./preview-definitions.ts when Brevo Functions went GA. The group is
// now always defined and ships in every build, same as appCommandGroup.
export const functionCommandGroup: SubcommandGroupDefinition = {
  name: 'function',
  aliases: ['fn'],
  description: 'Manage Brevo Functions',
  commands: [
    {
      name: 'list',
      description: 'List all Brevo Functions in your account',
      examples: [
        'brevo function list',
        'brevo function list --draft',
        'brevo function list --json',
      ],
      options: [
        { flags: '--draft', description: 'List only draft functions' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        listFunctionCommand({ json: Boolean(opts.json), draft: Boolean(opts.draft) }),
    },
    {
      name: 'get',
      description: 'Show details of a Brevo Function',
      examples: [
        'brevo function get',
        'brevo function get --id fn-001',
        'brevo function get --id fn-001 --json',
      ],
      options: [
        { flags: '--id <id>', description: 'Function ID (shows a picker if omitted)' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        getFunctionCommand({ id: opts.id as string | undefined, json: Boolean(opts.json) }),
    },
    {
      name: 'activate',
      description: 'Activate a Brevo Function',
      examples: [
        'brevo function activate',
        'brevo function activate --id fn-001',
        'brevo function activate --id fn-001 --json',
      ],
      options: [
        { flags: '--id <id>', description: 'Function ID (shows a picker if omitted)' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        activateFunctionCommand({ id: opts.id as string | undefined, json: Boolean(opts.json) }),
    },
    {
      name: 'deactivate',
      description: 'Deactivate a Brevo Function',
      examples: [
        'brevo function deactivate',
        'brevo function deactivate --id fn-001',
        'brevo function deactivate --id fn-001 --json',
      ],
      options: [
        { flags: '--id <id>', description: 'Function ID (shows a picker if omitted)' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        deactivateFunctionCommand({
          id: opts.id as string | undefined,
          json: Boolean(opts.json),
        }),
    },
    {
      name: 'delete',
      description: 'Delete a deployed Brevo Function',
      examples: [
        'brevo function delete',
        'brevo function delete --id fn-001',
        'brevo function delete --id fn-001 --force',
        'brevo function delete --id fn-001 --json',
      ],
      options: [
        { flags: '--id <id>', description: 'Function ID (shows a picker if omitted)' },
        { flags: '--force', description: 'Skip confirmation' },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        deleteFunctionCommand({
          id: opts.id as string | undefined,
          force: Boolean(opts.force),
          json: Boolean(opts.json),
        }),
    },
    {
      name: 'init',
      description: 'Create a new Brevo Function',
      examples: ['brevo function init', 'brevo fn init'],
      options: [{ flags: '--json', description: 'Output as JSON' }],
      handler: (opts) => initFunctionCommand({ json: Boolean(opts.json) }),
    },
    {
      name: 'deploy',
      description: 'Deploy a draft Brevo Function',
      examples: [
        'brevo function deploy',
        'brevo function deploy --id draft-001',
        'brevo function deploy --id draft-001 --app-id my-app-id --json',
      ],
      options: [
        { flags: '--id <id>', description: 'Draft ID (shows a picker if omitted)' },
        {
          flags: '--app-id <id>',
          description: 'App to link the deployed function to',
          parser: (v: string) => parseAppId(v),
        },
        { flags: '--json', description: 'Output as JSON' },
      ],
      handler: (opts) =>
        deployFunctionCommand({
          id: opts.id as string | undefined,
          appId: opts.appId as string | undefined,
          json: Boolean(opts.json),
        }),
    },
  ],
};

// ELIMINATION SITE — the raw global rather than `isFeatureAvailable()` on purpose:
// esbuild substitutes the global here, folds the ternary to `[]`, and can then drop
// `previewCommandGroups` and the handler modules only it imports. Importing the constant
// instead leaves a runtime ternary and ships the whole gated surface. See
// src/globals.d.ts. `bin/index.ts` spreads this into the groups it registers.
export const gatedCommandGroups: SubcommandGroupDefinition[] = __BREVO_PREVIEW__
  ? previewCommandGroups
  : [];
